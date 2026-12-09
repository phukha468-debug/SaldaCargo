import type { SupabaseClient } from '@supabase/supabase-js';
import {
  DEFAULT_ORGANIZATION_ID,
  isInternalCounterparty,
  type OrganizationSettings,
} from '@saldacargo/shared';
import { resolveOrganizationFinanceIds } from '../organization';
import {
  classifyBusinessExpenseGroup,
  extractFuelLiters,
  getCubePricePerLiter,
  isBalanceAdjustmentTx,
  isCompanyCashExpense,
  isInternalMoneyTransfer,
  isPoolTopUpTransaction,
  unwrapJoined,
  type BusinessExpenseGroupCode,
  type ClassifiableTransaction,
} from './poolClassification';

export interface ExpenseGroupMeta {
  code: BusinessExpenseGroupCode;
  label: string;
  icon: string;
  isOverhead: boolean;
}

export const BUSINESS_EXPENSE_GROUPS: Record<BusinessExpenseGroupCode, ExpenseGroupMeta> = {
  fuel: { code: 'fuel', label: 'ГСМ и Топливо', icon: '⛽', isOverhead: false },
  payroll_linear: {
    code: 'payroll_linear',
    label: 'ФОТ Линейный (водители, грузчики, СТО)',
    icon: '👷',
    isOverhead: false,
  },
  parts_repair: {
    code: 'parts_repair',
    label: 'Запчасти и ремонт',
    icon: '🔧',
    isOverhead: false,
  },
  payroll_office: {
    code: 'payroll_office',
    label: 'ФОТ Офиса и Управления',
    icon: '👥',
    isOverhead: true,
  },
  loans_leasing: {
    code: 'loans_leasing',
    label: 'Кредиты и Лизинг',
    icon: '🏦',
    isOverhead: true,
  },
  tax: {
    code: 'tax',
    label: 'Налоги, взносы и сборы',
    icon: '📑',
    isOverhead: true,
  },
  advertising: {
    code: 'advertising',
    label: 'Реклама и маркетинг',
    icon: '📣',
    isOverhead: true,
  },
  rent_office: {
    code: 'rent_office',
    label: 'Аренда офиса, связь и IT',
    icon: '🏢',
    isOverhead: true,
  },
  bank_commission: {
    code: 'bank_commission',
    label: 'Банковские комиссии',
    icon: '💳',
    isOverhead: true,
  },
  other: {
    code: 'other',
    label: 'Прочие разовые расходы',
    icon: '📦',
    isOverhead: true,
  },
};

export interface ReportTransactionRow extends ClassifiableTransaction {
  id: string;
  created_at?: string | null;
  transaction_date?: string | null;
  counterparty?: { name?: string | null } | null;
}

export interface ExpenseReportItem {
  id: string;
  date: string;
  description: string;
  categoryName: string;
  walletKind: 'bank' | 'cash' | 'garage' | 'accountable';
  amount: number;
  group: BusinessExpenseGroupCode;
}

export interface ExpenseGroupSummary {
  code: BusinessExpenseGroupCode | 'warehouse_parts_stock';
  label: string;
  icon: string;
  isOverhead: boolean;
  shortSummary: string;
  amount: number;
  count: number;
  items: ExpenseReportItem[];
}

export interface UnmatchedBankFuelItem {
  id: string;
  date: string;
  amount: number;
  description: string;
  walletLabel: string;
}

export interface FuelBalanceSummary {
  cubePricePerLiter: number;
  purchasedCubeRub: number;
  purchasedCubeLiters: number;
  purchasedCardRub: number;
  spentCashInTripsRub: number;
  totalCashFuelRub: number;
  consumedCubeRub: number;
  consumedCubeLiters: number;
  consumedCardRub: number;
  consumedCashRub: number;
  totalConsumedByFleetRub: number;
  /** Списания Т-Авто / ГСМ с Р/С, совпавшие с отчётами водителей (без дублей) */
  matchedBankFuelRub: number;
  /** Списания Т-Авто / ГСМ с Р/С, не привязанные к рейсам и не совпавшие с чеками водителей */
  unmatchedBankFuelRub: number;
  unmatchedBankFuelItems: UnmatchedBankFuelItem[];
  /** Единая экономическая статья «Топливо» (Вариант 1): выкатано в рейсах + непривязанные списания Т-Авто с Р/С */
  effectiveFuelRub: number;
}

