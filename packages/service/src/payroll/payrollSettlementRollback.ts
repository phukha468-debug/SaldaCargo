import type { SupabaseClient } from '@supabase/supabase-js';

export const PAYROLL_CATEGORY_IDS = [
  'd79213ee-3bc6-4433-b58a-ca7ea1040d00', // PAYROLL_DRIVER
  '18792fa8-fda8-472d-8e04-e19d2c6c053c', // PAYROLL_LOADER
  '3d174f9f-34c2-4bc8-a3a9-d82f96f85bf6', // PAYROLL_MECHANIC
] as const;

export const ADVANCE_CATEGORY_ID = 'a0000000-0000-0000-0000-000000000001';
export const CASH_COLLECT_CATEGORY_ID = '72f677d4-84af-4d0d-a845-a1b63c7ae607';

export interface PayrollSplitAccrualMeta {
  id: string;
  original_amount: string;
  remainder_idempotency_key: string;
}

export interface PayrollSettledHoldMeta {
  id: string;
  deducted_amount: string;
  was_full: boolean;
  original_description?: string | null;
}

export interface PayrollSettlementMeta {
  type: 'payroll_settlement';
  batch_id: string;
  user_id: string;
  settled_accrual_ids: string[];
  split_accrual?: PayrollSplitAccrualMeta;
  related_payout_keys?: string[];
  settled_holds?: PayrollSettledHoldMeta[];
}

export interface ExistingTransactionForRollback {
  id: string;
  category_id: string | null;
  direction: string | null;
  amount: string | number | null;
  description: string | null;
  photo_url: string | null;
  from_wallet_id: string | null;
  related_user_id: string | null;
  created_at: string | null;
}

export interface PayrollRollbackResult {
  rolledBack: boolean;
  method: 'metadata' | 'fallback' | 'none';
  revertedAccrualIds: string[];
  cancelledSiblingIds: string[];
  restoredHoldIds: string[];
}

/**
 * Формирует JSON-метаданные выплаты ЗП для сохранения в `photo_url` транзакции выплаты.
 * Используется при удалении/аннулировании выплаты для точного отката начислений, сплитов,
 * авансовых зачётов и удержаний подотчёта.
 */
export function buildPayrollSettlementMeta(input: Omit<PayrollSettlementMeta, 'type'>): string {
  const payload: PayrollSettlementMeta = {
    type: 'payroll_settlement',
    batch_id: input.batch_id,
    user_id: input.user_id,
    settled_accrual_ids: input.settled_accrual_ids,
    ...(input.split_accrual ? { split_accrual: input.split_accrual } : {}),
    ...(input.related_payout_keys && input.related_payout_keys.length > 0
      ? { related_payout_keys: input.related_payout_keys }
      : {}),
    ...(input.settled_holds && input.settled_holds.length > 0
      ? { settled_holds: input.settled_holds }
      : {}),
  };
  return JSON.stringify(payload);
}

export function parsePayrollSettlementMeta(
  photoUrl: string | null | undefined,
): PayrollSettlementMeta | null {
  if (!photoUrl || !photoUrl.trim().startsWith('{')) return null;
  try {
    const parsed: unknown = JSON.parse(photoUrl);
    if (!parsed || typeof parsed !== 'object') return null;
    const obj = parsed as Record<string, unknown>;
    if (obj.type !== 'payroll_settlement') return null;
    if (typeof obj.user_id !== 'string' || !Array.isArray(obj.settled_accrual_ids)) return null;
    return {
      type: 'payroll_settlement',
      batch_id: typeof obj.batch_id === 'string' ? obj.batch_id : '',
      user_id: obj.user_id,
      settled_accrual_ids: obj.settled_accrual_ids.filter(
        (id): id is string => typeof id === 'string' && id.length > 0,
      ),
      split_accrual:
        obj.split_accrual &&
        typeof obj.split_accrual === 'object' &&
        typeof (obj.split_accrual as Record<string, unknown>).id === 'string' &&
        typeof (obj.split_accrual as Record<string, unknown>).original_amount === 'string' &&
        typeof (obj.split_accrual as Record<string, unknown>).remainder_idempotency_key === 'string'
          ? (obj.split_accrual as PayrollSplitAccrualMeta)
          : undefined,
      related_payout_keys: Array.isArray(obj.related_payout_keys)
        ? obj.related_payout_keys.filter((k): k is string => typeof k === 'string' && k.length > 0)
        : undefined,
      settled_holds: Array.isArray(obj.settled_holds)
        ? obj.settled_holds.filter(
            (h): h is PayrollSettledHoldMeta =>
              Boolean(h) &&
              typeof h === 'object' &&
              typeof (h as Record<string, unknown>).id === 'string' &&
              typeof (h as Record<string, unknown>).deducted_amount === 'string' &&
              typeof (h as Record<string, unknown>).was_full === 'boolean',
          )
        : undefined,
    };
  } catch {
    return null;
  }
}

