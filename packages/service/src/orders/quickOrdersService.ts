import type { SupabaseClient } from '@supabase/supabase-js';
import {
  ApiError,
  cleanCounterpartySearchName,
  escapePostgrestValue,
  generateDeterministicUuid,
} from '@saldacargo/shared';
import { shortenLegalName } from './quickOrderBootstrap';
import {
  normalizeMoneyString,
  type CreateQuickOrderInput,
  type QuickOrderPaymentMethod,
  type QuickOrdersListQuery,
  type ToggleClientQuickPinInput,
  type UpdateQuickOrderActionInput,
} from './quickOrderSchemas';

/**
 * Вычисляет UTC ISO-время для 12:00 локального времени организации в указанную дату погрузки.
 * Поддерживает как формат YYYY-MM-DD, так и полный ISO-формат (берётся дата в часовом поясе организации).
 */
export function resolvePlannedLoadingNoonIso(
  rawInput: string | null | undefined,
  timezone = 'Asia/Yekaterinburg',
  fallbackNowIso = new Date().toISOString(),
): string {
  const tz = timezone.trim() || 'Asia/Yekaterinburg';
  let datePart = '';
  const trimmed = (rawInput ?? '').trim();

  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    datePart = trimmed;
  } else {
    const baseDate = trimmed ? new Date(trimmed) : new Date(fallbackNowIso);
    const validDate = Number.isNaN(baseDate.getTime()) ? new Date(fallbackNowIso) : baseDate;
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(validDate);
    const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
    const m = parts.find((p) => p.type === 'month')?.value ?? '01';
    const d = parts.find((p) => p.type === 'day')?.value ?? '01';
    datePart = `${y}-${m}-${d}`;
  }

  // Находим смещение часового пояса в этот день (через Intl.DateTimeFormat), чтобы 12:00 было точным для любого тенанта
  const noonUtcGuess = new Date(`${datePart}T12:00:00.000Z`);
  const localParts = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(noonUtcGuess);

  const ly = Number(localParts.find((p) => p.type === 'year')?.value ?? 0);
  const lm = Number(localParts.find((p) => p.type === 'month')?.value ?? 1);
  const ld = Number(localParts.find((p) => p.type === 'day')?.value ?? 1);
  const lh = Number(localParts.find((p) => p.type === 'hour')?.value ?? 12);
  const lmin = Number(localParts.find((p) => p.type === 'minute')?.value ?? 0);
  const lsec = Number(localParts.find((p) => p.type === 'second')?.value ?? 0);

  const localAsUtcMs = Date.UTC(ly, lm - 1, ld, lh, lmin, lsec);
  const offsetMs = localAsUtcMs - noonUtcGuess.getTime();
  return new Date(noonUtcGuess.getTime() - offsetMs).toISOString();
}

export interface QuickOrderRecord {
  id: string;
  order_number: number;
  base_doc_number: string;
  status: string;
  client_id: string | null;
  client_name: string;
  client_short: string;
  loading_city: string;
  loading_address: string;
  unloading_city: string;
  unloading_address: string;
  cargo_name: string;
  weight_gross_kg: number | null;
  price_without_vat: string;
  payment_method: QuickOrderPaymentMethod;
  planned_loading_at: string | null;
  auto_start_on_planned_at: boolean;
  assigned_driver_id: string | null;
  driver_name: string | null;
  assigned_vehicle_id: string | null;
  vehicle_label: string | null;
  active_trip_id: string | null;
  active_trip_number: number | null;
  notes: string | null;
  created_at: string;
}

export interface ScheduledAutoStartReport {
  organizationId: string;
  checked: number;
  started: number;
  deferredBusy: number;
  startedOrderIds: string[];
}

function asRecord(val: unknown): Record<string, unknown> {
  return val && typeof val === 'object' && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : {};
}

function firstJoined<T>(val: T | T[] | null | undefined): T | null {
  if (!val) return null;
  return Array.isArray(val) ? (val[0] ?? null) : val;
}

const QUICK_ORDER_SELECT = `
  id, order_number, base_doc_number, status, client_id, cargo_name, weight_gross_kg,
  price_without_vat, loading_address_json, unloading_address_json, planned_loading_at,
  auto_start_on_planned_at, assigned_driver_id, assigned_vehicle_id, active_trip_id,
  loading_org_name, raw_parser_payload, created_at,
  client:counterparties!orders_client_id_fkey(id, name),
  vehicle:assets!orders_assigned_vehicle_id_fkey(id, short_name, reg_number),
  driver:users!orders_assigned_driver_id_fkey(id, name),
  trip:trips!orders_active_trip_id_fkey(id, trip_number)
`;

