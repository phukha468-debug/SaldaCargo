import { describe, expect, it } from 'vitest';
import { consolidateSplitTBankOperations, type TBankOperation } from '../integrations/tbank';
import {
  checkBankOpAllocationLimit,
  computeBankDebitStatuses,
  DEFAULT_DUPLICATE_WINDOW_HOURS,
  findRecentDuplicateExpense,
  findUnlinkedExactExpenseMatch,
  isBankCommissionOp,
  isPersonalWithdrawalBankOp,
  rankCandidateExpenses,
  syncLinkedTransactionsToBankWallet,
} from '../finance/bankDebitMatching';

function makeOp(overrides: Partial<TBankOperation> = {}): TBankOperation {
  return {
    operationId: 'op-1',
    operationDate: '2026-11-27T16:53:00Z',
    typeOfOperation: 'Debit',
    operationAmount: 69000,
    description: 'Перевод собственных средств на счет. НДС не облагается.',
    receiver: { name: 'НИГАМЕДЬЯНОВ АЛЕКСАНДР' },
    ...overrides,
  };
}

describe('bankDebitMatching', () => {
  it('recognizes personal withdrawals and bank commissions accurately', () => {
    expect(isPersonalWithdrawalBankOp(makeOp())).toBe(true);
    expect(isBankCommissionOp(makeOp())).toBe(false);

    const comm = makeOp({
      operationId: 'op-comm',
      operationAmount: 16.24,
      description: 'Плата за пополнение по операции СБП 2137420563',
    });
    expect(isBankCommissionOp(comm)).toBe(true);
    expect(isPersonalWithdrawalBankOp(comm)).toBe(false);
  });

  it('computes unmatched, partial, and matched debit statuses without double-counting', () => {
    const ops: TBankOperation[] = [
      makeOp({ operationId: 'op-unmatched', operationAmount: 55000 }),
      makeOp({ operationId: 'op-partial', operationAmount: 69000 }),
      makeOp({ operationId: 'op-full-link', operationAmount: 14850 }),
      makeOp({ operationId: 'op-direct-tx', operationAmount: 12000 }),
      makeOp({ operationId: 'op-credit', typeOfOperation: 'Credit', operationAmount: 50000 }),
    ];

    const txs = [
      {
        id: 'tx-direct',
        amount: '12000.00',
        direction: 'expense',
        idempotency_key: 'op-direct-tx',
      },
    ];

    const links = [
      {
        id: 'l-1',
        bank_operation_id: 'op-partial',
        transaction_id: 'tx-tax',
        allocated_amount: '40896.00',
      },
      {
        id: 'l-2',
        bank_operation_id: 'op-full-link',
        transaction_id: 'tx-zp',
        allocated_amount: '14850.00',
      },
    ];

    const statuses = computeBankDebitStatuses(ops, txs, links);
    expect(statuses).toHaveLength(4);

    const byId = new Map(statuses.map((s) => [s.operationId, s]));
    expect(byId.get('op-unmatched')?.status).toBe('unmatched');
    expect(byId.get('op-unmatched')?.remainingAmount).toBe(55000);

    expect(byId.get('op-partial')?.status).toBe('partial');
    expect(byId.get('op-partial')?.linkedAmount).toBe(40896);
    expect(byId.get('op-partial')?.remainingAmount).toBe(28104);

    expect(byId.get('op-full-link')?.status).toBe('matched');
    expect(byId.get('op-full-link')?.remainingAmount).toBe(0);

    expect(byId.get('op-direct-tx')?.status).toBe('matched');
    expect(byId.get('op-direct-tx')?.remainingAmount).toBe(0);
  });

  it('ranks exact-amount candidate expenses first and excludes already linked ones', () => {
    const ranked = rankCandidateExpenses(
      '2026-11-25T10:48:00Z',
      14850,
      [
        {
          id: 'tx-1',
          amount: '40896.00',
          direction: 'expense',
          description: 'Транспорт+недвижимость',
          transaction_date: '2026-11-28T03:55:00Z',
          category: { name: 'Налоги' },
        },
        {
          id: 'tx-2',
          amount: '14850.00',
          direction: 'expense',
          description: 'Выплата зарплаты: Нигамедьянов Е.З.',
          transaction_date: '2026-11-25T11:03:00Z',
          category: { name: 'ЗП водителя' },
        },
        {
          id: 'tx-linked',
          amount: '14850.00',
          direction: 'expense',
          description: 'Уже привязано',
          transaction_date: '2026-11-25T11:05:00Z',
        },
      ],
      new Set(['tx-linked']),
    );

    expect(ranked).toHaveLength(2);
    expect(ranked[0]?.id).toBe('tx-2');
    expect(ranked[0]?.isExactAmountMatch).toBe(true);
  });

  it('switches accidentally cash-paid linked transactions to bank wallet when fully covered', async () => {
    const updated: Array<{ id: string; payload: Record<string, unknown> }> = [];
    const mockSupabase = {
      from: () => ({
        select: () => ({
          eq: () => ({
            in: async () => ({
              data: [
                { id: 'tx-cash', amount: '2333.00', from_wallet_id: 'wallet-cash' },
                { id: 'tx-partial', amount: '5000.00', from_wallet_id: 'wallet-cash' },
                { id: 'tx-bank', amount: '1000.00', from_wallet_id: 'wallet-bank' },
              ],
            }),
          }),
        }),
        update: (payload: Record<string, unknown>) => ({
          eq: (_col: string, id: string) => ({
            eq: async () => {
              updated.push({ id, payload });
              return { error: null };
            },
          }),
        }),
      }),
    };

    const switched = await syncLinkedTransactionsToBankWallet(mockSupabase, {
      organizationId: 'org-1',
      bankWalletId: 'wallet-bank',
      cashWalletId: 'wallet-cash',
      allocations: [
        { transaction_id: 'tx-cash', allocated_amount: 2333 },
        { transaction_id: 'tx-partial', allocated_amount: 2000 },
        { transaction_id: 'tx-bank', allocated_amount: 1000 },
      ],
    });

    expect(switched).toEqual(['tx-cash']);
    expect(updated).toEqual([{ id: 'tx-cash', payload: { from_wallet_id: 'wallet-bank' } }]);
  });

  it('finds unlinked exact expense duplicates, prioritizes bank wallet, and excludes linked/fuel-pool/adjustments', async () => {
    const mockTxs = [
      {
        id: 'tx-already-linked',
        amount: '32300.00',
        from_wallet_id: 'wallet-bank',
        description: 'Уже привязано',
        transaction_date: '2026-12-09T02:40:00Z',
        created_at: '2026-12-09T02:40:00Z',
      },
      {
        id: 'tx-adjustment',
        amount: '32300.00',
        from_wallet_id: 'wallet-bank',
        description: 'Корректировка остатка Р/С',
        transaction_date: '2026-12-09T02:42:00Z',
        created_at: '2026-12-09T02:42:00Z',
      },
      {
        id: 'tx-fuel-card',
        amount: '32300.00',
        from_wallet_id: 'wallet-fuel-card',
        description: 'Расход рейса (Топливная карта)',
        transaction_date: '2026-12-09T02:43:00Z',
        created_at: '2026-12-09T02:43:00Z',
      },
      {
        id: 'tx-cash-credit',
        amount: '32300.00',
        from_wallet_id: 'wallet-cash',
        description: 'Кредит (наличные)',
        transaction_date: '2026-12-09T02:44:00Z',
        created_at: '2026-12-09T02:44:00Z',
      },
      {
        id: 'tx-bank-credit',
        amount: '32300.00',
        from_wallet_id: 'wallet-bank',
        description: 'Кредит',
        transaction_date: '2026-12-09T02:45:00Z',
        created_at: '2026-12-09T02:45:00Z',
      },
    ];

    const mockSupabase = {
      from: (table: string) => {
        if (table === 'transactions') {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  eq: () => ({
                    eq: () => ({
                      or: () => ({
                        order: async () => ({ data: mockTxs }),
                      }),
                    }),
                  }),
                }),
              }),
            }),
          };
        }
        return {
          select: () => ({
            eq: () => ({
              in: async () => ({ data: [{ transaction_id: 'tx-already-linked' }] }),
            }),
          }),
        };
      },
    };

    const matches = await findUnlinkedExactExpenseMatch(mockSupabase, {
      organizationId: 'org-1',
      amount: 32300,
      txDateIso: '2026-12-09T02:40:30Z',
      bankWalletId: 'wallet-bank',
      cashWalletId: 'wallet-cash',
    });

    expect(matches.map((m) => m.id)).toEqual(['tx-bank-credit', 'tx-cash-credit']);
    expect(matches[0]?.is_payroll).toBe(false);
  });

  it('detects recent manual duplicate expense on the same bank wallet within 24h', async () => {
    const mockTxs = [
      {
        id: 'tx-adj',
        amount: '32300.00',
        from_wallet_id: 'wallet-bank',
        description: 'Корректировка баланса',
        transaction_date: '2026-12-09T02:40:00Z',
      },
      {
        id: 'tx-existing',
        amount: '32300.00',
        from_wallet_id: 'wallet-bank',
        description: 'Погашение задолженности по кредиту',
        transaction_date: '2026-12-09T02:40:30Z',
      },
    ];

    const mockSupabase = {
      from: () => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              eq: () => ({
                eq: () => ({
                  eq: () => ({
                    or: () => ({
                      order: async () => ({ data: mockTxs }),
                    }),
                  }),
                }),
              }),
            }),
          }),
        }),
      }),
    };

    const dup = await findRecentDuplicateExpense(mockSupabase, {
      organizationId: 'org-1',
      walletId: 'wallet-bank',
      amount: 32300,
      txDateIso: '2026-12-09T02:45:00Z',
    });

    expect(dup?.id).toBe('tx-existing');
    expect(dup?.amount).toBe(32300);

    const excluded = await findRecentDuplicateExpense(mockSupabase, {
      organizationId: 'org-1',
      walletId: 'wallet-bank',
      amount: 32300,
      txDateIso: '2026-12-09T02:45:00Z',
      excludeTxId: 'tx-existing',
    });
    expect(excluded).toBeNull();
    expect(DEFAULT_DUPLICATE_WINDOW_HOURS).toBe(96);
  });

  it('catches duplicate expense across 72h gap (e.g. 24.12 carrier vs 27.12 bank op) using 96h window', async () => {
    let capturedOrFilter = '';
    const mockTxs = [
      {
        id: 'tx-evac-24',
        amount: '27000.00',
        from_wallet_id: 'wallet-bank',
        description: 'Перевозчик № 24.12 от 24.12.2026 (Автоэвакуатор)',
        transaction_date: '2026-12-24T07:59:42Z',
        created_at: '2026-12-24T07:59:42Z',
      },
    ];

    const mockSupabase = {
      from: () => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              eq: () => ({
                eq: () => ({
                  eq: () => ({
                    or: (filter: string) => {
                      capturedOrFilter = filter;
                      return {
                        order: async () => ({ data: mockTxs }),
                      };
                    },
                  }),
                }),
              }),
            }),
          }),
        }),
      }),
    };

    const dup = await findRecentDuplicateExpense(mockSupabase, {
      organizationId: 'org-1',
      walletId: 'wallet-bank',
      amount: 27000,
      txDateIso: '2026-12-27T02:00:00Z',
    });

    expect(dup?.id).toBe('tx-evac-24');
    expect(capturedOrFilter).toContain('transaction_date.gte.2026-12-23T02:00:00.000Z');
    expect(capturedOrFilter).toContain('created_at.lte.2026-12-31T02:00:00.000Z');
  });

  it('blocks bank operation over-allocation while allowing splits and ignoring cancelled txs', async () => {
    const existingLinks = [
      { transaction_id: 'tx-active', allocated_amount: '27000.00' },
      { transaction_id: 'tx-cancelled', allocated_amount: '27000.00' },
    ];
    const txStatuses = [
      { id: 'tx-active', lifecycle_status: 'approved' },
      { id: 'tx-cancelled', lifecycle_status: 'cancelled' },
    ];

    const mockSupabase = {
      from: (table: string) => {
        if (table === 'bank_debit_links') {
          return {
            select: () => ({
              eq: () => ({
                eq: async () => ({ data: existingLinks }),
              }),
            }),
          };
        }
        return {
          select: () => ({
            in: async () => ({ data: txStatuses }),
          }),
        };
      },
    };

    // Trying to allocate another 27 000 to an already-allocated 27 000 op MUST be blocked
    const blocked = await checkBankOpAllocationLimit(mockSupabase, {
      organizationId: 'org-1',
      bankOperationId: 'op-fuel-27k',
      bankOperationAmount: 27000,
      requestedAmount: 27000,
    });
    expect(blocked.allowed).toBe(false);
    expect(blocked.existingAllocated).toBe(27000);
    expect(blocked.totalAfter).toBe(54000);

    // Legitimate split: 27 000 already used on a 30 000 op, adding 3 000 is allowed
    const splitAllowed = await checkBankOpAllocationLimit(mockSupabase, {
      organizationId: 'org-1',
      bankOperationId: 'op-split-30k',
      bankOperationAmount: 30000,
      requestedAmount: 3000,
    });
    expect(splitAllowed.allowed).toBe(true);
    expect(splitAllowed.totalAfter).toBe(30000);
  });

  it('consolidates split T-Bank credit payments sharing rrn+authCode into a single operation and matches existing link', () => {
    const ops: TBankOperation[] = [
      makeOp({
        operationId: '5156ca9b-a64c-5ff4-9554-291b0d1f77c2',
        operationDate: '2026-12-09T16:26:18Z',
        authorizationDate: '2026-12-09T02:40:30Z',
        operationAmount: 7472.97,
        rubleAmount: 7472.97,
        category: 'creditPaymentOuter',
        documentNumber: '674945',
        rrn: '169310028513',
        authCode: '935989',
        description: 'Погашение задолженности по кредиту',
        payPurpose: 'Погашение основного долга 7130697591',
        receiver: { name: 'АО "ТБанк"' },
      }),
      makeOp({
        operationId: '91225e23-ed24-00f2-afe8-2a9b356a6c9a',
        operationDate: '2026-12-09T16:26:18Z',
        authorizationDate: '2026-12-09T02:40:30Z',
        operationAmount: 24827.03,
        rubleAmount: 24827.03,
        category: 'creditPaymentOuter',
        documentNumber: '674944',
        rrn: '169310028513',
        authCode: '935989',
        description: 'Погашение задолженности по кредиту',
        payPurpose: 'Погашение начисленных процентов по договору 7130697591',
        receiver: { name: 'АО "ТБанк"' },
      }),
      makeOp({
        operationId: 'op-regular',
        operationAmount: 5000,
        description: 'Обычный перевод без rrn',
      }),
    ];

    const consolidated = consolidateSplitTBankOperations(ops);
    expect(consolidated).toHaveLength(2);
    expect(consolidated[0]?.operationId).toBe('91225e23-ed24-00f2-afe8-2a9b356a6c9a');
    expect(consolidated[0]?.operationAmount).toBe(32300);
    expect(consolidated[0]?.rubleAmount).toBe(32300);
    expect(consolidated[0]?.mergedOperationIds).toEqual([
      '91225e23-ed24-00f2-afe8-2a9b356a6c9a',
      '5156ca9b-a64c-5ff4-9554-291b0d1f77c2',
    ]);
    expect(consolidated[0]?.payPurpose).toContain('Погашение начисленных процентов');
    expect(consolidated[0]?.payPurpose).toContain('Погашение основного долга');

    const statuses = computeBankDebitStatuses(
      ops,
      [],
      [
        {
          id: 'link-credit',
          bank_operation_id: '91225e23-ed24-00f2-afe8-2a9b356a6c9a',
          transaction_id: 'tx-credit',
          allocated_amount: '32300.00',
        },
      ],
    );

    const creditStatus = statuses.find(
      (s) => s.operationId === '91225e23-ed24-00f2-afe8-2a9b356a6c9a',
    );
    expect(creditStatus?.amount).toBe(32300);
    expect(creditStatus?.linkedAmount).toBe(32300);
    expect(creditStatus?.remainingAmount).toBe(0);
    expect(creditStatus?.status).toBe('matched');
    expect(creditStatus?.isCommission).toBe(false);
  });

  it('does not misclassify credit payment with commission part as bank commission', () => {
    const ops: TBankOperation[] = [
      makeOp({
        operationId: 'op-credit-comm',
        operationAmount: 2512.73,
        category: 'creditPaymentOuter',
        documentNumber: '114406',
        rrn: '165175879693',
        authCode: '835403',
        description: 'Погашение задолженности по кредиту',
        payPurpose: 'Погашение комиссии 7048567359',
      }),
      makeOp({
        operationId: 'op-credit-body',
        operationAmount: 33654.31,
        category: 'creditPaymentOuter',
        documentNumber: '114407',
        rrn: '165175879693',
        authCode: '835403',
        description: 'Погашение задолженности по кредиту',
        payPurpose: 'Погашение основного долга 7048567359',
      }),
    ];

    const statuses = computeBankDebitStatuses(ops, [], []);
    expect(statuses).toHaveLength(1);
    expect(statuses[0]?.amount).toBe(36167.04);
    expect(statuses[0]?.isCommission).toBe(false);
  });
});
