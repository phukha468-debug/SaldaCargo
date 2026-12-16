import type { SupabaseClient } from '@supabase/supabase-js';
import {
  ApiError,
  cancelPrepaymentSchema,
  createPrepaymentSchema,
  createServiceActSchema,
  createServicePresetSchema,
  deleteServicePresetSchema,
  formatKopeksToMoney,
  parseMoneyToKopeks,
  patchServiceActSchema,
  type CancelPrepaymentInput,
  type CreatePrepaymentInput,
  type CreateServiceActInput,
  type CreateServicePresetInput,
  type PatchServiceActInput,
} from '@saldacargo/shared';
import type {
  ServiceActLineItem,
  ServiceActPrintInput,
} from '../documents/serviceActHtmlGenerator';

export {
  createPrepaymentSchema,
  cancelPrepaymentSchema,
  createServiceActSchema,
  patchServiceActSchema,
  createServicePresetSchema,
  deleteServicePresetSchema,
  type CreatePrepaymentInput,
  type CancelPrepaymentInput,
  type CreateServiceActInput,
  type PatchServiceActInput,
  type CreateServicePresetInput,
};

// ── Доменные типы ──────────────────────────────────────────────────────────

export interface PrepaymentTrancheRecord {
  id: string;
  counterparty_id: string;
  legal_entity_id: string | null;
  amount: string;
  received_date: string;
  document_ref: string | null;
  bank_transaction_id: string | null;
  notes: string | null;
  created_at: string;
}

export interface ServicePresetRecord {
  id: string;
  counterparty_id: string;
  service_title: string;
  unit: string;
  default_price: string;
}

export interface ServiceActRecord {
  id: string;
  counterparty_id: string;
  legal_entity_id: string | null;
  act_number: string;
  act_date: string;
  service_title: string;
  quantity: number;
  unit: string;
  vat_label: string;
  unit_price: string;
  total_amount: string;
  trip_order_id: string | null;
  manual_receivable_id: string | null;
  trip_number: number | null;
  notes: string | null;
  created_at: string;
}

export interface PendingClientTripItem {
  id: string;
  source_kind: 'trip_order' | 'manual_receivable';
  trip_number: number | null;
  date: string;
  amount: string;
  description: string;
  driver_name: string | null;
  asset_name: string | null;
}

export interface CounterpartyPrepaymentSummary {
  counterparty_id: string;
  counterparty_name: string;
  inn: string | null;
  kpp: string | null;
  legal_address: string | null;
  total_prepaid: string;
  total_acts_amount: string;
  remaining_balance: string;
  used_percent: number;
  prepayments: PrepaymentTrancheRecord[];
  acts: ServiceActRecord[];
  presets: ServicePresetRecord[];
  pending_trips: PendingClientTripItem[];
}

export interface PrepaymentsOverviewResult {
  summaries: CounterpartyPrepaymentSummary[];
  totals: {
    total_prepaid: string;
    total_acts_amount: string;
    total_remaining: string;
    acts_count: number;
  };
  next_act_number: string;
  default_legal_entity: {
    id: string;
    name: string;
    inn: string | null;
    vat_label: string;
  } | null;
  legal_entities: Array<{
    id: string;
    name: string;
    inn: string | null;
    vat_label: string;
  }>;
  available_counterparties: Array<{
    id: string;
    name: string;
    inn: string | null;
    is_legal_entity: boolean;
  }>;
}

// ── Внутренние raw-строки таблиц ───────────────────────────────────────────

interface RawPrepaymentRow {
  id: string;
  organization_id: string;
  counterparty_id: string;
  legal_entity_id: string | null;
  amount: string | number;
  received_date: string;
  document_ref: string | null;
  bank_transaction_id: string | null;
  notes: string | null;
  lifecycle_status: string;
  created_at: string;
}

interface RawPresetRow {
  id: string;
  organization_id: string;
  counterparty_id: string;
  service_title: string;
  unit: string;
  default_price: string | number;
  is_active: boolean;
}

interface RawServiceActRow {
  id: string;
  organization_id: string;
  counterparty_id: string;
  legal_entity_id: string | null;
  act_number: string;
  act_date: string;
  service_title: string;
  quantity: string | number;
  unit: string;
  vat_label: string;
  unit_price: string | number;
  total_amount: string | number;
  trip_order_id: string | null;
  manual_receivable_id: string | null;
  notes: string | null;
  lifecycle_status: string;
  created_at: string;
}

interface RawCounterpartyRow {
  id: string;
  name: string;
  inn: string | null;
  kpp: string | null;
  legal_address: string | null;
  is_legal_entity: boolean | null;
}

interface RawLegalEntityRow {
  id: string;
  name: string;
  inn: string | null;
  kpp: string | null;
  legal_address: string | null;
  tax_regime: string | null;
  is_active: boolean | null;
}

interface RawPendingTripOrderRow {
  id: string;
  counterparty_id: string | null;
  amount: string | number;
  description: string | null;
  created_at: string;
  trip: {
    trip_number: number | null;
    started_at: string | null;
    driver: { name: string | null } | null;
    asset: { short_name: string | null; reg_number: string | null } | null;
  } | null;
}

