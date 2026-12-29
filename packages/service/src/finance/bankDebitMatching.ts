import { consolidateSplitTBankOperations, type TBankOperation } from '../integrations/tbank';

/**
 * Дата старта полного контроля привязки банковских списаний (29.11.2026 00:00 +05:00).
 * Все более ранние неразобранные списания считаются закрытыми и не попадают в список долгов по привязке.
 */
export const BANK_DEBIT_CONTROL_START_ISO = '2026-11-29T00:00:00+05:00';

export interface BankDebitLinkRecord {
  id: string;
  bank_operation_id: string;
  transaction_id: string;
  allocated_amount: string | number;
  bank_operation_amount?: string | number;
  bank_operation_date?: string | null;
  bank_operation_desc?: string | null;
}

export interface DebitMatchTransaction {
  id: string;
  amount: string | number;
  direction: string;
  description?: string | null;
  created_at?: string | null;
  transaction_date?: string | null;
  from_wallet_id?: string | null;
  idempotency_key?: string | null;
  category?: { id?: string; name?: string; code?: string } | null;
}

export interface UnmatchedBankDebit {
  operationId: string;
  operationDate: string;
  amount: number;
  linkedAmount: number;
  remainingAmount: number;
  status: 'unmatched' | 'partial' | 'matched';
  receiverName: string;
  description: string;
  isPersonalWithdrawal: boolean;
  isCommission: boolean;
  linkedTransactionIds: string[];
  rawOp: TBankOperation;
}

export interface RankedExpenseCandidate {
  id: string;
  amount: number;
  date: string;
  categoryName: string;
  description: string;
  fromWalletId: string | null;
  isExactAmountMatch: boolean;
  score: number;
}

const COMMISSION_PATTERNS = [
  /комисси/i,
  /плата за/i,
  /тариф/i,
  /обслуживан.*счет/i,
  /оповещени.*операц/i,
  /пополнение по операции сбп/i,
];

const PERSONAL_WITHDRAWAL_PATTERNS = [
  /перевод собственных средств/i,
  /вывел себе на карту/i,
  /личные нужды/i,
  /собственные средства/i,
  /перевод средств на карту/i,
];

export function getBankOpAmount(
  op: Pick<TBankOperation, 'operationAmount' | 'rubleAmount'>,
): number {
  const raw = op.operationAmount ?? op.rubleAmount ?? 0;
  const parsed = typeof raw === 'number' ? raw : parseFloat(String(raw));
  return Number.isFinite(parsed) ? Math.round(parsed * 100) / 100 : 0;
}

export function getBankOpEffectiveDate(
  op: TBankOperation & {
    authorizationDate?: string;
    trxnPostDate?: string;
    operationTime?: string;
  },
): string {
  return (
    op.authorizationDate ||
    op.trxnPostDate ||
    op.operationDate ||
    op.operationTime ||
    new Date().toISOString()
  );
}

export function isBankCommissionOp(
  op: Pick<TBankOperation, 'description' | 'payPurpose' | 'category'>,
): boolean {
  if (op.category === 'commission') return true;
  if (op.category === 'creditPaymentOuter') return false;
  const text = `${op.description || ''} ${op.payPurpose || ''}`.trim();
  return COMMISSION_PATTERNS.some((re) => re.test(text));
}

export function isPersonalWithdrawalBankOp(
  op: Pick<TBankOperation, 'description' | 'payPurpose'>,
): boolean {
  const text = `${op.description || ''} ${op.payPurpose || ''}`.trim();
  return PERSONAL_WITHDRAWAL_PATTERNS.some((re) => re.test(text));
}

/**
 * Вычисляет состояние разбора для каждого списания (Debit) из выписки Т-Банка.
 * Учитывает как прямую привязку через `transactions.idempotency_key === op.operationId`,
 * так и гибкие связи многие-ко-многим из `bank_debit_links`.
 */