function mapQuickOrderRow(raw: Record<string, unknown>): QuickOrderRecord {
  const client = firstJoined(raw.client as { id: string; name: string } | null);
  const vehicle = firstJoined(
    raw.vehicle as { id: string; short_name: string; reg_number: string } | null,
  );
  const driver = firstJoined(raw.driver as { id: string; name: string } | null);
  const trip = firstJoined(raw.trip as { id: string; trip_number: number } | null);
  const loadObj = asRecord(raw.loading_address_json);
  const unloadObj = asRecord(raw.unloading_address_json);
  const payload = asRecord(raw.raw_parser_payload);
  const fullClientName =
    client?.name || (typeof raw.loading_org_name === 'string' ? raw.loading_org_name : '') || '—';
  const rawPay = payload.payment_method;
  const paymentMethod: QuickOrderPaymentMethod =
    rawPay === 'cash' || rawPay === 'qr' || rawPay === 'debt_cash' ? rawPay : 'bank_invoice';

  return {
    id: String(raw.id),
    order_number: Number(raw.order_number ?? 0),
    base_doc_number: String(raw.base_doc_number || raw.order_number || ''),
    status: String(raw.status || 'waiting_vehicle'),
    client_id: raw.client_id ? String(raw.client_id) : null,
    client_name: fullClientName,
    client_short: fullClientName === '—' ? '—' : shortenLegalName(fullClientName),
    loading_city: String(loadObj.city || ''),
    loading_address: String(loadObj.raw || loadObj.city || ''),
    unloading_city: String(unloadObj.city || ''),
    unloading_address: String(unloadObj.raw || unloadObj.city || ''),
    cargo_name: String(raw.cargo_name || ''),
    weight_gross_kg:
      raw.weight_gross_kg !== null && Number(raw.weight_gross_kg) > 0
        ? Number(raw.weight_gross_kg)
        : null,
    price_without_vat: normalizeMoneyString(raw.price_without_vat as string | number | null),
    payment_method: paymentMethod,
    planned_loading_at: raw.planned_loading_at ? String(raw.planned_loading_at) : null,
    auto_start_on_planned_at: Boolean(raw.auto_start_on_planned_at),
    assigned_driver_id: raw.assigned_driver_id ? String(raw.assigned_driver_id) : null,
    driver_name: driver?.name ?? null,
    assigned_vehicle_id: raw.assigned_vehicle_id ? String(raw.assigned_vehicle_id) : null,
    vehicle_label: vehicle
      ? [vehicle.short_name, vehicle.reg_number].filter(Boolean).join(' · ')
      : null,
    active_trip_id: raw.active_trip_id ? String(raw.active_trip_id) : null,
    active_trip_number: trip?.trip_number ?? null,
    notes: typeof payload.quick_note === 'string' ? payload.quick_note : null,
    created_at: String(raw.created_at || new Date().toISOString()),
  };
}

async function resolveOrCreateClient(
  supabase: SupabaseClient,
  organizationId: string,
  clientId: string | null | undefined,
  clientNameNew: string | null | undefined,
): Promise<string> {
  if (clientId) {
    const { data: existing } = await supabase
      .from('counterparties')
      .select('id')
      .eq('organization_id', organizationId)
      .eq('id', clientId)
      .maybeSingle();
    if (!existing?.id) {
      throw new ApiError(404, 'Выбранный заказчик не найден в вашей организации');
    }
    return String(existing.id);
  }

  const cleanName = (clientNameNew ?? '').trim();
  if (cleanName.length < 2) {
    throw new ApiError(400, 'Укажите название заказчика');
  }

  const simplified = cleanCounterpartySearchName(cleanName);
  const safeClean = escapePostgrestValue(cleanName);
  const safeSimplified = escapePostgrestValue(simplified || cleanName);

  const { data: matches } = await supabase
    .from('counterparties')
    .select('id, name')
    .eq('organization_id', organizationId)
    .eq('is_active', true)
    .or(`name.ilike.%${safeClean}%,name.ilike.%${safeSimplified}%`)
    .limit(5);

  const exact = ((matches ?? []) as Array<{ id: string; name: string }>).find(
    (cp) =>
      cleanCounterpartySearchName(cp.name) === simplified ||
      cp.name.toLowerCase() === cleanName.toLowerCase(),
  );
  if (exact) return exact.id;

  const isLegal = /\b(ооо|пао|зао|ао|ип)\b/i.test(cleanName);
  const { data: created, error } = await supabase
    .from('counterparties')
    .insert({
      organization_id: organizationId,
      name: cleanName,
      type: 'client',
      is_active: true,
      is_regular: true,
      is_legal_entity: isLegal,
    })
    .select('id')
    .single();

  if (error || !created?.id) {
    throw new ApiError(500, `Ошибка создания клиента: ${error?.message ?? 'unknown'}`);
  }
  return String(created.id);
}