export function isSalaryPayoutTransaction(tx: ExistingTransactionForRollback): boolean {
  if (tx.direction !== 'expense') return false;
  if (!tx.from_wallet_id) return false;
  const isPayrollCat =
    typeof tx.category_id === 'string' &&
    (PAYROLL_CATEGORY_IDS as readonly string[]).includes(tx.category_id);
  const isPayoutDesc = Boolean(
    tx.description && tx.description.toLowerCase().startsWith('выплата зарплаты'),
  );
  return isPayrollCat || isPayoutDesc;
}

/**
 * Откатывает связанные начисления ЗП, сплиты, зачёты аванса и удержания подотчёта
 * при аннулировании транзакции выплаты ЗП.
 */
export async function rollbackPayrollSettlement(
  supabase: SupabaseClient,
  existing: ExistingTransactionForRollback,
): Promise<PayrollRollbackResult> {
  const now = new Date().toISOString();
  const revertedAccrualIds: string[] = [];
  const cancelledSiblingIds: string[] = [];
  const restoredHoldIds: string[] = [];

  // 1. Точный откат по метаданным в photo_url
  const meta = parsePayrollSettlementMeta(existing.photo_url);
  if (meta) {
    if (meta.settled_accrual_ids.length > 0) {
      await supabase
        .from('transactions')
        .update({
          settlement_status: 'pending',
          employee_confirmed: false,
          updated_at: now,
        })
        .in('id', meta.settled_accrual_ids)
        .neq('lifecycle_status', 'cancelled');
      revertedAccrualIds.push(...meta.settled_accrual_ids);
    }

    if (meta.split_accrual) {
      await supabase
        .from('transactions')
        .update({
          amount: meta.split_accrual.original_amount,
          settlement_status: 'pending',
          employee_confirmed: false,
          updated_at: now,
        })
        .eq('id', meta.split_accrual.id)
        .neq('lifecycle_status', 'cancelled');
      revertedAccrualIds.push(meta.split_accrual.id);

      const { data: remainderRows } = await supabase
        .from('transactions')
        .select('id')
        .eq('idempotency_key', meta.split_accrual.remainder_idempotency_key)
        .neq('lifecycle_status', 'cancelled');

      const remIds = ((remainderRows ?? []) as Array<{ id: string }>).map((r) => r.id);
      if (remIds.length > 0) {
        await supabase
          .from('transactions')
          .update({
            lifecycle_status: 'cancelled',
            cancelled_reason: 'Аннулирован остаток при откате выплаты ЗП',
            updated_at: now,
          })
          .in('id', remIds);
        cancelledSiblingIds.push(...remIds);
      }
    }

    if (meta.related_payout_keys && meta.related_payout_keys.length > 0) {
      const { data: siblingRows } = await supabase
        .from('transactions')
        .select('id')
        .in('idempotency_key', meta.related_payout_keys)
        .neq('id', existing.id)
        .neq('lifecycle_status', 'cancelled');

      const siblingIds = ((siblingRows ?? []) as Array<{ id: string }>).map((r) => r.id);
      if (siblingIds.length > 0) {
        await supabase
          .from('transactions')
          .update({
            lifecycle_status: 'cancelled',
            cancelled_reason: 'Аннулирована связанная транзакция выплаты ЗП',
            updated_at: now,
          })
          .in('id', siblingIds);
        cancelledSiblingIds.push(...siblingIds);
      }
    }

    if (meta.settled_holds && meta.settled_holds.length > 0) {
      for (const h of meta.settled_holds) {
        if (h.was_full) {
          await supabase
            .from('transactions')
            .update({
              settlement_status: 'pending',
              updated_at: now,
            })
            .eq('id', h.id)
            .neq('lifecycle_status', 'cancelled');
          restoredHoldIds.push(h.id);
        } else {
          const { data: holdRow } = await supabase
            .from('transactions')
            .select('id, amount')
            .eq('id', h.id)
            .single();
          if (holdRow) {
            const currentAmt = parseFloat(
              String((holdRow as { amount: string | number }).amount ?? '0'),
            );
            const restoredAmt = (currentAmt + parseFloat(h.deducted_amount || '0')).toFixed(2);
            const patch: Record<string, unknown> = {
              amount: restoredAmt,
              settlement_status: 'pending',
              updated_at: now,
            };
            if (h.original_description !== undefined) {
              patch.description = h.original_description;
            }
            await supabase.from('transactions').update(patch).eq('id', h.id);
            restoredHoldIds.push(h.id);
          }
        }
      }
    }

    return {
      rolledBack:
        revertedAccrualIds.length > 0 ||
        cancelledSiblingIds.length > 0 ||
        restoredHoldIds.length > 0,
      method: 'metadata',
      revertedAccrualIds,
      cancelledSiblingIds,
      restoredHoldIds,
    };
  }

  // 2. Fallback для исторических выплат ЗП без метаданных в photo_url
  if (!isSalaryPayoutTransaction(existing) || !existing.related_user_id || !existing.created_at) {
    return {
      rolledBack: false,
      method: 'none',
      revertedAccrualIds,
      cancelledSiblingIds,
      restoredHoldIds,
    };
  }

  const txTime = new Date(existing.created_at).getTime();
  if (Number.isNaN(txTime)) {
    return {
      rolledBack: false,
      method: 'none',
      revertedAccrualIds,
      cancelledSiblingIds,
      restoredHoldIds,
    };
  }

  const minAccrualTime = new Date(txTime - 5 * 60 * 1000).toISOString();
  const maxAccrualTime = new Date(txTime + 5 * 60 * 1000).toISOString();
  const minOffsetTime = new Date(txTime - 60 * 1000).toISOString();
  const maxOffsetTime = new Date(txTime + 60 * 1000).toISOString();

  const [{ data: completedAccruals }, { data: advanceOffsets }] = await Promise.all([
    supabase
      .from('transactions')
      .select('id, amount, updated_at')
      .eq('related_user_id', existing.related_user_id)
      .eq('direction', 'expense')
      .eq('lifecycle_status', 'approved')
      .eq('settlement_status', 'completed')
      .is('from_wallet_id', null)
      .in('category_id', [...PAYROLL_CATEGORY_IDS])
      .gte('updated_at', minAccrualTime)
      .lte('updated_at', maxAccrualTime),
    supabase
      .from('transactions')
      .select('id, amount, created_at')
      .eq('related_user_id', existing.related_user_id)
      .eq('direction', 'income')
      .eq('lifecycle_status', 'approved')
      .eq('category_id', ADVANCE_CATEGORY_ID)
      .gte('created_at', minOffsetTime)
      .lte('created_at', maxOffsetTime),
  ]);

  const accruals = (completedAccruals ?? []) as Array<{ id: string; amount: string | number }>;
  const offsets = (advanceOffsets ?? []) as Array<{ id: string; amount: string | number }>;
  if (accruals.length === 0) {
    return {
      rolledBack: false,
      method: 'none',
      revertedAccrualIds,
      cancelledSiblingIds,
      restoredHoldIds,
    };
  }

  const txAmount = parseFloat(String(existing.amount ?? '0')) || 0;
  const sumAccruals = accruals.reduce((s, a) => s + (parseFloat(String(a.amount ?? '0')) || 0), 0);
  const sumOffsets = offsets.reduce((s, o) => s + (parseFloat(String(o.amount ?? '0')) || 0), 0);

  let targetAccrualIds: string[] = [];
  let targetOffsetIds: string[] = [];

  if (Math.abs(sumAccruals - txAmount) < 1.0) {
    targetAccrualIds = accruals.map((a) => a.id);
  } else if (sumOffsets > 0 && Math.abs(sumAccruals - (txAmount + sumOffsets)) < 1.0) {
    targetAccrualIds = accruals.map((a) => a.id);
    targetOffsetIds = offsets.map((o) => o.id);
  } else {
    const exactSingle = accruals.filter(
      (a) => Math.abs((parseFloat(String(a.amount ?? '0')) || 0) - txAmount) < 0.05,
    );
    if (exactSingle.length === 1 && exactSingle[0]) {
      targetAccrualIds = [exactSingle[0].id];
    }
  }

  if (targetAccrualIds.length === 0) {
    return {
      rolledBack: false,
      method: 'none',
      revertedAccrualIds,
      cancelledSiblingIds,
      restoredHoldIds,
    };
  }

  await supabase
    .from('transactions')
    .update({
      settlement_status: 'pending',
      employee_confirmed: false,
      updated_at: now,
    })
    .in('id', targetAccrualIds);
  revertedAccrualIds.push(...targetAccrualIds);

  if (targetOffsetIds.length > 0) {
    await supabase
      .from('transactions')
      .update({
        lifecycle_status: 'cancelled',
        cancelled_reason: 'Аннулирован зачёт аванса при откате выплаты ЗП',
        updated_at: now,
      })
      .in('id', targetOffsetIds);
    cancelledSiblingIds.push(...targetOffsetIds);
  }

  return {
    rolledBack: true,
    method: 'fallback',
    revertedAccrualIds,
    cancelledSiblingIds,
    restoredHoldIds,
  };
}