export function computeBankDebitStatuses(
  bankOps: TBankOperation[],
  transactions: DebitMatchTransaction[],
  links: BankDebitLinkRecord[],
): UnmatchedBankDebit[] {
  const txByIdemp = new Map<string, DebitMatchTransaction>();
  for (const tx of transactions) {
    if (tx.idempotency_key) {
      txByIdemp.set(String(tx.idempotency_key), tx);
    }
  }

  const linksByOp = new Map<string, BankDebitLinkRecord[]>();
  for (const l of links) {
    const key = String(l.bank_operation_id);
    const list = linksByOp.get(key) ?? [];
    list.push(l);
    linksByOp.set(key, list);
  }

  const normalizedOps = consolidateSplitTBankOperations(bankOps);
  const results: UnmatchedBankDebit[] = [];

  for (const op of normalizedOps) {
    if (op.typeOfOperation !== 'Debit') continue;
    const total = getBankOpAmount(op);
    if (total <= 0) continue;

    const opId = String(op.operationId);
    const allOpIds = Array.from(
      new Set([
        opId,
        ...(Array.isArray(op.mergedOperationIds) ? op.mergedOperationIds.map(String) : []),
      ]),
    );

    const opLinks: BankDebitLinkRecord[] = [];
    const seenLinkIds = new Set<string>();
    for (const id of allOpIds) {
      for (const l of linksByOp.get(id) ?? []) {
        if (seenLinkIds.has(l.id)) continue;
        seenLinkIds.add(l.id);
        opLinks.push(l);
      }
    }

    const directTxs: DebitMatchTransaction[] = [];
    const seenDirectTxIds = new Set<string>();
    for (const id of allOpIds) {
      const tx = txByIdemp.get(id);
      if (tx && !seenDirectTxIds.has(tx.id)) {
        seenDirectTxIds.add(tx.id);
        directTxs.push(tx);
      }
    }

    let linkedAmount = 0;
    const linkedTxIds = new Set<string>();

    if (opLinks.length > 0) {
      for (const l of opLinks) {
        const val = parseFloat(String(l.allocated_amount ?? '0')) || 0;
        linkedAmount += val;
        if (l.transaction_id) linkedTxIds.add(l.transaction_id);
      }
    } else if (directTxs.length > 0) {
      const firstDirectTx = directTxs[0];
      if (allOpIds.length === 1 && firstDirectTx) {
        linkedAmount = total;
        linkedTxIds.add(firstDirectTx.id);
      } else {
        for (const tx of directTxs) {
          linkedAmount += parseFloat(String(tx.amount ?? '0')) || 0;
          linkedTxIds.add(tx.id);
        }
      }
    }

    linkedAmount = Math.round(Math.min(total, linkedAmount) * 100) / 100;
    const remainingAmount = Math.max(0, Math.round((total - linkedAmount) * 100) / 100);

    let status: 'unmatched' | 'partial' | 'matched' = 'unmatched';
    if (remainingAmount <= 0.01) {
      status = 'matched';
    } else if (linkedAmount > 0.01) {
      status = 'partial';
    }

    const receiverName = op.receiver?.name || op.counterParty?.name || 'Контрагент';
    const description = (op.description || op.payPurpose || '').replace(/\s+/g, ' ').trim();

    results.push({
      operationId: opId,
      operationDate: getBankOpEffectiveDate(op),
      amount: total,
      linkedAmount,
      remainingAmount,
      status,
      receiverName,
      description,
      isPersonalWithdrawal: isPersonalWithdrawalBankOp(op),
      isCommission: isBankCommissionOp(op),
      linkedTransactionIds: Array.from(linkedTxIds),
      rawOp: op,
    });
  }

  return results.sort(
    (a, b) => new Date(b.operationDate).getTime() - new Date(a.operationDate).getTime(),
  );
}

/**
 * Сортирует непривязанные расходные транзакции по релевантности для конкретного списания с Р/С:
 * 1. Точное совпадение суммы с остатком списания (приоритет №1).
 * 2. Сумма расхода <= остатка списания (может быть частью сплита).
 * 3. Близость по дате к банковскому списанию.
 */