interface RawManualReceivableRow {
  id: string;
  counterparty_id: string;
  amount: string | number;
  date: string;
  description: string | null;
}

// ── Чистые вспомогательные функции расчёта ─────────────────────────────────

export function toNormalizedMoneyString(val: string | number | null | undefined): string {
  if (val === null || val === undefined) return '0.00';
  const kop = parseMoneyToKopeks(String(val));
  return formatSignedKopeks(kop);
}

export function formatSignedKopeks(kopeks: number): string {
  if (kopeks < 0) {
    return `-${formatKopeksToMoney(Math.abs(kopeks))}`;
  }
  return formatKopeksToMoney(kopeks);
}

export function computeActTotalMoney(unitPrice: string, quantity: number): string {
  const unitKopeks = parseMoneyToKopeks(unitPrice);
  const totalKopeks = Math.round(unitKopeks * quantity);
  if (totalKopeks < 0) {
    throw new ApiError(400, 'Итоговая сумма акта не может быть отрицательной');
  }
  return formatKopeksToMoney(totalKopeks);
}

export function calculatePrepaymentBalance(
  prepaymentAmounts: readonly string[],
  actAmounts: readonly string[],
): {
  total_prepaid: string;
  total_acts_amount: string;
  remaining_balance: string;
  used_percent: number;
} {
  const prepaidKopeks = prepaymentAmounts.reduce((acc, a) => acc + parseMoneyToKopeks(a), 0);
  const actsKopeks = actAmounts.reduce((acc, a) => acc + parseMoneyToKopeks(a), 0);
  const remainingKopeks = prepaidKopeks - actsKopeks;
  const usedPercent =
    prepaidKopeks > 0
      ? Math.min(100, Math.max(0, Math.round((actsKopeks / prepaidKopeks) * 100)))
      : 0;

  return {
    total_prepaid: formatSignedKopeks(prepaidKopeks),
    total_acts_amount: formatSignedKopeks(actsKopeks),
    remaining_balance: formatSignedKopeks(remainingKopeks),
    used_percent: usedPercent,
  };
}

export function suggestNextActNumber(existingActNumbers: readonly string[]): string {
  let maxNum = 0;
  for (const raw of existingActNumbers) {
    const match = String(raw)
      .trim()
      .match(/(\d+)\s*$/);
    if (match?.[1]) {
      const parsed = parseInt(match[1], 10);
      if (!Number.isNaN(parsed) && parsed > maxNum) {
        maxNum = parsed;
      }
    }
  }
  return String(maxNum + 1);
}

function resolveVatLabelFromTaxRegime(taxRegime: string | null | undefined): string {
  if (!taxRegime) return 'Без НДС';
  const norm = taxRegime.toLowerCase();
  if (norm.includes('20')) return '20%';
  if (norm.includes('5')) return '5%';
  if (norm.includes('7')) return '7%';
  return 'Без НДС';
}

function mapActRow(
  row: RawServiceActRow,
  tripNumbersByOrderId?: Map<string, number>,
): ServiceActRecord {
  return {
    id: row.id,
    counterparty_id: row.counterparty_id,
    legal_entity_id: row.legal_entity_id,
    act_number: row.act_number,
    act_date: row.act_date,
    service_title: row.service_title,
    quantity: Number(row.quantity) || 1,
    unit: row.unit,
    vat_label: row.vat_label,
    unit_price: toNormalizedMoneyString(row.unit_price),
    total_amount: toNormalizedMoneyString(row.total_amount),
    trip_order_id: row.trip_order_id,
    manual_receivable_id: row.manual_receivable_id,
    trip_number: row.trip_order_id ? (tripNumbersByOrderId?.get(row.trip_order_id) ?? null) : null,
    notes: row.notes,
    created_at: row.created_at,
  };
}

function mapPrepaymentRow(row: RawPrepaymentRow): PrepaymentTrancheRecord {
  return {
    id: row.id,
    counterparty_id: row.counterparty_id,
    legal_entity_id: row.legal_entity_id,
    amount: toNormalizedMoneyString(row.amount),
    received_date: row.received_date,
    document_ref: row.document_ref,
    bank_transaction_id: row.bank_transaction_id,
    notes: row.notes,
    created_at: row.created_at,
  };
}

// ── Сервисные операции ─────────────────────────────────────────────────────