async function resolveAssignmentEntities(
  supabase: SupabaseClient,
  organizationId: string,
  driverIdInput: string | null | undefined,
  vehicleIdInput: string | null | undefined,
): Promise<{ driverId: string | null; vehicleId: string | null }> {
  let driverId = driverIdInput ?? null;
  let vehicleId = vehicleIdInput ?? null;

  if (driverId) {
    const { data: driver } = await supabase
      .from('users')
      .select('id, current_asset_id')
      .eq('organization_id', organizationId)
      .eq('id', driverId)
      .eq('is_active', true)
      .maybeSingle();
    if (!driver?.id) {
      throw new ApiError(404, 'Водитель не найден в вашей организации');
    }
    if (!vehicleId && driver.current_asset_id) {
      vehicleId = String(driver.current_asset_id);
    }
  }

  if (vehicleId) {
    const { data: asset } = await supabase
      .from('assets')
      .select('id, assigned_driver_id')
      .eq('organization_id', organizationId)
      .eq('id', vehicleId)
      .maybeSingle();
    if (!asset?.id) {
      throw new ApiError(404, 'Автомобиль не найден в вашей организации');
    }
    if (!driverId && asset.assigned_driver_id) {
      driverId = String(asset.assigned_driver_id);
    }
  }

  return { driverId, vehicleId };
}