export function rankCandidateExpenses(
  bankOpDateIso: string,
  remainingAmount: number,
  expenses: DebitMatchTransaction[],
  alreadyLinkedTxIds: Set<string>,
): RankedExpenseCandidate[] {
  const opTime = new Date(bankOpDateIso).getTime();

  const candidates: RankedExpenseCandidate[] = [];
  for (const tx of expenses) {
    if (tx.direction !== 'expense') continue;
    if (alreadyLinkedTxIds.has(tx.id)) continue;

    const amt = Math.round((parseFloat(String(tx.amount ?? '0')) || 0) * 100) / 100;
    if (amt <= 0) continue;

    const desc = (tx.description || '').trim();
    if (/корректировка остатка|корректировка баланса/i.test(desc)) continue;

    const txDate = tx.transaction_date || tx.created_at || '';
    const txTime = txDate ? new Date(txDate).getTime() : 0;
    const daysDiff =
      Number.isFinite(opTime) && txTime > 0 ? Math.abs(txTime - opTime) / (24 * 3600 * 1000) : 30;

    const isExactAmountMatch = Math.abs(amt - remainingAmount) < 1;
    let score = 0;
    if (isExactAmountMatch) score += 1000;
    else if (amt <= remainingAmount + 0.01) score += 200;

    // Бонус за близость даты (в пределах 7 дней)
    score += Math.max(0, 100 - Math.round(daysDiff * 12));

    candidates.push({
      id: tx.id,
      amount: amt,
      date: txDate,
      categoryName: tx.category?.name || 'Без статьи',
      description: desc || 'Расход',
      fromWalletId: tx.from_wallet_id ?? null,
      isExactAmountMatch,
      score,
    });
  }

  return candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return new Date(b.date).getTime() - new Date(a.date).getTime();
  });
}

/**
 * При привязке банковского списания к существующим расходам переводит их кошелёк
 * с «Сейф»/null на «Р/С Банк», если банковское списание полностью покрывает сумму расхода.
 * Это исключает ложный минус в кассе, когда выплату ЗП/расход по ошибке провели из сейфа.
 */
export async function syncLinkedTransactionsToBankWallet(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  params: {
    organizationId: string;
    bankWalletId: string;
    cashWalletId: string;
    allocations: Array<{ transaction_id: string; allocated_amount: number }>;
  },
): Promise<string[]> {
  const txIds = params.allocations.map((a) => a.transaction_id).filter(Boolean);
  if (txIds.length === 0) return [];

  const { data: txs } = await supabase
    .from('transactions')
    .select('id, amount, from_wallet_id')
    .eq('organization_id', params.organizationId)
    .in('id', txIds);

  if (!Array.isArray(txs) || txs.length === 0) return [];

  const allocByTx = new Map<string, number>();
  for (const a of params.allocations) {
    allocByTx.set(a.transaction_id, (allocByTx.get(a.transaction_id) ?? 0) + a.allocated_amount);
  }

  const switchedIds: string[] = [];
  for (const tx of txs as Array<{
    id: string;
    amount: string | number;
    from_wallet_id: string | null;
  }>) {
    const txAmount = parseFloat(String(tx.amount ?? '0')) || 0;
    const allocated = allocByTx.get(tx.id) ?? 0;
    const isCashOrEmpty = !tx.from_wallet_id || tx.from_wallet_id === params.cashWalletId;
    if (isCashOrEmpty && txAmount > 0 && allocated >= txAmount - 0.01) {
      const { error } = await supabase
        .from('transactions')
        .update({ from_wallet_id: params.bankWalletId })
        .eq('id', tx.id)
        .eq('organization_id', params.organizationId);
      if (!error) {
        switchedIds.push(tx.id);
      }
    }
  }
  return switchedIds;
}

/**
 * Ищет непривязанную выплату зарплаты («Выплата зарплаты...») на точно такую же сумму
 * в пределах ±48 часов, чтобы при разборе списания с Р/С (`create_and_link`) не создавать дубль.
 */
