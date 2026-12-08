import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  ADVANCE_CATEGORY_ID,
  buildPayrollSettlementMeta,
  isSalaryPayoutTransaction,
  parsePayrollSettlementMeta,
  PAYROLL_CATEGORY_IDS,
  rollbackPayrollSettlement,
} from '../payroll';

interface RecordedUpdate {
  payload: Record<string, unknown>;
  filters: Array<{ op: string; col: string; val: unknown }>;
}

function createMockSupabase(options?: {
  selectQueue?: Array<{ data: unknown }>;
  singleQueue?: Array<{ data: unknown }>;
}) {
  const updates: RecordedUpdate[] = [];
  const selectQueue = [...(options?.selectQueue ?? [])];
  const singleQueue = [...(options?.singleQueue ?? [])];

  const makeChain = (mode: 'select' | 'update', payload?: Record<string, unknown>) => {
    const filters: Array<{ op: string; col: string; val: unknown }> = [];
    const record: RecordedUpdate | null =
      mode === 'update' ? { payload: payload ?? {}, filters } : null;
    if (record) updates.push(record);

    const chain: Record<string, unknown> = {};
    for (const op of ['eq', 'neq', 'in', 'is', 'gte', 'lte']) {
      chain[op] = (col: string, val: unknown) => {
        filters.push({ op, col, val });
        return chain;
      };
    }
    chain.single = async () => singleQueue.shift() ?? { data: null };
    chain.then = (resolve: (v: unknown) => void) => {
      if (mode === 'select') {
        resolve(selectQueue.shift() ?? { data: [] });
      } else {
        resolve({ error: null });
      }
    };
    return chain;
  };

  const client = {
    from: vi.fn(() => ({
      select: vi.fn(() => makeChain('select')),
      update: vi.fn((payload: Record<string, unknown>) => makeChain('update', payload)),
    })),
  } as unknown as SupabaseClient;

  return { client, updates };
}