export async function getPrepaymentsOverview(
  supabase: SupabaseClient,
  organizationId: string,
): Promise<PrepaymentsOverviewResult> {
  const [
    { data: prepaymentsData, error: prepErr },
    { data: actsData, error: actsErr },
    { data: presetsData, error: presetsErr },
    { data: legalData, error: legalErr },
    { data: cpData, error: cpErr },
  ] = await Promise.all([
    supabase
      .from('counterparty_prepayments')
      .select('*')
      .eq('organization_id', organizationId)
      .eq('lifecycle_status', 'approved')
      .order('received_date', { ascending: false }),
    supabase
      .from('service_acts')
      .select('*')
      .eq('organization_id', organizationId)
      .eq('lifecycle_status', 'approved')
      .order('act_date', { ascending: false })
      .order('created_at', { ascending: false }),
    supabase
      .from('counterparty_service_presets')
      .select('*')
      .eq('organization_id', organizationId)
      .eq('is_active', true)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true }),
    supabase
      .from('legal_entities')
      .select('id, name, inn, kpp, legal_address, tax_regime, is_active')
      .eq('organization_id', organizationId)
      .order('created_at', { ascending: true }),
    supabase
      .from('counterparties')
      .select('id, name, inn, kpp, legal_address, is_legal_entity')
      .eq('organization_id', organizationId)
      .eq('is_active', true)
      .order('name', { ascending: true }),
  ]);

  if (prepErr) throw new ApiError(500, prepErr.message);
  if (actsErr) throw new ApiError(500, actsErr.message);
  if (presetsErr) throw new ApiError(500, presetsErr.message);
  if (legalErr) throw new ApiError(500, legalErr.message);
  if (cpErr) throw new ApiError(500, cpErr.message);

  const prepayments = (prepaymentsData ?? []) as RawPrepaymentRow[];
  const acts = (actsData ?? []) as RawServiceActRow[];
  const presets = (presetsData ?? []) as RawPresetRow[];
  const legalEntities = ((legalData ?? []) as RawLegalEntityRow[]).filter(
    (le) => le.is_active !== false,
  );
  const counterparties = (cpData ?? []) as RawCounterpartyRow[];
  const cpById = new Map<string, RawCounterpartyRow>(counterparties.map((c) => [c.id, c]));

  const activeCpIds = new Set<string>();
  for (const p of prepayments) activeCpIds.add(p.counterparty_id);
  for (const a of acts) activeCpIds.add(a.counterparty_id);

  // Подгружаем номера рейсов для уже выпущенных актов и очередь незакрытых рейсов этих контрагентов
  const linkedTripOrderIds = acts
    .map((a) => a.trip_order_id)
    .filter((id): id is string => Boolean(id));

  const tripNumbersByOrderId = new Map<string, number>();
  if (linkedTripOrderIds.length > 0) {
    const { data: linkedOrders } = await supabase
      .from('trip_orders')
      .select('id, trip:trips(trip_number)')
      .eq('organization_id', organizationId)
      .in('id', linkedTripOrderIds);

    for (const row of (linkedOrders ?? []) as unknown as Array<{
      id: string;
      trip: { trip_number: number | null } | Array<{ trip_number: number | null }> | null;
    }>) {
      const tripObj = Array.isArray(row.trip) ? row.trip[0] : row.trip;
      if (tripObj?.trip_number) {
        tripNumbersByOrderId.set(row.id, tripObj.trip_number);
      }
    }
  }

  const pendingByCp = new Map<string, PendingClientTripItem[]>();
  const activeCpIdList = [...activeCpIds];

  if (activeCpIdList.length > 0) {
    const [{ data: pendingOrders }, { data: pendingManuals }] = await Promise.all([
      supabase
        .from('trip_orders')
        .select(
          `id, counterparty_id, amount, description, created_at,
           trip:trips!inner(trip_number, started_at, lifecycle_status, driver:users!trips_driver_id_fkey(name), asset:assets(short_name, reg_number))`,
        )
        .eq('organization_id', organizationId)
        .eq('settlement_status', 'pending')
        .eq('lifecycle_status', 'approved')
        .in('counterparty_id', activeCpIdList)
        .order('created_at', { ascending: true }),
      supabase
        .from('manual_receivables')
        .select('id, counterparty_id, amount, date, description')
        .eq('organization_id', organizationId)
        .eq('settled', false)
        .in('counterparty_id', activeCpIdList)
        .order('date', { ascending: true }),
    ]);

    const alreadyActedTripIds = new Set(linkedTripOrderIds);
    const alreadyActedManualIds = new Set(
      acts.map((a) => a.manual_receivable_id).filter((id): id is string => Boolean(id)),
    );

    for (const ord of (pendingOrders ?? []) as unknown as RawPendingTripOrderRow[]) {
      if (!ord.counterparty_id || alreadyActedTripIds.has(ord.id)) continue;
      const list = pendingByCp.get(ord.counterparty_id) ?? [];
      const tripDate = ord.trip?.started_at
        ? ord.trip.started_at.slice(0, 10)
        : ord.created_at.slice(0, 10);
      list.push({
        id: ord.id,
        source_kind: 'trip_order',
        trip_number: ord.trip?.trip_number ?? null,
        date: tripDate,
        amount: toNormalizedMoneyString(ord.amount),
        description:
          ord.description?.trim() ||
          (ord.trip?.trip_number
            ? `Транспортные услуги (Рейс №${ord.trip.trip_number})`
            : 'Транспортные услуги'),
        driver_name: ord.trip?.driver?.name ?? null,
        asset_name: ord.trip?.asset?.short_name || ord.trip?.asset?.reg_number || null,
      });
      pendingByCp.set(ord.counterparty_id, list);
    }

    for (const man of (pendingManuals ?? []) as RawManualReceivableRow[]) {
      if (alreadyActedManualIds.has(man.id)) continue;
      const list = pendingByCp.get(man.counterparty_id) ?? [];
      list.push({
        id: man.id,
        source_kind: 'manual_receivable',
        trip_number: null,
        date: man.date.slice(0, 10),
        amount: toNormalizedMoneyString(man.amount),
        description: man.description?.trim() || 'Транспортные услуги',
        driver_name: null,
        asset_name: null,
      });
      pendingByCp.set(man.counterparty_id, list);
    }
  }

  // Если какие-то контрагенты с предоплатой деактивированы, подгрузим их имена
  const missingCpIds = activeCpIdList.filter((id) => !cpById.has(id));
  if (missingCpIds.length > 0) {
    const { data: extraCps } = await supabase
      .from('counterparties')
      .select('id, name, inn, kpp, legal_address, is_legal_entity')
      .eq('organization_id', organizationId)
      .in('id', missingCpIds);
    for (const c of (extraCps ?? []) as RawCounterpartyRow[]) {
      cpById.set(c.id, c);
    }
  }

  const summaries: CounterpartyPrepaymentSummary[] = activeCpIdList.map((cpId) => {
    const cp = cpById.get(cpId);
    const cpPreps = prepayments.filter((p) => p.counterparty_id === cpId).map(mapPrepaymentRow);
    const cpActs = acts
      .filter((a) => a.counterparty_id === cpId)
      .map((a) => mapActRow(a, tripNumbersByOrderId));
    const cpPresets: ServicePresetRecord[] = presets
      .filter((pr) => pr.counterparty_id === cpId)
      .map((pr) => ({
        id: pr.id,
        counterparty_id: pr.counterparty_id,
        service_title: pr.service_title,
        unit: pr.unit,
        default_price: toNormalizedMoneyString(pr.default_price),
      }));

    const bal = calculatePrepaymentBalance(
      cpPreps.map((p) => p.amount),
      cpActs.map((a) => a.total_amount),
    );

    return {
      counterparty_id: cpId,
      counterparty_name: cp?.name ?? 'Контрагент',
      inn: cp?.inn ?? null,
      kpp: cp?.kpp ?? null,
      legal_address: cp?.legal_address ?? null,
      total_prepaid: bal.total_prepaid,
      total_acts_amount: bal.total_acts_amount,
      remaining_balance: bal.remaining_balance,
      used_percent: bal.used_percent,
      prepayments: cpPreps,
      acts: cpActs,
      presets: cpPresets,
      pending_trips: pendingByCp.get(cpId) ?? [],
    };
  });

  summaries.sort((a, b) => a.counterparty_name.localeCompare(b.counterparty_name, 'ru'));

  const overall = calculatePrepaymentBalance(
    prepayments.map((p) => toNormalizedMoneyString(p.amount)),
    acts.map((a) => toNormalizedMoneyString(a.total_amount)),
  );

  const mappedLegalEntities = legalEntities.map((le) => ({
    id: le.id,
    name: le.name,
    inn: le.inn,
    vat_label: resolveVatLabelFromTaxRegime(le.tax_regime),
  }));

  return {
    summaries,
    totals: {
      total_prepaid: overall.total_prepaid,
      total_acts_amount: overall.total_acts_amount,
      total_remaining: overall.remaining_balance,
      acts_count: acts.length,
    },
    next_act_number: suggestNextActNumber(acts.map((a) => a.act_number)),
    default_legal_entity: mappedLegalEntities[0] ?? null,
    legal_entities: mappedLegalEntities,
    available_counterparties: counterparties.map((c) => ({
      id: c.id,
      name: c.name,
      inn: c.inn,
      is_legal_entity: Boolean(c.is_legal_entity),
    })),
  };
}