export async function findUnlinkedExactPayrollMatch(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  params: {
    organizationId: string;
    amount: number;
    txDateIso: string;
    excludeTxIds?: Set<string>;
  },
): Promise<{ id: string; from_wallet_id: string | null; description: string | null } | null> {
  const centerMs = Date.parse(params.txDateIso);
  if (!Number.isFinite(centerMs) || params.amount <= 0) return null;

  const windowMs = 48 * 3600 * 1000;
  const fromIso = new Date(centerMs - windowMs).toISOString();
  const toIso = new Date(centerMs + windowMs).toISOString();

  const { data: candidates } = await supabase
    .from('transactions')
    .select('id, amount, from_wallet_id, description, created_at')
    .eq('organization_id', params.organizationId)
    .eq('direction', 'expense')
    .eq('lifecycle_status', 'approved')
    .eq('settlement_status', 'completed')
    .ilike('description', 'Выплата зарплаты%')
    .gte('created_at', fromIso)
    .lte('created_at', toIso)
    .order('created_at', { ascending: false });

  if (!Array.isArray(candidates) || candidates.length === 0) return null;

  const exact = candidates.filter((c: { id: string; amount: string | number }) => {
    if (params.excludeTxIds?.has(c.id)) return false;
    const amt = parseFloat(String(c.amount ?? '0')) || 0;
    return Math.abs(amt - params.amount) < 0.01;
  });
  if (exact.length === 0) return null;

  const exactIds = exact.map((c: { id: string }) => c.id);
  const { data: existingLinks } = await supabase
    .from('bank_debit_links')
    .select('transaction_id')
    .eq('organization_id', params.organizationId)
    .in('transaction_id', exactIds);

  const linkedSet = new Set(
    (Array.isArray(existingLinks) ? existingLinks : []).map(
      (l: { transaction_id: string }) => l.transaction_id,
    ),
  );

  const match = exact.find((c: { id: string }) => !linkedSet.has(c.id));
  return match ?? null;
}

export interface DuplicateExpenseCandidate {
  id: string;
  amount: number;
  description: string;
  date: string;
  from_wallet_id: string | null;
  is_payroll: boolean;
}

const BALANCE_ADJUSTMENT_RE = /корректировка остатка|корректировка баланса/i;
const PAYROLL_PAYOUT_RE = /^выплата зарплаты/i;

export const DEFAULT_DUPLICATE_WINDOW_HOURS = 96;

/**
 * Результат проверки лимита распределения одной банковской операции в `bank_debit_links`.
 */
export interface BankOpAllocationLimitResult {
  allowed: boolean;
  existingAllocated: number;
  requestedAllocated: number;
  totalAfter: number;
  bankOperationAmount: number;
}

/**
 * Гарантирует, что суммарное распределение одной банковской операции Т-Банка
 * (`SUM(allocated_amount)` по активным транзакциям) не превышает `bank_operation_amount`.
 * Разрешает легальные сплиты (например, 1000 + 1000 + 1000 = 3000), но жёстко блокирует
 * двойную привязку одной и той же операции (2× суммы).
 */