export interface TripFuelExpenseForReconcile {
  id: string;
  tripId: string;
  dateIso: string;
  amount: number;
  paymentMethod: string;
}

export interface BankFuelTxForReconcile {
  id: string;
  dateIso: string;
  amount: number;
  description: string;
  tripId: string | null;
  walletLabel: string;
}

/**
 * Сверяет прямые банковские списания за топливо (карта Т-Авто / АЗС с Р/С) с расходами водителей в рейсах,
 * чтобы:
 * 1) Исключить двойной счёт, когда водитель указал заправку в рейсе И с Р/С прошло списание на ту же сумму (±3% / ±100 ₽ в окне ±36ч).
 * 2) Выявить «потерянные» списания Т-Авто с Р/С, которые водитель забыл внести в рейс, и включить их в единую статью «Топливо».
 */
export function reconcileBankFuelWithTrips(
  bankFuelTxs: BankFuelTxForReconcile[],
  tripFuelExpenses: TripFuelExpenseForReconcile[],
): {
  matchedBankFuelRub: number;
  unmatchedBankFuelRub: number;
  unmatchedBankFuelItems: UnmatchedBankFuelItem[];
} {
  const usedTripExpIds = new Set<string>();
  const windowMs = 36 * 3600 * 1000;

  let matchedBankFuelRub = 0;
  let unmatchedBankFuelRub = 0;
  const unmatchedBankFuelItems: UnmatchedBankFuelItem[] = [];

  for (const tx of bankFuelTxs) {
    if (tx.amount <= 0) continue;

    // Если транзакция уже явно привязана к рейсу — считаем её сверенной
    if (tx.tripId) {
      matchedBankFuelRub += tx.amount;
      continue;
    }

    const txMs = Date.parse(tx.dateIso);
    const tolerance = Math.max(100, tx.amount * 0.03);

    let bestMatch: TripFuelExpenseForReconcile | null = null;
    let bestDiff = Infinity;

    for (const exp of tripFuelExpenses) {
      if (usedTripExpIds.has(exp.id)) continue;
      if (exp.paymentMethod === 'cube') continue;

      const amtDiff = Math.abs(exp.amount - tx.amount);
      if (amtDiff > tolerance) continue;

      const expMs = Date.parse(exp.dateIso);
      if (Number.isFinite(txMs) && Number.isFinite(expMs)) {
        if (Math.abs(txMs - expMs) > windowMs) continue;
      }

      if (amtDiff < bestDiff) {
        bestDiff = amtDiff;
        bestMatch = exp;
      }
    }

    if (bestMatch) {
      usedTripExpIds.add(bestMatch.id);
      matchedBankFuelRub += tx.amount;
    } else {
      unmatchedBankFuelRub += tx.amount;
      unmatchedBankFuelItems.push({
        id: tx.id,
        date: tx.dateIso,
        amount: Math.round(tx.amount * 100) / 100,
        description: tx.description || 'Топливо (Т-Авто / Р/С)',
        walletLabel: tx.walletLabel,
      });
    }
  }

  return {
    matchedBankFuelRub: Math.round(matchedBankFuelRub * 100) / 100,
    unmatchedBankFuelRub: Math.round(unmatchedBankFuelRub * 100) / 100,
    unmatchedBankFuelItems: unmatchedBankFuelItems.sort((a, b) => b.date.localeCompare(a.date)),
  };
}

export interface AggregatedCashExpenses {
  totalCashExpenses: number;
  directCashExpenses: number;
  overheadCashExpenses: number;
  unallocatedPartsStockAmount: number;
  totalReviewBusinessOverhead: number;
  byGroup: Record<BusinessExpenseGroupCode, number>;
  allGroups: ExpenseGroupSummary[];
  reviewOverheadGroups: ExpenseGroupSummary[];
  cleanItems: ExpenseReportItem[];
}