describe('payrollSettlementRollback', () => {
  it('builds and parses payroll_settlement metadata', () => {
    const raw = buildPayrollSettlementMeta({
      batch_id: 'batch-1',
      user_id: 'u-1',
      settled_accrual_ids: ['acc-1', 'acc-2'],
      related_payout_keys: ['k-1', 'k-2'],
      split_accrual: {
        id: 'acc-3',
        original_amount: '2300.00',
        remainder_idempotency_key: 'rem-key-1',
      },
      settled_holds: [
        {
          id: 'hold-1',
          deducted_amount: '500.00',
          was_full: true,
        },
      ],
    });

    const parsed = parsePayrollSettlementMeta(raw);
    expect(parsed).toEqual({
      type: 'payroll_settlement',
      batch_id: 'batch-1',
      user_id: 'u-1',
      settled_accrual_ids: ['acc-1', 'acc-2'],
      related_payout_keys: ['k-1', 'k-2'],
      split_accrual: {
        id: 'acc-3',
        original_amount: '2300.00',
        remainder_idempotency_key: 'rem-key-1',
      },
      settled_holds: [
        {
          id: 'hold-1',
          deducted_amount: '500.00',
          was_full: true,
        },
      ],
    });
  });

  it('detects salary payout transactions accurately', () => {
    expect(
      isSalaryPayoutTransaction({
        id: 'tx-1',
        category_id: PAYROLL_CATEGORY_IDS[0],
        direction: 'expense',
        amount: '2300.00',
        description: 'Выплата зарплаты: Шахмаев А.О.',
        photo_url: null,
        from_wallet_id: 'w-1',
        related_user_id: 'u-1',
        created_at: '2026-12-07T10:00:00Z',
      }),
    ).toBe(true);

    // Accrual (no wallet) is NOT a payout
    expect(
      isSalaryPayoutTransaction({
        id: 'tx-2',
        category_id: PAYROLL_CATEGORY_IDS[0],
        direction: 'expense',
        amount: '2300.00',
        description: 'Развозка (07.12.2026)',
        photo_url: null,
        from_wallet_id: null,
        related_user_id: 'u-1',
        created_at: '2026-12-07T10:00:00Z',
      }),
    ).toBe(false);
  });

  it('rolls back accruals, split accrual, sibling payouts, and holds via metadata', async () => {
    const meta = buildPayrollSettlementMeta({
      batch_id: 'batch-1',
      user_id: 'u-1',
      settled_accrual_ids: ['acc-1', 'acc-2'],
      split_accrual: {
        id: 'acc-3',
        original_amount: '3000.00',
        remainder_idempotency_key: 'rem-key',
      },
      related_payout_keys: ['key-main', 'key-split-2', 'key-offset'],
      settled_holds: [
        { id: 'hold-full', deducted_amount: '400.00', was_full: true },
        {
          id: 'hold-part',
          deducted_amount: '200.00',
          was_full: false,
          original_description: 'Подотчёт рейс №1',
        },
      ],
    });

    const { client, updates } = createMockSupabase({
      selectQueue: [
        { data: [{ id: 'rem-tx-1' }] }, // remainder lookup
        { data: [{ id: 'sib-split-2' }, { id: 'sib-offset' }] }, // sibling lookup
      ],
      singleQueue: [{ data: { id: 'hold-part', amount: '300.00' } }],
    });

    const res = await rollbackPayrollSettlement(client, {
      id: 'payout-1',
      category_id: PAYROLL_CATEGORY_IDS[0],
      direction: 'expense',
      amount: '5000.00',
      description: 'Выплата зарплаты: Шахмаев А.О.',
      photo_url: meta,
      from_wallet_id: 'w-1',
      related_user_id: 'u-1',
      created_at: '2026-12-07T10:00:00Z',
    });

    expect(res.rolledBack).toBe(true);
    expect(res.method).toBe('metadata');
    expect(res.revertedAccrualIds).toEqual(['acc-1', 'acc-2', 'acc-3']);
    expect(res.cancelledSiblingIds).toEqual(['rem-tx-1', 'sib-split-2', 'sib-offset']);
    expect(res.restoredHoldIds).toEqual(['hold-full', 'hold-part']);

    // Check split accrual amount was restored to 3000.00
    const splitRestore = updates.find((u) => u.payload.amount === '3000.00');
    expect(splitRestore?.payload.settlement_status).toBe('pending');
    expect(splitRestore?.payload.employee_confirmed).toBe(false);

    // Check partial hold amount restored to 300 + 200 = 500.00
    const holdPartRestore = updates.find((u) => u.payload.amount === '500.00');
    expect(holdPartRestore?.payload.description).toBe('Подотчёт рейс №1');
  });

  it('falls back to time-window + amount match for historical payouts without metadata', async () => {
    const { client, updates } = createMockSupabase({
      selectQueue: [
        { data: [{ id: 'acc-hist-1', amount: '2300.00', updated_at: '2026-12-07T10:00:02Z' }] },
        { data: [] },
      ],
    });

    const res = await rollbackPayrollSettlement(client, {
      id: 'payout-hist',
      category_id: PAYROLL_CATEGORY_IDS[0],
      direction: 'expense',
      amount: '2300.00',
      description: 'Выплата зарплаты: Шахмаев А.О.',
      photo_url: null,
      from_wallet_id: 'w-2',
      related_user_id: 'u-1',
      created_at: '2026-12-07T10:00:00Z',
    });

    expect(res.rolledBack).toBe(true);
    expect(res.method).toBe('fallback');
    expect(res.revertedAccrualIds).toEqual(['acc-hist-1']);
    expect(updates[0]?.payload.settlement_status).toBe('pending');
    expect(updates[0]?.payload.employee_confirmed).toBe(false);
  });

  it('falls back with advance offset when accruals equal payout + advance offset', async () => {
    const { client } = createMockSupabase({
      selectQueue: [
        { data: [{ id: 'acc-1', amount: '3000.00', updated_at: '2026-12-07T10:00:01Z' }] },
        { data: [{ id: 'off-1', amount: '700.00', created_at: '2026-12-07T10:00:01Z' }] },
      ],
    });

    const res = await rollbackPayrollSettlement(client, {
      id: 'payout-with-adv',
      category_id: PAYROLL_CATEGORY_IDS[0],
      direction: 'expense',
      amount: '2300.00',
      description: 'Выплата зарплаты: Шахмаев А.О.',
      photo_url: null,
      from_wallet_id: 'w-2',
      related_user_id: 'u-1',
      created_at: '2026-12-07T10:00:00Z',
    });

    expect(res.rolledBack).toBe(true);
    expect(res.method).toBe('fallback');
    expect(res.revertedAccrualIds).toEqual(['acc-1']);
    expect(res.cancelledSiblingIds).toEqual(['off-1']);
  });

  it('does not falsely roll back unrelated transactions', async () => {
    const { client } = createMockSupabase();
    const res = await rollbackPayrollSettlement(client, {
      id: 'adv-1',
      category_id: ADVANCE_CATEGORY_ID,
      direction: 'expense',
      amount: '1000.00',
      description: 'Выдача аванса',
      photo_url: null,
      from_wallet_id: 'w-1',
      related_user_id: 'u-1',
      created_at: '2026-12-07T10:00:00Z',
    });
    expect(res.rolledBack).toBe(false);
    expect(res.method).toBe('none');
  });
});