async function computeNextOrderDocNumber(
  supabase: SupabaseClient,
  organizationId: string,
): Promise<string> {
  const [{ data: maxTrip }, { data: recentOrders }] = await Promise.all([
    supabase
      .from('trips')
      .select('trip_number')
      .eq('organization_id', organizationId)
      .order('trip_number', { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from('orders')
      .select('base_doc_number')
      .eq('organization_id', organizationId)
      .order('created_at', { ascending: false })
      .limit(40),
  ]);

  let maxOrderNum = 0;
  for (const row of (recentOrders ?? []) as Array<{ base_doc_number: string | null }>) {
    const cleaned = String(row.base_doc_number ?? '')
      .replace(/^№\s*/, '')
      .replace(/^Заявка\s*№?\s*/i, '');
    const num = Number.parseInt((cleaned.split('/')[0] ?? '').trim(), 10);
    if (!Number.isNaN(num) && num > maxOrderNum && num < 100_000) {
      maxOrderNum = num;
    }
  }
  const tripMax = Number((maxTrip as { trip_number?: number } | null)?.trip_number ?? 0);
  return String(Math.max(tripMax, maxOrderNum) + 1);
}

async function fetchQuickOrderById(
  supabase: SupabaseClient,
  organizationId: string,
  orderId: string,
): Promise<QuickOrderRecord> {
  const { data, error } = await supabase
    .from('orders')
    .select(QUICK_ORDER_SELECT)
    .eq('organization_id', organizationId)
    .eq('id', orderId)
    .single();
  if (error || !data) {
    throw new ApiError(404, 'Заявка не найдена');
  }
  return mapQuickOrderRow(data as unknown as Record<string, unknown>);
}

export async function tryStartAssignedOrderTrip(
  supabase: SupabaseClient,
  organizationId: string,
  orderId: string,
  nowIso = new Date().toISOString(),
  opts?: { strictBusyError?: boolean },
): Promise<{ started: boolean; deferredBusy: boolean }> {
  const { data: order } = await supabase
    .from('orders')
    .select(
      'id, status, active_trip_id, assigned_driver_id, assigned_vehicle_id, client_id, cargo_name, price_without_vat, base_doc_number, raw_parser_payload',
    )
    .eq('organization_id', organizationId)
    .eq('id', orderId)
    .maybeSingle();

  if (!order || order.status !== 'assigned' || order.active_trip_id) {
    return { started: false, deferredBusy: false };
  }

  const driverId = order.assigned_driver_id ? String(order.assigned_driver_id) : null;
  const vehicleId = order.assigned_vehicle_id ? String(order.assigned_vehicle_id) : null;
  if (!driverId || !vehicleId) {
    if (opts?.strictBusyError) {
      throw new ApiError(400, 'Перед запуском рейса назначьте водителя и автомобиль');
    }
    return { started: false, deferredBusy: false };
  }

  const [{ data: busyDriverTrip }, { data: busyVehicleTrip }, { data: busyVehicleOrder }] =
    await Promise.all([
      supabase
        .from('trips')
        .select('id, trip_number')
        .eq('organization_id', organizationId)
        .eq('driver_id', driverId)
        .eq('status', 'in_progress')
        .neq('lifecycle_status', 'cancelled')
        .limit(1)
        .maybeSingle(),
      supabase
        .from('trips')
        .select('id, trip_number')
        .eq('organization_id', organizationId)
        .eq('asset_id', vehicleId)
        .eq('status', 'in_progress')
        .neq('lifecycle_status', 'cancelled')
        .limit(1)
        .maybeSingle(),
      supabase
        .from('orders')
        .select('id')
        .eq('organization_id', organizationId)
        .eq('assigned_vehicle_id', vehicleId)
        .eq('status', 'in_progress')
        .limit(1)
        .maybeSingle(),
    ]);

  if (busyDriverTrip || busyVehicleTrip || busyVehicleOrder) {
    if (opts?.strictBusyError) {
      const num =
        (busyDriverTrip as { trip_number?: number } | null)?.trip_number ??
        (busyVehicleTrip as { trip_number?: number } | null)?.trip_number;
      throw new ApiError(
        409,
        num
          ? `Водитель или автомобиль уже заняты в активном рейсе №${num}`
          : 'На автомобиле уже выполняется активная заявка',
      );
    }
    return { started: false, deferredBusy: true };
  }

  const [{ data: asset }, { data: lastTrip }] = await Promise.all([
    supabase
      .from('assets')
      .select('odometer_current')
      .eq('organization_id', organizationId)
      .eq('id', vehicleId)
      .maybeSingle(),
    supabase
      .from('trips')
      .select('odometer_end')
      .eq('organization_id', organizationId)
      .eq('asset_id', vehicleId)
      .neq('lifecycle_status', 'cancelled')
      .not('odometer_end', 'is', null)
      .order('trip_number', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  const safeStartOdo = Math.max(
    Number((asset as { odometer_current?: number } | null)?.odometer_current ?? 0),
    Number((lastTrip as { odometer_end?: number } | null)?.odometer_end ?? 0),
  );

  const { data: newTrip, error: tripErr } = await supabase
    .from('trips')
    .insert({
      organization_id: organizationId,
      driver_id: driverId,
      asset_id: vehicleId,
      trip_type: 'intercity',
      status: 'in_progress',
      lifecycle_status: 'draft',
      odometer_start: safeStartOdo,
      started_at: nowIso,
      driver_note: `Старт по заявке № ${order.base_doc_number || ''}`.trim(),
    })
    .select('id, trip_number')
    .single();

  if (tripErr || !newTrip?.id) {
    throw new ApiError(500, `Ошибка открытия рейса: ${tripErr?.message ?? 'unknown'}`);
  }

  const payload = asRecord(order.raw_parser_payload);
  const rawPay = payload.payment_method;
  const paymentMethod: QuickOrderPaymentMethod =
    rawPay === 'cash' || rawPay === 'qr' || rawPay === 'debt_cash' ? rawPay : 'bank_invoice';

  const tripOrderIdemKey = generateDeterministicUuid(`quick_order:trip_order:${newTrip.id}`);
  const { data: createdTo } = await supabase
    .from('trip_orders')
    .upsert(
      {
        organization_id: organizationId,
        trip_id: String(newTrip.id),
        counterparty_id: order.client_id ? String(order.client_id) : null,
        description: order.cargo_name ? String(order.cargo_name) : null,
        amount: normalizeMoneyString(order.price_without_vat as string | number | null),
        driver_pay: '0.00',
        payment_method: paymentMethod,
        settlement_status: 'pending',
        lifecycle_status: 'draft',
        idempotency_key: tripOrderIdemKey,
      },
      { onConflict: 'idempotency_key', ignoreDuplicates: true },
    )
    .select('id')
    .maybeSingle();

  const { error: updErr } = await supabase
    .from('orders')
    .update({
      status: 'in_progress',
      active_trip_id: String(newTrip.id),
      actual_loading_arrival_at: nowIso,
      raw_parser_payload: {
        ...payload,
        scheduled_autostart: true,
        ...(createdTo?.id ? { trip_order_id: String(createdTo.id) } : {}),
      },
      updated_at: nowIso,
    })
    .eq('organization_id', organizationId)
    .eq('id', orderId)
    .eq('status', 'assigned');

  if (updErr) {
    // Откат созданного черновика рейса при гонке уникального индекса idx_orders_one_in_progress_per_vehicle
    await supabase
      .from('trips')
      .update({ status: 'cancelled', lifecycle_status: 'cancelled', updated_at: nowIso })
      .eq('organization_id', organizationId)
      .eq('id', String(newTrip.id));
    return { started: false, deferredBusy: true };
  }

  return { started: true, deferredBusy: false };
}

export async function listQuickOrders(
  supabase: SupabaseClient,
  organizationId: string,
  query: QuickOrdersListQuery,
): Promise<QuickOrderRecord[]> {
  const statuses =
    query.stage && query.stage !== 'all'
      ? [query.stage]
      : ['waiting_vehicle', 'assigned', 'in_progress'];

  const { data, error } = await supabase
    .from('orders')
    .select(QUICK_ORDER_SELECT)
    .eq('organization_id', organizationId)
    .in('status', statuses)
    .order('created_at', { ascending: false })
    .limit(100);

  if (error) {
    throw new ApiError(500, `Ошибка загрузки списка заявок: ${error.message}`);
  }

  const mapped = ((data ?? []) as unknown as Array<Record<string, unknown>>).map(mapQuickOrderRow);
  const needle = (query.search ?? '').trim().toLowerCase();
  if (!needle) return mapped;

  return mapped.filter((o) =>
    [
      o.base_doc_number,
      String(o.order_number),
      o.client_name,
      o.driver_name ?? '',
      o.vehicle_label ?? '',
      o.loading_city,
      o.unloading_city,
      o.cargo_name,
    ].some((field) => field.toLowerCase().includes(needle)),
  );
}

export async function createQuickOrder(
  supabase: SupabaseClient,
  organizationId: string,
  input: CreateQuickOrderInput,
  nowIso = new Date().toISOString(),
  timezone = 'Asia/Yekaterinburg',
): Promise<{ order: QuickOrderRecord; alreadyExisted: boolean }> {
  const { data: existingIdemp } = await supabase
    .from('orders')
    .select(QUICK_ORDER_SELECT)
    .eq('organization_id', organizationId)
    .eq('idempotency_key', input.idempotency_key)
    .maybeSingle();

  if (existingIdemp) {
    return {
      order: mapQuickOrderRow(existingIdemp as unknown as Record<string, unknown>),
      alreadyExisted: true,
    };
  }

  const clientId = await resolveOrCreateClient(
    supabase,
    organizationId,
    input.client_id,
    input.client_name_new,
  );

  const { driverId, vehicleId } = await resolveAssignmentEntities(
    supabase,
    organizationId,
    input.assigned_driver_id,
    input.assigned_vehicle_id,
  );

  const docNumber =
    input.base_doc_number && input.base_doc_number.trim().length > 0
      ? input.base_doc_number.trim()
      : await computeNextOrderDocNumber(supabase, organizationId);

  const isFullyAssigned = Boolean(driverId && vehicleId);
  // По умолчанию обе функции работают вместе: либо выезд по Wialon GPS, либо автостарт в 12:00 дня погрузки
  const autoStart = isFullyAssigned;
  const plannedIso = resolvePlannedLoadingNoonIso(input.planned_loading_at, timezone, nowIso);
  const yearSuffix = String(new Date(nowIso).getFullYear()).slice(-2);

  const { data: inserted, error } = await supabase
    .from('orders')
    .insert({
      organization_id: organizationId,
      idempotency_key: input.idempotency_key,
      source_type: 'direct_ad',
      status: isFullyAssigned ? 'assigned' : 'waiting_vehicle',
      auto_start_on_planned_at: autoStart,
      base_doc_name: 'Заявка на перевозку',
      base_doc_number: docNumber,
      base_doc_date: nowIso.slice(0, 10),
      internal_order_number: docNumber,
      client_id: clientId,
      shipper_id: clientId,
      consignee_id: clientId,
      forwarder_id: input.forwarder_id ?? null,
      preset_id: input.preset_id ?? null,
      loading_org_name: input.loading_org_name ?? null,
      cargo_name: input.cargo_name.trim() || 'Груз по заявке',
      weight_gross_kg: input.weight_gross_kg ?? 0,
      loading_address_json: {
        city: input.loading_city,
        raw: input.loading_address || input.loading_city,
      },
      unloading_address_json: {
        city: input.unloading_city,
        raw: input.unloading_address || input.unloading_city,
      },
      planned_loading_at: plannedIso,
      price_without_vat: Number(normalizeMoneyString(input.price_without_vat)),
      assigned_driver_id: driverId,
      assigned_vehicle_id: vehicleId,
      waybill_number: vehicleId ? `ПЛ-${yearSuffix}/${docNumber}` : null,
      raw_parser_payload: {
        created_via: 'miniapp_quick_order',
        payment_method: input.payment_method,
        ...(input.notes ? { quick_note: input.notes } : {}),
      },
    })
    .select('id')
    .single();

  if (error) {
    if (error.code === '23505') {
      const { data: raced } = await supabase
        .from('orders')
        .select(QUICK_ORDER_SELECT)
        .eq('organization_id', organizationId)
        .eq('idempotency_key', input.idempotency_key)
        .maybeSingle();
      if (raced) {
        return {
          order: mapQuickOrderRow(raced as unknown as Record<string, unknown>),
          alreadyExisted: true,
        };
      }
    }
    throw new ApiError(500, `Ошибка создания заявки: ${error.message}`);
  }

  const createdId = String(inserted.id);
  if (autoStart && plannedIso && new Date(plannedIso).getTime() <= new Date(nowIso).getTime()) {
    await tryStartAssignedOrderTrip(supabase, organizationId, createdId, nowIso);
  }

  return {
    order: await fetchQuickOrderById(supabase, organizationId, createdId),
    alreadyExisted: false,
  };
}

export async function updateQuickOrder(
  supabase: SupabaseClient,
  organizationId: string,
  orderId: string,
  input: UpdateQuickOrderActionInput,
  nowIso = new Date().toISOString(),
  timezone = 'Asia/Yekaterinburg',
): Promise<QuickOrderRecord> {
  const { data: current } = await supabase
    .from('orders')
    .select(
      'id, status, active_trip_id, base_doc_number, waybill_number, planned_loading_at, raw_parser_payload',
    )
    .eq('organization_id', organizationId)
    .eq('id', orderId)
    .maybeSingle();

  if (!current?.id) {
    throw new ApiError(404, 'Заявка не найдена');
  }

  if (input.action === 'cancel') {
    await supabase
      .from('orders')
      .update({
        status: 'cancelled',
        cancelled_reason: input.cancelled_reason,
        auto_start_on_planned_at: false,
        updated_at: nowIso,
      })
      .eq('organization_id', organizationId)
      .eq('id', orderId);

    if (current.active_trip_id) {
      await supabase
        .from('trips')
        .update({ status: 'cancelled', lifecycle_status: 'cancelled', updated_at: nowIso })
        .eq('organization_id', organizationId)
        .eq('id', String(current.active_trip_id))
        .neq('lifecycle_status', 'approved');
      await supabase
        .from('trip_orders')
        .update({ lifecycle_status: 'cancelled', updated_at: nowIso })
        .eq('organization_id', organizationId)
        .eq('trip_id', String(current.active_trip_id))
        .neq('lifecycle_status', 'approved');
    }

    return fetchQuickOrderById(supabase, organizationId, orderId);
  }

  if (input.action === 'start_now') {
    await tryStartAssignedOrderTrip(supabase, organizationId, orderId, nowIso, {
      strictBusyError: true,
    });
    return fetchQuickOrderById(supabase, organizationId, orderId);
  }

  // action === 'assign'
  const { driverId, vehicleId } = await resolveAssignmentEntities(
    supabase,
    organizationId,
    input.assigned_driver_id,
    input.assigned_vehicle_id,
  );
  const isFullyAssigned = Boolean(driverId && vehicleId);
  const autoStart = isFullyAssigned;
  const resolvedPlannedIso =
    input.planned_loading_at !== undefined
      ? resolvePlannedLoadingNoonIso(input.planned_loading_at, timezone, nowIso)
      : current.planned_loading_at
        ? String(current.planned_loading_at)
        : resolvePlannedLoadingNoonIso(null, timezone, nowIso);

  let nextStatus = String(current.status);
  if (!current.active_trip_id && ['waiting_vehicle', 'assigned'].includes(nextStatus)) {
    nextStatus = isFullyAssigned ? 'assigned' : 'waiting_vehicle';
  }

  const yearSuffix = String(new Date(nowIso).getFullYear()).slice(-2);
  const patch: Record<string, unknown> = {
    assigned_driver_id: driverId,
    assigned_vehicle_id: vehicleId,
    status: nextStatus,
    auto_start_on_planned_at: autoStart,
    planned_loading_at: resolvedPlannedIso,
    updated_at: nowIso,
    ...(vehicleId && !current.waybill_number
      ? { waybill_number: `ПЛ-${yearSuffix}/${current.base_doc_number || orderId.slice(0, 4)}` }
      : {}),
    ...(input.price_without_vat !== undefined
      ? { price_without_vat: Number(normalizeMoneyString(input.price_without_vat)) }
      : {}),
  };

  await supabase
    .from('orders')
    .update(patch)
    .eq('organization_id', organizationId)
    .eq('id', orderId);

  if (current.active_trip_id && driverId && vehicleId) {
    await supabase
      .from('trips')
      .update({ driver_id: driverId, asset_id: vehicleId, updated_at: nowIso })
      .eq('organization_id', organizationId)
      .eq('id', String(current.active_trip_id));
  }

  if (
    nextStatus === 'assigned' &&
    autoStart &&
    new Date(resolvedPlannedIso).getTime() <= new Date(nowIso).getTime()
  ) {
    await tryStartAssignedOrderTrip(supabase, organizationId, orderId, nowIso);
  }

  return fetchQuickOrderById(supabase, organizationId, orderId);
}

export async function toggleCounterpartyQuickPin(
  supabase: SupabaseClient,
  organizationId: string,
  input: ToggleClientQuickPinInput,
): Promise<{ id: string; is_quick_pinned: boolean }> {
  const { data, error } = await supabase
    .from('counterparties')
    .update({
      is_quick_pinned: input.is_quick_pinned,
      updated_at: new Date().toISOString(),
    })
    .eq('organization_id', organizationId)
    .eq('id', input.counterparty_id)
    .select('id, is_quick_pinned')
    .maybeSingle();

  if (error || !data?.id) {
    throw new ApiError(404, 'Контрагент не найден');
  }
  return { id: String(data.id), is_quick_pinned: Boolean(data.is_quick_pinned) };
}

export async function processScheduledAutoStartOrders(
  supabase: SupabaseClient,
  organizationId: string,
  nowIso = new Date().toISOString(),
): Promise<ScheduledAutoStartReport> {
  const { data: dueOrders, error } = await supabase
    .from('orders')
    .select('id')
    .eq('organization_id', organizationId)
    .eq('status', 'assigned')
    .eq('auto_start_on_planned_at', true)
    .is('active_trip_id', null)
    .not('planned_loading_at', 'is', null)
    .lte('planned_loading_at', nowIso)
    .order('planned_loading_at', { ascending: true })
    .limit(30);

  if (error) {
    throw new ApiError(500, `Ошибка выборки автостарта заявок: ${error.message}`);
  }

  const rows = (dueOrders ?? []) as Array<{ id: string }>;
  const startedOrderIds: string[] = [];
  let deferredBusy = 0;

  for (const row of rows) {
    const res = await tryStartAssignedOrderTrip(supabase, organizationId, row.id, nowIso);
    if (res.started) startedOrderIds.push(row.id);
    if (res.deferredBusy) deferredBusy += 1;
  }

  return {
    organizationId,
    checked: rows.length,
    started: startedOrderIds.length,
    deferredBusy,
    startedOrderIds,
  };
}