export interface PeriodBusinessReport {
  startIso: string;
  endIso: string;
  revenue: {
    trips: number;
    garageClient: number;
    otherIncome: number;
    total: number;
  };
  expenses: AggregatedCashExpenses;
  fuelBalance: FuelBalanceSummary;
  netCashProfit: number;
}

function deduplicateSummaryFssp<T extends ClassifiableTransaction>(rows: T[]): T[] {
  return rows.filter((tx, _, arr) => {
    const txCat = unwrapJoined(tx.category);
    const text = `${tx.description ?? ''} ${txCat?.name ?? ''}`;
    if (!/фссп|исполнит|взп|пристав|удержан.*зарплат/i.test(text)) return true;

    const amt = parseFloat(String(tx.amount ?? '0')) || 0;
    const txDay = String(
      (tx as { transaction_date?: string; created_at?: string }).transaction_date ??
        (tx as { created_at?: string }).created_at ??
        '',
    ).slice(0, 10);

    const others = arr.filter((o) => {
      if (o.id === tx.id) return false;
      const oDay = String(
        (o as { transaction_date?: string; created_at?: string }).transaction_date ??
          (o as { created_at?: string }).created_at ??
          '',
      ).slice(0, 10);
      if (txDay && oDay && txDay !== oDay) return false;
      const oCat = unwrapJoined(o.category);
      const oText = `${o.description ?? ''} ${oCat?.name ?? ''}`;
      return /фссп|исполнит|взп|пристав|удержан.*зарплат/i.test(oText);
    });

    if (others.length >= 2) {
      const sumOthers = others.reduce((s, o) => s + (parseFloat(String(o.amount ?? '0')) || 0), 0);
      if (Math.abs(sumOthers - amt) < 1) return false;
    }
    return true;
  });
}

function buildShortSummary(items: ExpenseReportItem[], fallbackLabel: string): string {
  if (items.length === 0) return fallbackLabel;
  const uniqueTitles: string[] = [];
  for (const item of items) {
    const clean = item.description.replace(/\s+/g, ' ').trim();
    if (clean && !uniqueTitles.includes(clean)) {
      uniqueTitles.push(clean);
    }
    if (uniqueTitles.length >= 3) break;
  }
  const head = uniqueTitles.join(' · ');
  return items.length > uniqueTitles.length
    ? `${head} (+ещё ${items.length - uniqueTitles.length})`
    : head;
}

/**
 * Чистая агрегация кассовых расходов компании без единого дубля Кубика, ТК и внутренних переводов.
 * Формирует также блок `reviewOverheadGroups` («Расходы бизнеса вне авто») для раздела «Ревью → История».
 */