export async function checkBankOpAllocationLimit(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  params: {
    organizationId: string;
    bankOperationId: string;
    bankOperationAmount: number;
    requestedAmount: number;
    excludeTransactionIds?: Set<string>;
    toleranceRub?: number;
  },
): Promise<BankOpAllocationLimitResult> {
  const tolerance = params.toleranceRub ?? 0.01;
  const { data: existingLinks } = await supabase
    .from('bank_debit_links')
    .select('transaction_id, allocated_amount')
    .eq('organization_id', params.organizationId)
    .eq('bank_operation_id', params.bankOperationId);

  const links = Array.isArray(existingLinks)
    ? (existingLinks as Array<{ transaction_id: string; allocated_amount: string | number }>)
    : [];

  let existingAllocated = 0;
  if (links.length > 0) {
    const txIds = links
      .map((l) => l.transaction_id)
      .filter((id) => !params.excludeTransactionIds?.has(id));
    if (txIds.length > 0) {
      const { data: txRows } = await supabase
        .from('transactions')
        .select('id, lifecycle_status')
        .in('id', txIds);

      const cancelledSet = new Set(
        (Array.isArray(txRows) ? txRows : [])
          .filter(
            (r: { id: string; lifecycle_status?: string | null }) =>
              r.lifecycle_status === 'cancelled',
          )
          .map((r: { id: string }) => r.id),
      );

      for (const link of links) {
        if (params.excludeTransactionIds?.has(link.transaction_id)) continue;
        if (cancelledSet.has(link.transaction_id)) continue;
        existingAllocated += parseFloat(String(link.allocated_amount ?? '0')) || 0;
      }
    }
  }

  existingAllocated = Math.round(existingAllocated * 100) / 100;
  const requestedAllocated = Math.round(params.requestedAmount * 100) / 100;
  const totalAfter = Math.round((existingAllocated + requestedAllocated) * 100) / 100;
  const bankOperationAmount = Math.round(params.bankOperationAmount * 100) / 100;

  return {
    allowed: totalAfter <= bankOperationAmount + tolerance,
    existingAllocated,
    requestedAllocated,
    totalAfter,
    bankOperationAmount,
  };
}

/**
 * Ищет непривязанные к `bank_debit_links` расходы на точно такую же сумму в окне ±96ч
 * (по `transaction_date` ИЛИ `created_at`).
 * Используется для блокировки создания дубля при разборе списаний с Р/С (`create_and_link`).
 */
export async function findUnlinkedExactExpenseMatch(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  params: {
    organizationId: string;
    amount: number;
    txDateIso: string;
    bankWalletId?: string;
    cashWalletId?: string;
    windowHours?: number;
    excludeTxIds?: Set<string>;
  },
): Promise<DuplicateExpenseCandidate[]> {
  const centerMs = Date.parse(params.txDateIso);
  if (!Number.isFinite(centerMs) || params.amount <= 0) return [];

  const windowMs = (params.windowHours ?? DEFAULT_DUPLICATE_WINDOW_HOURS) * 3600 * 1000;
  const fromIso = new Date(centerMs - windowMs).toISOString();
  const toIso = new Date(centerMs + windowMs).toISOString();

  const { data: candidates } = await supabase
    .from('transactions')
    .select('id, amount, from_wallet_id, description, transaction_date, created_at')
    .eq('organization_id', params.organizationId)
    .eq('direction', 'expense')
    .eq('lifecycle_status', 'approved')
    .eq('settlement_status', 'completed')
    .or(
      `and(transaction_date.gte.${fromIso},transaction_date.lte.${toIso}),and(created_at.gte.${fromIso},created_at.lte.${toIso})`,
    )
    .order('created_at', { ascending: false });

  if (!Array.isArray(candidates) || candidates.length === 0) return [];

  const allowedWallets =
    params.bankWalletId || params.cashWalletId
      ? new Set([params.bankWalletId, params.cashWalletId].filter(Boolean))
      : null;

  const exact = (
    candidates as Array<{
      id: string;
      amount: string | number;
      from_wallet_id: string | null;
      description: string | null;
      transaction_date?: string | null;
      created_at?: string | null;
    }>
  ).filter((c) => {
    if (params.excludeTxIds?.has(c.id)) return false;
    const amt = parseFloat(String(c.amount ?? '0')) || 0;
    if (Math.abs(amt - params.amount) >= 0.01) return false;
    const desc = (c.description ?? '').trim();
    if (BALANCE_ADJUSTMENT_RE.test(desc)) return false;
    if (allowedWallets && c.from_wallet_id && !allowedWallets.has(c.from_wallet_id)) {
      return false;
    }
    return true;
  });

  if (exact.length === 0) return [];

  const exactIds = exact.map((c) => c.id);
  const { data: existingLinks } = await supabase
    .from('bank_debit_links')
    .select('transaction_id')
    .eq('organization_id', params.organizationId)
    .in('transaction_id', exactIds);

  const linkedSet = new Set(
    (Array.isArray(existingLinks) ? existingLinks : []).map(
      (l: { transaction_id: string }) => l.transaction_id,
    ),
  );

  const unlinked: DuplicateExpenseCandidate[] = exact
    .filter((c) => !linkedSet.has(c.id))
    .map((c) => {
      const desc = (c.description ?? '').trim();
      return {
        id: c.id,
        amount: Math.round((parseFloat(String(c.amount ?? '0')) || 0) * 100) / 100,
        description: desc || 'Расход',
        date: c.transaction_date || c.created_at || params.txDateIso,
        from_wallet_id: c.from_wallet_id ?? null,
        is_payroll: PAYROLL_PAYOUT_RE.test(desc),
      };
    });

  return unlinked.sort((a, b) => {
    const aIsBank = params.bankWalletId && a.from_wallet_id === params.bankWalletId ? 1 : 0;
    const bIsBank = params.bankWalletId && b.from_wallet_id === params.bankWalletId ? 1 : 0;
    if (bIsBank !== aIsBank) return bIsBank - aIsBank;
    const aDiff = Math.abs(Date.parse(a.date) - centerMs);
    const bDiff = Math.abs(Date.parse(b.date) - centerMs);
    return aDiff - bDiff;
  });
}