export async function createCounterpartyPrepayment(
  supabase: SupabaseClient,
  organizationId: string,
  actorUserId: string,
  input: CreatePrepaymentInput,
): Promise<{ prepayment: PrepaymentTrancheRecord; isDuplicate: boolean }> {
  const amountKopeks = parseMoneyToKopeks(input.amount);
  if (amountKopeks <= 0) {
    throw new ApiError(400, 'Сумма предоплаты должна быть больше нуля');
  }

  const { data: existing } = await supabase
    .from('counterparty_prepayments')
    .select('*')
    .eq('organization_id', organizationId)
    .eq('idempotency_key', input.idempotency_key)
    .maybeSingle();

  if (existing) {
    return { prepayment: mapPrepaymentRow(existing as RawPrepaymentRow), isDuplicate: true };
  }

  const { data: cp } = await supabase
    .from('counterparties')
    .select('id')
    .eq('id', input.counterparty_id)
    .eq('organization_id', organizationId)
    .maybeSingle();

  if (!cp) {
    throw new ApiError(404, 'Контрагент не найден в вашей организации');
  }

  const normalizedAmount = formatKopeksToMoney(amountKopeks);

  const { data: inserted, error } = await supabase
    .from('counterparty_prepayments')
    .insert({
      organization_id: organizationId,
      counterparty_id: input.counterparty_id,
      legal_entity_id: input.legal_entity_id ?? null,
      amount: normalizedAmount,
      received_date: input.received_date,
      document_ref: input.document_ref?.trim() || null,
      bank_transaction_id: input.bank_transaction_id ?? null,
      notes: input.notes?.trim() || null,
      lifecycle_status: 'approved',
      idempotency_key: input.idempotency_key,
      created_by: actorUserId,
    })
    .select('*')
    .single();

  if (error) {
    if (error.code === '23505') {
      const { data: raceDup } = await supabase
        .from('counterparty_prepayments')
        .select('*')
        .eq('organization_id', organizationId)
        .eq('idempotency_key', input.idempotency_key)
        .single();
      if (raceDup) {
        return { prepayment: mapPrepaymentRow(raceDup as RawPrepaymentRow), isDuplicate: true };
      }
    }
    throw new ApiError(500, error.message);
  }

  return { prepayment: mapPrepaymentRow(inserted as RawPrepaymentRow), isDuplicate: false };
}