export function aggregateCompanyCashExpenses(
  rawTransactions: ReportTransactionRow[],
  options?: {
    orgSettings?: OrganizationSettings;
    allocatedServiceOrderPartsAndExternalRub?: number;
  },
): AggregatedCashExpenses {
  const ids = resolveOrganizationFinanceIds(options?.orgSettings);
  const filtered = deduplicateSummaryFssp(
    rawTransactions.filter((tx) => isCompanyCashExpense(tx, ids)),
  );

  const byGroup: Record<BusinessExpenseGroupCode, number> = {
    fuel: 0,
    payroll_linear: 0,
    payroll_office: 0,
    parts_repair: 0,
    loans_leasing: 0,
    tax: 0,
    advertising: 0,
    rent_office: 0,
    bank_commission: 0,
    other: 0,
  };

  const itemsByGroup: Record<BusinessExpenseGroupCode, ExpenseReportItem[]> = {
    fuel: [],
    payroll_linear: [],
    payroll_office: [],
    parts_repair: [],
    loans_leasing: [],
    tax: [],
    advertising: [],
    rent_office: [],
    bank_commission: [],
    other: [],
  };

  const cleanItems: ExpenseReportItem[] = [];

  for (const tx of filtered) {
    const amount = Math.round((parseFloat(String(tx.amount ?? '0')) || 0) * 100) / 100;
    if (amount <= 0) continue;

    const group = classifyBusinessExpenseGroup(tx, options?.orgSettings);
    byGroup[group] = Math.round((byGroup[group] + amount) * 100) / 100;

    const walletKind: ExpenseReportItem['walletKind'] =
      tx.from_wallet_id === ids.cashId
        ? 'cash'
        : tx.from_wallet_id === ids.garageId
          ? 'garage'
          : tx.from_wallet_id === ids.bankId
            ? 'bank'
            : 'accountable';

    const txCat = unwrapJoined(tx.category);
    const defaultTitle = isPoolTopUpTransaction(tx, ids)
      ? tx.to_wallet_id === ids.fuelCubeId
        ? 'Закупка ДТ в Кубик (База)'
        : 'Пополнение Топливной карты (ТК)'
      : txCat?.name || BUSINESS_EXPENSE_GROUPS[group].label;

    const item: ExpenseReportItem = {
      id: tx.id,
      date: tx.transaction_date || tx.created_at || '',
      description: (tx.description || defaultTitle).trim(),
      categoryName: txCat?.name || BUSINESS_EXPENSE_GROUPS[group].label,
      walletKind,
      amount,
      group,
    };

    itemsByGroup[group].push(item);
    cleanItems.push(item);
  }

  const allGroups: ExpenseGroupSummary[] = (
    Object.keys(BUSINESS_EXPENSE_GROUPS) as BusinessExpenseGroupCode[]
  )
    .map((code) => {
      const meta = BUSINESS_EXPENSE_GROUPS[code];
      const list = itemsByGroup[code];
      return {
        code,
        label: meta.label,
        icon: meta.icon,
        isOverhead: meta.isOverhead,
        shortSummary: buildShortSummary(list, meta.label),
        amount: byGroup[code],
        count: list.length,
        items: list,
      };
    })
    .filter((g) => g.amount > 0)
    .sort((a, b) => b.amount - a.amount);

  const directCashExpenses =
    Math.round((byGroup.fuel + byGroup.payroll_linear + byGroup.parts_repair) * 100) / 100;
  const overheadCashExpenses =
    Math.round(
      (byGroup.payroll_office +
        byGroup.loans_leasing +
        byGroup.tax +
        byGroup.advertising +
        byGroup.rent_office +
        byGroup.bank_commission +
        byGroup.other) *
        100,
    ) / 100;
  const totalCashExpenses = Math.round((directCashExpenses + overheadCashExpenses) * 100) / 100;

  // Запчасти, купленные за деньги на склад, но ещё НЕ списанные в закрытые заказ-наряды ТО периода
  const allocatedParts = Math.max(0, options?.allocatedServiceOrderPartsAndExternalRub ?? 0);
  const unallocatedPartsStockAmount = Math.max(
    0,
    Math.round((byGroup.parts_repair - allocatedParts) * 100) / 100,
  );

  const reviewOverheadGroups: ExpenseGroupSummary[] = allGroups.filter((g) => g.isOverhead);

  if (unallocatedPartsStockAmount > 0) {
    const partsItems = itemsByGroup.parts_repair.filter((i) => !i.description.includes('Наряд ТО'));
    reviewOverheadGroups.push({
      code: 'warehouse_parts_stock',
      label: 'Запчасти (закуп на склад вне ТО)',
      icon: '📦',
      isOverhead: true,
      shortSummary:
        partsItems.length > 0
          ? buildShortSummary(partsItems, 'Запас запчастей и расходников на складе')
          : 'Закуп запчастей сверх списанных в наряды ТО периода',
      amount: unallocatedPartsStockAmount,
      count: partsItems.length || itemsByGroup.parts_repair.length,
      items: partsItems.length > 0 ? partsItems : itemsByGroup.parts_repair,
    });
    reviewOverheadGroups.sort((a, b) => b.amount - a.amount);
  }

  const totalReviewBusinessOverhead =
    Math.round((overheadCashExpenses + unallocatedPartsStockAmount) * 100) / 100;

  return {
    totalCashExpenses,
    directCashExpenses,
    overheadCashExpenses,
    unallocatedPartsStockAmount,
    totalReviewBusinessOverhead,
    byGroup,
    allGroups,
    reviewOverheadGroups,
    cleanItems,
  };
}