/**
 * Проверяет наличие недавнего расхода на точно такую же сумму с того же кошелька
 * (Р/С, Сейф или Карта) в окне ±96 часов (по `transaction_date` ИЛИ `created_at`),
 * чтобы предотвратить дубль при ручном добавлении, категоризации или проводке.
 */
export async function findRecentDuplicateExpense(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  params: {
    organizationId: string;
    walletId: string;
    amount: number;
    txDateIso: string;
    windowHours?: number;
    excludeTxId?: string;
  },
): Promise<DuplicateExpenseCandidate | null> {
  const centerMs = Date.parse(params.txDateIso);
  if (!Number.isFinite(centerMs) || params.amount <= 0 || !params.walletId) return null;

  const windowMs = (params.windowHours ?? DEFAULT_DUPLICATE_WINDOW_HOURS) * 3600 * 1000;
  const fromIso = new Date(centerMs - windowMs).toISOString();
  const toIso = new Date(centerMs + windowMs).toISOString();

  const { data: candidates } = await supabase
    .from('transactions')
    .select('id, amount, from_wallet_id, description, transaction_date, created_at')
    .eq('organization_id', params.organizationId)
    .eq('direction', 'expense')
    .eq('from_wallet_id', params.walletId)
    .eq('lifecycle_status', 'approved')
    .eq('settlement_status', 'completed')
    .or(
      `and(transaction_date.gte.${fromIso},transaction_date.lte.${toIso}),and(created_at.gte.${fromIso},created_at.lte.${toIso})`,
    )
    .order('created_at', { ascending: false });

  if (!Array.isArray(candidates) || candidates.length === 0) return null;

  const match = (
    candidates as Array<{
      id: string;
      amount: string | number;
      from_wallet_id: string | null;
      description: string | null;
      transaction_date?: string | null;
      created_at?: string | null;
    }>
  ).find((c) => {
    if (params.excludeTxId && c.id === params.excludeTxId) return false;
    const amt = parseFloat(String(c.amount ?? '0')) || 0;
    if (Math.abs(amt - params.amount) >= 0.01) return false;
    const desc = (c.description ?? '').trim();
    if (BALANCE_ADJUSTMENT_RE.test(desc)) return false;
    return true;
  });

  if (!match) return null;
  const desc = (match.description ?? '').trim();
  return {
    id: match.id,
    amount: Math.round((parseFloat(String(match.amount ?? '0')) || 0) * 100) / 100,
    description: desc || 'Расход',
    date: match.transaction_date || match.created_at || params.txDateIso,
    from_wallet_id: match.from_wallet_id ?? null,
    is_payroll: PAYROLL_PAYOUT_RE.test(desc),
  };
}