export async function cancelCounterpartyPrepayment(
  supabase: SupabaseClient,
  organizationId: string,
  prepaymentId: string,
  input: CancelPrepaymentInput,
): Promise<{ id: string; lifecycle_status: 'cancelled' }> {
  const { data: existing } = await supabase
    .from('counterparty_prepayments')
    .select('id, lifecycle_status')
    .eq('id', prepaymentId)
    .eq('organization_id', organizationId)
    .maybeSingle();

  if (!existing) {
    throw new ApiError(404, 'Запись предоплаты не найдена');
  }

  const { error } = await supabase
    .from('counterparty_prepayments')
    .update({
      lifecycle_status: 'cancelled',
      cancelled_reason: input.cancelled_reason.trim(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', prepaymentId)
    .eq('organization_id', organizationId);

  if (error) throw new ApiError(500, error.message);

  return { id: prepaymentId, lifecycle_status: 'cancelled' };
}

/**
 * Выпускает закрывающий Акт выполненных работ в счёт предоплаты:
 * - Сценарий 1 («1 рейс = 1 Акт»): передан `trip_order_id` → создаёт Акт и переводит рейс в `completed` / `paid`
 *   БЕЗ создания дублирующей доходной транзакции на кошелёк банка (деньги уже поступили в составе предоплаты).
 * - Сценарий 2 («Акт без рейса»): `trip_order_id = null` → создаёт Акт по шаблону и уменьшает остаток предоплаты.
 */
export async function createServiceAct(
  supabase: SupabaseClient,
  organizationId: string,
  actorUserId: string,
  input: CreateServiceActInput,
): Promise<{ act: ServiceActRecord; isDuplicate: boolean }> {
  const { data: existingDup } = await supabase
    .from('service_acts')
    .select('*')
    .eq('organization_id', organizationId)
    .eq('idempotency_key', input.idempotency_key)
    .maybeSingle();

  if (existingDup) {
    return { act: mapActRow(existingDup as RawServiceActRow), isDuplicate: true };
  }

  const { data: cp } = await supabase
    .from('counterparties')
    .select('id')
    .eq('id', input.counterparty_id)
    .eq('organization_id', organizationId)
    .maybeSingle();

  if (!cp) {
    throw new ApiError(404, 'Контрагент не найден в вашей организации');
  }

  if (input.trip_order_id) {
    const [{ data: tripOrder }, { data: existingTripAct }] = await Promise.all([
      supabase
        .from('trip_orders')
        .select('id, lifecycle_status')
        .eq('id', input.trip_order_id)
        .eq('organization_id', organizationId)
        .maybeSingle(),
      supabase
        .from('service_acts')
        .select('id, act_number')
        .eq('organization_id', organizationId)
        .eq('trip_order_id', input.trip_order_id)
        .neq('lifecycle_status', 'cancelled')
        .maybeSingle(),
    ]);

    if (!tripOrder) {
      throw new ApiError(404, 'Рейс не найден в вашей организации');
    }
    if (tripOrder.lifecycle_status === 'cancelled') {
      throw new ApiError(400, 'Нельзя выпустить Акт по отменённому рейсу');
    }
    if (existingTripAct) {
      throw new ApiError(
        409,
        `По этому рейсу уже выпущен Акт №${(existingTripAct as { act_number: string }).act_number}`,
      );
    }
  }

  if (input.manual_receivable_id) {
    const { data: manualRow } = await supabase
      .from('manual_receivables')
      .select('id')
      .eq('id', input.manual_receivable_id)
      .eq('organization_id', organizationId)
      .maybeSingle();

    if (!manualRow) {
      throw new ApiError(404, 'Запись дебиторки не найдена в вашей организации');
    }
  }

  const normalizedUnitPrice = formatKopeksToMoney(parseMoneyToKopeks(input.unit_price));
  const totalAmount = computeActTotalMoney(normalizedUnitPrice, input.quantity);
  const cleanActNumber = input.act_number.trim();
  const cleanServiceTitle = input.service_title.trim();

  const { data: inserted, error: insertErr } = await supabase
    .from('service_acts')
    .insert({
      organization_id: organizationId,
      counterparty_id: input.counterparty_id,
      legal_entity_id: input.legal_entity_id ?? null,
      act_number: cleanActNumber,
      act_date: input.act_date,
      service_title: cleanServiceTitle,
      quantity: input.quantity,
      unit: input.unit.trim() || 'Рейс',
      vat_label: input.vat_label.trim() || 'Без НДС',
      unit_price: normalizedUnitPrice,
      total_amount: totalAmount,
      trip_order_id: input.trip_order_id ?? null,
      manual_receivable_id: input.manual_receivable_id ?? null,
      notes: input.notes?.trim() || null,
      lifecycle_status: 'approved',
      idempotency_key: input.idempotency_key,
      created_by: actorUserId,
    })
    .select('*')
    .single();

  if (insertErr) {
    if (insertErr.code === '23505') {
      const { data: raceDup } = await supabase
        .from('service_acts')
        .select('*')
        .eq('organization_id', organizationId)
        .eq('idempotency_key', input.idempotency_key)
        .maybeSingle();
      if (raceDup) {
        return { act: mapActRow(raceDup as RawServiceActRow), isDuplicate: true };
      }
      throw new ApiError(409, 'По данному рейсу уже выпущен активный Акт');
    }
    throw new ApiError(500, insertErr.message);
  }

  const nowIso = new Date().toISOString();

  // Закрываем рейс в Дебиторке зачётом предоплаты БЕЗ повторной транзакции прихода на Р/С
  if (input.trip_order_id) {
    const { error: updTripErr } = await supabase
      .from('trip_orders')
      .update({
        settlement_status: 'completed',
        invoice_status: 'paid',
        invoice_number: `Акт №${cleanActNumber}`,
        invoice_date: input.act_date,
        invoice_paid_at: nowIso,
        updated_at: nowIso,
      })
      .eq('id', input.trip_order_id)
      .eq('organization_id', organizationId);

    if (updTripErr) {
      throw new ApiError(500, `Акт создан, но не удалось закрыть рейс: ${updTripErr.message}`);
    }
  }

  if (input.manual_receivable_id) {
    const { error: updManErr } = await supabase
      .from('manual_receivables')
      .update({
        settled: true,
        settled_at: nowIso,
      })
      .eq('id', input.manual_receivable_id)
      .eq('organization_id', organizationId);

    if (updManErr) {
      throw new ApiError(
        500,
        `Акт создан, но не удалось закрыть запись дебиторки: ${updManErr.message}`,
      );
    }
  }

  if (input.save_as_preset) {
    const { data: existingPreset } = await supabase
      .from('counterparty_service_presets')
      .select('id')
      .eq('organization_id', organizationId)
      .eq('counterparty_id', input.counterparty_id)
      .eq('service_title', cleanServiceTitle)
      .eq('is_active', true)
      .maybeSingle();

    if (!existingPreset) {
      await supabase.from('counterparty_service_presets').insert({
        organization_id: organizationId,
        counterparty_id: input.counterparty_id,
        service_title: cleanServiceTitle,
        unit: input.unit.trim() || 'Рейс',
        default_price: normalizedUnitPrice,
        is_active: true,
      });
    }
  }

  return { act: mapActRow(inserted as RawServiceActRow), isDuplicate: false };
}

export async function patchServiceAct(
  supabase: SupabaseClient,
  organizationId: string,
  actId: string,
  input: PatchServiceActInput,
): Promise<{ act: ServiceActRecord | null; cancelled: boolean }> {
  const { data: currentData } = await supabase
    .from('service_acts')
    .select('*')
    .eq('id', actId)
    .eq('organization_id', organizationId)
    .maybeSingle();

  if (!currentData) {
    throw new ApiError(404, 'Акт не найден');
  }

  const current = currentData as RawServiceActRow;
  const nowIso = new Date().toISOString();

  if (input.action === 'cancel') {
    const reason = input.cancelled_reason?.trim();
    if (!reason) {
      throw new ApiError(400, 'Укажите причину отмены Акта');
    }

    const { error: cancelErr } = await supabase
      .from('service_acts')
      .update({
        lifecycle_status: 'cancelled',
        cancelled_reason: reason,
        updated_at: nowIso,
      })
      .eq('id', actId)
      .eq('organization_id', organizationId);

    if (cancelErr) throw new ApiError(500, cancelErr.message);

    // Возвращаем связанный рейс обратно в Дебиторку (pending)
    if (current.trip_order_id) {
      await supabase
        .from('trip_orders')
        .update({
          settlement_status: 'pending',
          invoice_status: 'unbilled',
          invoice_number: null,
          invoice_date: null,
          invoice_paid_at: null,
          updated_at: nowIso,
        })
        .eq('id', current.trip_order_id)
        .eq('organization_id', organizationId);
    }

    if (current.manual_receivable_id) {
      await supabase
        .from('manual_receivables')
        .update({
          settled: false,
          settled_at: null,
        })
        .eq('id', current.manual_receivable_id)
        .eq('organization_id', organizationId);
    }

    return { act: null, cancelled: true };
  }

  const nextQty = input.quantity ?? (Number(current.quantity) || 1);
  const nextUnitPrice = input.unit_price
    ? formatKopeksToMoney(parseMoneyToKopeks(input.unit_price))
    : toNormalizedMoneyString(current.unit_price);
  const nextTotal = computeActTotalMoney(nextUnitPrice, nextQty);
  const nextActNumber = input.act_number?.trim() || current.act_number;
  const nextActDate = input.act_date || current.act_date;

  const { data: updated, error: updErr } = await supabase
    .from('service_acts')
    .update({
      act_number: nextActNumber,
      act_date: nextActDate,
      service_title: input.service_title?.trim() || current.service_title,
      quantity: nextQty,
      unit: input.unit?.trim() || current.unit,
      vat_label: input.vat_label?.trim() || current.vat_label,
      unit_price: nextUnitPrice,
      total_amount: nextTotal,
      updated_at: nowIso,
    })
    .eq('id', actId)
    .eq('organization_id', organizationId)
    .select('*')
    .single();

  if (updErr) throw new ApiError(500, updErr.message);

  if (current.trip_order_id) {
    await supabase
      .from('trip_orders')
      .update({
        invoice_number: `Акт №${nextActNumber}`,
        invoice_date: nextActDate,
        updated_at: nowIso,
      })
      .eq('id', current.trip_order_id)
      .eq('organization_id', organizationId);
  }

  return { act: mapActRow(updated as RawServiceActRow), cancelled: false };
}

export async function createCounterpartyServicePreset(
  supabase: SupabaseClient,
  organizationId: string,
  input: CreateServicePresetInput,
): Promise<ServicePresetRecord> {
  const { data: cp } = await supabase
    .from('counterparties')
    .select('id')
    .eq('id', input.counterparty_id)
    .eq('organization_id', organizationId)
    .maybeSingle();

  if (!cp) {
    throw new ApiError(404, 'Контрагент не найден в вашей организации');
  }

  const priceStr = formatKopeksToMoney(parseMoneyToKopeks(input.default_price));

  const { data: inserted, error } = await supabase
    .from('counterparty_service_presets')
    .insert({
      organization_id: organizationId,
      counterparty_id: input.counterparty_id,
      service_title: input.service_title.trim(),
      unit: input.unit.trim() || 'Рейс',
      default_price: priceStr,
      is_active: true,
    })
    .select('*')
    .single();

  if (error) throw new ApiError(500, error.message);

  const row = inserted as RawPresetRow;
  return {
    id: row.id,
    counterparty_id: row.counterparty_id,
    service_title: row.service_title,
    unit: row.unit,
    default_price: toNormalizedMoneyString(row.default_price),
  };
}

export async function deactivateCounterpartyServicePreset(
  supabase: SupabaseClient,
  organizationId: string,
  presetId: string,
): Promise<void> {
  const { error } = await supabase
    .from('counterparty_service_presets')
    .update({
      is_active: false,
      updated_at: new Date().toISOString(),
    })
    .eq('id', presetId)
    .eq('organization_id', organizationId);

  if (error) throw new ApiError(500, error.message);
}

export async function getServiceActPrintPayload(
  supabase: SupabaseClient,
  organizationId: string,
  actId: string,
): Promise<ServiceActPrintInput> {
  const { data: actData } = await supabase
    .from('service_acts')
    .select('*')
    .eq('id', actId)
    .eq('organization_id', organizationId)
    .maybeSingle();

  if (!actData) {
    throw new ApiError(404, 'Акт не найден');
  }

  const act = actData as RawServiceActRow;

  const [{ data: orgData }, { data: cpData }, { data: legalList }, { data: ownerData }] =
    await Promise.all([
      supabase
        .from('organizations')
        .select('name, inn, settings')
        .eq('id', organizationId)
        .maybeSingle(),
      supabase
        .from('counterparties')
        .select('id, name, inn, kpp, legal_address')
        .eq('id', act.counterparty_id)
        .eq('organization_id', organizationId)
        .maybeSingle(),
      supabase
        .from('legal_entities')
        .select('id, name, inn, kpp, legal_address, is_active')
        .eq('organization_id', organizationId)
        .order('created_at', { ascending: true }),
      supabase
        .from('users')
        .select('phone, default_organization_id')
        .eq('default_organization_id', organizationId)
        .contains('roles', ['owner'])
        .limit(1)
        .maybeSingle(),
    ]);

  const legalEntities = (legalList ?? []) as RawLegalEntityRow[];
  const chosenLegal =
    (act.legal_entity_id ? legalEntities.find((le) => le.id === act.legal_entity_id) : undefined) ??
    legalEntities.find((le) => le.is_active !== false) ??
    legalEntities[0];

  const orgRecord = orgData as { name?: string; inn?: string | null; settings?: unknown } | null;
  const cp = cpData as RawCounterpartyRow | null;
  const ownerPhone = (ownerData as { phone?: string | null } | null)?.phone ?? null;

  return {
    actNumber: act.act_number,
    actDate: act.act_date,
    executor: {
      name: chosenLegal?.name || orgRecord?.name || 'Организация',
      inn: chosenLegal?.inn ?? orgRecord?.inn ?? null,
      kpp: chosenLegal?.kpp ?? null,
      legalAddress: chosenLegal?.legal_address ?? null,
      phone: ownerPhone,
      logoUrl: null,
      brandTitle: 'ГРУЗОПЕРЕВОЗКИ',
    },
    customer: {
      name: cp?.name || 'Заказчик',
      inn: cp?.inn ?? null,
      kpp: cp?.kpp ?? null,
      legalAddress: cp?.legal_address ?? null,
    },
    serviceTitle: act.service_title,
    quantity: Number(act.quantity) || 1,
    unit: act.unit,
    vatLabel: act.vat_label,
    unitPrice: toNormalizedMoneyString(act.unit_price),
    totalAmount: toNormalizedMoneyString(act.total_amount),
  };
}

export interface CombinedServiceActPrintOptions {
  actNumber?: string;
  actDate?: string; // YYYY-MM-DD
}

/**
 * Формирует payload для сводной печати нескольких Актов одного контрагента в один A4-документ.
 * Исходные записи в БД и баланс предоплаты не изменяются.
 */
export async function getCombinedServiceActPrintPayload(
  supabase: SupabaseClient,
  organizationId: string,
  actIds: readonly string[],
  options?: CombinedServiceActPrintOptions,
): Promise<ServiceActPrintInput> {
  const uniqueIds = Array.from(new Set(actIds.map((id) => id.trim()).filter(Boolean)));
  if (uniqueIds.length === 0) {
    throw new ApiError(400, 'Выберите хотя бы один Акт для объединения');
  }

  const { data: actsData, error: actsErr } = await supabase
    .from('service_acts')
    .select('*')
    .eq('organization_id', organizationId)
    .neq('lifecycle_status', 'cancelled')
    .in('id', uniqueIds);

  if (actsErr) {
    throw new ApiError(500, actsErr.message);
  }

  const acts = (actsData ?? []) as RawServiceActRow[];
  if (acts.length === 0) {
    throw new ApiError(404, 'Акты не найдены');
  }

  const counterpartyIds = new Set(acts.map((a) => a.counterparty_id));
  if (counterpartyIds.size > 1) {
    throw new ApiError(400, 'Можно объединять только Акты одного контрагента');
  }

  // Хронологический порядок строк (от старых к новым)
  acts.sort((a, b) => {
    const dateCmp = a.act_date.localeCompare(b.act_date);
    if (dateCmp !== 0) return dateCmp;
    const createdCmp = a.created_at.localeCompare(b.created_at);
    if (createdCmp !== 0) return createdCmp;
    return a.act_number.localeCompare(b.act_number, 'ru', { numeric: true });
  });

  const firstAct = acts[0]!;
  const lastAct = acts[acts.length - 1]!;
  const preferredLegalEntityId = acts.find((a) => a.legal_entity_id)?.legal_entity_id ?? null;

  const [{ data: orgData }, { data: cpData }, { data: legalList }, { data: ownerData }] =
    await Promise.all([
      supabase
        .from('organizations')
        .select('name, inn, settings')
        .eq('id', organizationId)
        .maybeSingle(),
      supabase
        .from('counterparties')
        .select('id, name, inn, kpp, legal_address')
        .eq('id', firstAct.counterparty_id)
        .eq('organization_id', organizationId)
        .maybeSingle(),
      supabase
        .from('legal_entities')
        .select('id, name, inn, kpp, legal_address, is_active')
        .eq('organization_id', organizationId)
        .order('created_at', { ascending: true }),
      supabase
        .from('users')
        .select('phone, default_organization_id')
        .eq('default_organization_id', organizationId)
        .contains('roles', ['owner'])
        .limit(1)
        .maybeSingle(),
    ]);

  const legalEntities = (legalList ?? []) as RawLegalEntityRow[];
  const chosenLegal =
    (preferredLegalEntityId
      ? legalEntities.find((le) => le.id === preferredLegalEntityId)
      : undefined) ??
    legalEntities.find((le) => le.is_active !== false) ??
    legalEntities[0];

  const orgRecord = orgData as { name?: string; inn?: string | null; settings?: unknown } | null;
  const cp = cpData as RawCounterpartyRow | null;
  const ownerPhone = (ownerData as { phone?: string | null } | null)?.phone ?? null;

  const items: ServiceActLineItem[] = acts.map((act) => ({
    serviceTitle: act.service_title,
    quantity: Number(act.quantity) || 1,
    unit: act.unit,
    vatLabel: act.vat_label,
    unitPrice: toNormalizedMoneyString(act.unit_price),
    totalAmount: toNormalizedMoneyString(act.total_amount),
  }));

  const totalKopeks = items.reduce((acc, item) => acc + parseMoneyToKopeks(item.totalAmount), 0);
  const totalAmount = formatKopeksToMoney(totalKopeks);

  const combinedActNumber = options?.actNumber?.trim() || acts.map((a) => a.act_number).join(', ');
  const combinedActDate = options?.actDate?.trim() || lastAct.act_date;

  return {
    actNumber: combinedActNumber,
    actDate: combinedActDate,
    executor: {
      name: chosenLegal?.name || orgRecord?.name || 'Организация',
      inn: chosenLegal?.inn ?? orgRecord?.inn ?? null,
      kpp: chosenLegal?.kpp ?? null,
      legalAddress: chosenLegal?.legal_address ?? null,
      phone: ownerPhone,
      logoUrl: null,
      brandTitle: 'ГРУЗОПЕРЕВОЗКИ',
    },
    customer: {
      name: cp?.name || 'Заказчик',
      inn: cp?.inn ?? null,
      kpp: cp?.kpp ?? null,
      legalAddress: cp?.legal_address ?? null,
    },
    serviceTitle: firstAct.service_title,
    quantity: Number(firstAct.quantity) || 1,
    unit: firstAct.unit,
    vatLabel: firstAct.vat_label,
    unitPrice: toNormalizedMoneyString(firstAct.unit_price),
    totalAmount,
    items,
  };
}