/**
 * Единый сервис расчёта финансового отчёта компании за период (День / Неделя / Месяц).
 */
export async function fetchPeriodBusinessReport(
  supabase: SupabaseClient,
  params: {
    startIso: string;
    endIso: string;
    organizationId?: string;
    orgSettings?: OrganizationSettings;
    includeGarage?: boolean;
  },
): Promise<PeriodBusinessReport> {
  const organizationId = params.organizationId || DEFAULT_ORGANIZATION_ID;
  const orgSettings = params.orgSettings;
  const ids = resolveOrganizationFinanceIds(orgSettings);
  const cubePrice = getCubePricePerLiter(orgSettings);
  const includeGarage = params.includeGarage !== false;

  const [txRes, tripsRes, soRes] = await Promise.all([
    supabase
      .from('transactions')
      .select(
        `
        id, amount, direction, description, category_id,
        from_wallet_id, to_wallet_id, trip_id, trip_order_id, service_order_id, related_user_id,
        lifecycle_status, settlement_status, transaction_date, created_at,
        category:transaction_categories(id, code, name),
        related_user:users!transactions_related_user_id_fkey(id, name, roles)
      `,
      )
      .eq('organization_id', organizationId)
      .eq('lifecycle_status', 'approved')
      .eq('settlement_status', 'completed')
      .gte('transaction_date', params.startIso)
      .lte('transaction_date', params.endIso)
      .order('transaction_date', { ascending: false }),

    supabase
      .from('trips')
      .select(
        `
        id, started_at, lifecycle_status,
        trip_orders(id, amount, payment_method, settlement_status, lifecycle_status, counterparty:counterparties(name)),
        trip_expenses(id, amount, payment_method, category_id, description)
      `,
      )
      .eq('organization_id', organizationId)
      .eq('lifecycle_status', 'approved')
      .gte('started_at', params.startIso)
      .lte('started_at', params.endIso),

    includeGarage
      ? supabase
          .from('service_orders')
          .select(
            `
            id, machine_type, lifecycle_status, payment_received, created_at,
            service_order_works(price_client, status),
            service_order_parts(client_price, unit_price, quantity)
          `,
          )
          .eq('organization_id', organizationId)
          .eq('lifecycle_status', 'approved')
          .gte('created_at', params.startIso)
          .lte('created_at', params.endIso)
      : Promise.resolve({ data: [], error: null }),
  ]);

  const rawTxs: ReportTransactionRow[] = ((txRes.data ?? []) as Array<Record<string, unknown>>).map(
    (r) => {
      const catRaw = Array.isArray(r.category) ? r.category[0] : r.category;
      const userRaw = Array.isArray(r.related_user) ? r.related_user[0] : r.related_user;
      return {
        id: String(r.id ?? ''),
        amount: r.amount as string | number | null,
        direction: (r.direction as string | null) ?? null,
        description: (r.description as string | null) ?? null,
        category_id: (r.category_id as string | null) ?? null,
        from_wallet_id: (r.from_wallet_id as string | null) ?? null,
        to_wallet_id: (r.to_wallet_id as string | null) ?? null,
        trip_id: (r.trip_id as string | null) ?? null,
        trip_order_id: (r.trip_order_id as string | null) ?? null,
        service_order_id: (r.service_order_id as string | null) ?? null,
        related_user_id: (r.related_user_id as string | null) ?? null,
        lifecycle_status: (r.lifecycle_status as string | null) ?? null,
        settlement_status: (r.settlement_status as string | null) ?? null,
        transaction_date: (r.transaction_date as string | null) ?? null,
        created_at: (r.created_at as string | null) ?? null,
        category: (catRaw as ReportTransactionRow['category']) ?? null,
        related_user: (userRaw as ReportTransactionRow['related_user']) ?? null,
      };
    },
  );

  // 1. Доходы рейсов + натуральный расход топлива машинами из рейсов
  let tripsRevenue = 0;
  let consumedCubeRub = 0;
  let consumedCubeLiters = 0;
  let consumedCardRub = 0;
  let consumedCashRub = 0;
  const tripFuelExpensesForReconcile: TripFuelExpenseForReconcile[] = [];

  for (const trip of (tripsRes.data ?? []) as Array<Record<string, unknown>>) {
    const tripId = String(trip.id ?? '');
    const tripDateIso = String(trip.started_at ?? params.startIso);
    const orders = (trip.trip_orders as Array<Record<string, unknown>> | null) ?? [];
    for (const o of orders) {
      if (o.lifecycle_status === 'cancelled') continue;
      if (o.settlement_status !== 'completed') continue;
      const cpRaw = Array.isArray(o.counterparty) ? o.counterparty[0] : o.counterparty;
      const cpName = (cpRaw as { name?: string | null } | null)?.name ?? null;
      if (isInternalCounterparty(cpName, orgSettings)) continue;
      tripsRevenue += parseFloat(String(o.amount ?? '0')) || 0;
    }

    const exps = (trip.trip_expenses as Array<Record<string, unknown>> | null) ?? [];
    for (const e of exps) {
      const amt = parseFloat(String(e.amount ?? '0')) || 0;
      if (amt <= 0) continue;
      const pm = String(e.payment_method ?? '');
      const desc = String(e.description ?? '');
      const isFuelExp =
        pm === 'cube' ||
        pm === 'fuel_card' ||
        e.category_id === ids.fuelCat ||
        /гсм|топлив|дизел|бензин|заправ|кубик/i.test(desc);
      if (!isFuelExp) continue;

      tripFuelExpensesForReconcile.push({
        id: String(e.id ?? `${tripId}-${amt}-${pm}`),
        tripId,
        dateIso: tripDateIso,
        amount: amt,
        paymentMethod: pm || 'cash',
      });

      if (pm === 'cube') {
        consumedCubeRub += amt;
        consumedCubeLiters += extractFuelLiters({ description: desc, amount: amt }, cubePrice);
      } else if (pm === 'fuel_card') {
        consumedCardRub += amt;
      } else {
        consumedCashRub += amt;
      }
    }
  }

  // 2. Доходы и списанные запчасти СТО
  let garageClientRevenue = 0;
  let allocatedPartsRub = 0;

  for (const so of (soRes.data ?? []) as Array<Record<string, unknown>>) {
    const parts = (so.service_order_parts as Array<Record<string, unknown>> | null) ?? [];
    const works = (so.service_order_works as Array<Record<string, unknown>> | null) ?? [];
    for (const p of parts) {
      const qty = parseFloat(String(p.quantity ?? '1')) || 1;
      allocatedPartsRub += (parseFloat(String(p.unit_price ?? '0')) || 0) * qty;
      if (so.machine_type === 'client') {
        garageClientRevenue += (parseFloat(String(p.client_price ?? '0')) || 0) * qty;
      }
    }
    if (so.machine_type === 'client') {
      for (const w of works) {
        if (w.status === 'cancelled') continue;
        garageClientRevenue += parseFloat(String(w.price_client ?? '0')) || 0;
      }
    }
  }

  // 3. Прочие прямые доходы (без дублирования выручки рейсов, СТО и зачёта авансов)
  let otherIncome = 0;
  for (const tx of rawTxs) {
    if (tx.direction !== 'income') continue;
    if (!tx.to_wallet_id) continue;
    if (tx.trip_id || tx.trip_order_id || tx.service_order_id) continue;
    if (isBalanceAdjustmentTx(tx.description)) continue;
    if (isInternalMoneyTransfer(tx, ids)) continue;
    const catCode = (unwrapJoined(tx.category)?.code ?? '').toUpperCase();
    if (
      catCode === 'ADVANCE_PAYMENT' ||
      catCode === 'TRIP_REVENUE' ||
      catCode === 'SERVICE_REVENUE'
    ) {
      continue;
    }
    otherIncome += parseFloat(String(tx.amount ?? '0')) || 0;
  }

  // 4. Кассовые расходы + Топливный баланс (Куплено в Кубик / ТК / Нал)
  const expenses = aggregateCompanyCashExpenses(rawTxs, {
    orgSettings,
    allocatedServiceOrderPartsAndExternalRub: allocatedPartsRub,
  });

  let purchasedCubeRub = 0;
  let purchasedCubeLiters = 0;
  let purchasedCardRub = 0;
  let spentCashInTripsRub = 0;
  const bankFuelTxsForReconcile: BankFuelTxForReconcile[] = [];

  for (const tx of rawTxs) {
    if (!isCompanyCashExpense(tx, ids)) continue;
    const amt = parseFloat(String(tx.amount ?? '0')) || 0;
    if (amt <= 0) continue;

    if (tx.to_wallet_id === ids.fuelCubeId) {
      purchasedCubeRub += amt;
      purchasedCubeLiters += extractFuelLiters(
        { description: tx.description, amount: amt },
        cubePrice,
      );
    } else if (tx.to_wallet_id === ids.fuelCardId) {
      purchasedCardRub += amt;
    } else if (classifyBusinessExpenseGroup(tx, orgSettings) === 'fuel') {
      if (/кубик/i.test(tx.description ?? '')) {
        purchasedCubeRub += amt;
        purchasedCubeLiters += extractFuelLiters(
          { description: tx.description, amount: amt },
          cubePrice,
        );
      } else if (
        tx.from_wallet_id === ids.bankId ||
        /опти-?24|топливн.*карт|т-авто|\bтк\b/i.test(tx.description ?? '')
      ) {
        purchasedCardRub += amt;
        bankFuelTxsForReconcile.push({
          id: tx.id,
          dateIso: tx.transaction_date ?? tx.created_at ?? params.startIso,
          amount: amt,
          description: tx.description ?? 'Топливо (Т-Авто / Р/С)',
          tripId: tx.trip_id ?? null,
          walletLabel: tx.from_wallet_id === ids.bankId ? 'Р/С' : 'Сейф',
        });
      } else {
        spentCashInTripsRub += amt;
      }
    }
  }

  const bankReconcile = reconcileBankFuelWithTrips(
    bankFuelTxsForReconcile,
    tripFuelExpensesForReconcile,
  );
  const totalConsumedByFleetRub =
    Math.round((consumedCubeRub + consumedCardRub + consumedCashRub) * 100) / 100;
  const effectiveFuelRub =
    Math.round((totalConsumedByFleetRub + bankReconcile.unmatchedBankFuelRub) * 100) / 100;

  const totalRevenue = Math.round((tripsRevenue + garageClientRevenue + otherIncome) * 100) / 100;
  const netCashProfit = Math.round((totalRevenue - expenses.totalCashExpenses) * 100) / 100;

  return {
    startIso: params.startIso,
    endIso: params.endIso,
    revenue: {
      trips: Math.round(tripsRevenue * 100) / 100,
      garageClient: Math.round(garageClientRevenue * 100) / 100,
      otherIncome: Math.round(otherIncome * 100) / 100,
      total: totalRevenue,
    },
    expenses,
    fuelBalance: {
      cubePricePerLiter: cubePrice,
      purchasedCubeRub: Math.round(purchasedCubeRub * 100) / 100,
      purchasedCubeLiters: Math.round(purchasedCubeLiters * 10) / 10,
      purchasedCardRub: Math.round(purchasedCardRub * 100) / 100,
      spentCashInTripsRub: Math.round(spentCashInTripsRub * 100) / 100,
      totalCashFuelRub: expenses.byGroup.fuel,
      consumedCubeRub: Math.round(consumedCubeRub * 100) / 100,
      consumedCubeLiters: Math.round(consumedCubeLiters * 10) / 10,
      consumedCardRub: Math.round(consumedCardRub * 100) / 100,
      consumedCashRub: Math.round(consumedCashRub * 100) / 100,
      totalConsumedByFleetRub,
      matchedBankFuelRub: bankReconcile.matchedBankFuelRub,
      unmatchedBankFuelRub: bankReconcile.unmatchedBankFuelRub,
      unmatchedBankFuelItems: bankReconcile.unmatchedBankFuelItems,
      effectiveFuelRub,
    },
    netCashProfit,
  };
}
