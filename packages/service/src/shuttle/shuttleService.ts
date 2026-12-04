import type { SupabaseClient } from '@supabase/supabase-js';
import { ApiError, type OrganizationSettings } from '@saldacargo/shared';
import { resolveOrganizationFinanceIds } from '../organization';
import { formatKopeksToMoney, parseMoneyToKopeks } from './calculator';
import type {
  CreateShuttleRouteInput,
  CreateShuttleStopInput,
  ShuttleBootstrapQuery,
  ShuttleDirection,
  ShuttleInvoiceStatus,
  UpdateShuttleRouteInput,
} from './schemas';

export interface ShuttleStopRecord {
  id: string;
  route_id: string;
  address: string;
  sort_order: number;
  is_active: boolean;
}

export interface ShuttleRouteRecord {
  id: string;
  organization_id: string;
  name: string;
  origin_name: string;
  destination_name: string;
  is_internal: boolean;
  counterparty_id: string | null;
  counterparty_name: string | null;
  base_price: string;
  per_stop_price: string;
  included_stops_count: number;
  has_stops: boolean;
  sort_order: number;
  is_active: boolean;
  stops: ShuttleStopRecord[];
}

export interface ShuttleLogRecord {
  id: string;
  organization_id: string;
  driver_id: string;
  driver_name: string | null;
  route_id: string;
  route_name: string | null;
  route_origin_name: string | null;
  route_destination_name: string | null;
  counterparty_id: string | null;
  counterparty_name: string | null;
  is_internal: boolean;
  work_date: string;
  direction_type: ShuttleDirection;
  is_extra: boolean;
  stops: string[];
  stops_count: number;
  base_price_snapshot: string;
  per_stop_snapshot: string;
  included_stops_snapshot: number;
  client_amount: string;
  driver_amount: string;
  formatted_line: string;
  notes: string | null;
  lifecycle_status: 'draft' | 'approved' | 'cancelled';
  invoice_status: ShuttleInvoiceStatus;
  receivable_id: string | null;
  payroll_transaction_id: string | null;
  is_payroll_settled: boolean;
  created_at: string;
}

export interface RawShuttleRouteRow {
  id: string;
  organization_id: string;
  name: string;
  origin_name: string;
  destination_name: string;
  is_internal: boolean;
  counterparty_id: string | null;
  base_price: number | string;
  per_stop_price: number | string;
  included_stops_count?: number;
  has_stops: boolean;
  sort_order: number;
  is_active: boolean;
}

interface RawShuttleStopRow {
  id: string;
  organization_id: string;
  route_id: string;
  address: string;
  sort_order: number;
  is_active: boolean;
}

export interface RawShuttleLogRow {
  id: string;
  organization_id: string;
  driver_id: string;
  route_id: string;
  counterparty_id: string | null;
  is_internal: boolean;
  work_date: string;
  direction_type: string;
  is_extra: boolean;
  stops_snapshot: unknown;
  stops_count: number;
  base_price_snapshot: number | string;
  per_stop_snapshot: number | string;
  included_stops_snapshot?: number;
  client_amount: number | string;
  driver_amount: number | string;
  formatted_line: string;
  notes: string | null;
  lifecycle_status: 'draft' | 'approved' | 'cancelled';
  invoice_status: string;
  receivable_id: string | null;
  payroll_transaction_id: string | null;
  idempotency_key: string;
  created_at: string;
}

export function toMoneyStr(val: number | string | null | undefined): string {
  return formatKopeksToMoney(parseMoneyToKopeks(val));
}

export function parseStopsSnapshot(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is string => typeof item === 'string');
}

export async function resolvePayrollDriverCategoryId(
  supabase: SupabaseClient,
  organizationId: string,
  orgSettings?: OrganizationSettings,
): Promise<string> {
  const configured = orgSettings?.finance?.categories?.payroll_driver;
  if (configured) return configured;

  const { data: catRow } = await supabase
    .from('transaction_categories')
    .select('id')
    .eq('organization_id', organizationId)
    .eq('code', 'PAYROLL_DRIVER')
    .maybeSingle();

  if (catRow && typeof catRow.id === 'string') {
    return catRow.id;
  }

  return resolveOrganizationFinanceIds(orgSettings).payrollDriverCat;
}

export interface RouteLookupMeta {
  name: string;
  origin_name: string;
  destination_name: string;
  counterparty_id: string | null;
}

export function mapLogRow(
  row: RawShuttleLogRow,
  maps: {
    routeNames: Map<string, string>;
    routeMeta?: Map<string, RouteLookupMeta>;
    driverNames: Map<string, string>;
    counterpartyNames: Map<string, string>;
    settledTxIds: Set<string>;
  },
): ShuttleLogRecord {
  const dir: ShuttleDirection =
    row.direction_type === 'from_destination' || row.direction_type === 'single'
      ? row.direction_type
      : 'to_destination';

  const inv: ShuttleInvoiceStatus =
    row.invoice_status === 'not_billable' ||
    row.invoice_status === 'billed' ||
    row.invoice_status === 'paid'
      ? row.invoice_status
      : 'unbilled';

  const rMeta = maps.routeMeta?.get(row.route_id);
  const effectiveCpId =
    row.counterparty_id ?? (!row.is_internal ? (rMeta?.counterparty_id ?? null) : null);

  return {
    id: row.id,
    organization_id: row.organization_id,
    driver_id: row.driver_id,
    driver_name: maps.driverNames.get(row.driver_id) ?? null,
    route_id: row.route_id,
    route_name: rMeta?.name ?? maps.routeNames.get(row.route_id) ?? null,
    route_origin_name: rMeta?.origin_name ?? null,
    route_destination_name: rMeta?.destination_name ?? null,
    counterparty_id: effectiveCpId,
    counterparty_name: effectiveCpId ? (maps.counterpartyNames.get(effectiveCpId) ?? null) : null,
    is_internal: row.is_internal,
    work_date: row.work_date,
    direction_type: dir,
    is_extra: row.is_extra,
    stops: parseStopsSnapshot(row.stops_snapshot),
    stops_count: row.stops_count,
    base_price_snapshot: toMoneyStr(row.base_price_snapshot),
    per_stop_snapshot: toMoneyStr(row.per_stop_snapshot),
    included_stops_snapshot: row.included_stops_snapshot ?? 1,
    client_amount: toMoneyStr(row.client_amount),
    driver_amount: toMoneyStr(row.driver_amount),
    formatted_line: row.formatted_line,
    notes: row.notes,
    lifecycle_status: row.lifecycle_status,
    invoice_status: inv,
    receivable_id: row.receivable_id,
    payroll_transaction_id: row.payroll_transaction_id,
    is_payroll_settled: Boolean(
      row.payroll_transaction_id && maps.settledTxIds.has(row.payroll_transaction_id),
    ),
    created_at: row.created_at,
  };
}

export async function getShuttleBootstrap(
  supabase: SupabaseClient,
  organizationId: string,
  query: ShuttleBootstrapQuery,
) {
  let logsQuery = supabase
    .from('shuttle_logs')
    .select('*')
    .eq('organization_id', organizationId)
    .neq('lifecycle_status', 'cancelled')
    .gte('work_date', query.date_from)
    .lte('work_date', query.date_to)
    .order('work_date', { ascending: true })
    .order('created_at', { ascending: true });

  if (query.driver_id) {
    logsQuery = logsQuery.eq('driver_id', query.driver_id);
  }

  const [routesRes, stopsRes, counterpartiesRes, logsRes, driversRes] = await Promise.all([
    supabase
      .from('shuttle_routes')
      .select('*')
      .eq('organization_id', organizationId)
      .eq('is_active', true)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true }),
    supabase
      .from('shuttle_route_stops')
      .select('*')
      .eq('organization_id', organizationId)
      .eq('is_active', true)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true }),
    supabase
      .from('counterparties')
      .select('id, name, is_legal_entity')
      .eq('organization_id', organizationId)
      .order('name', { ascending: true }),
    logsQuery,
    supabase
      .from('users')
      .select('id, name')
      .eq('default_organization_id', organizationId)
      .eq('is_active', true),
  ]);

  if (routesRes.error) throw new ApiError(500, routesRes.error.message);
  if (stopsRes.error) throw new ApiError(500, stopsRes.error.message);
  if (logsRes.error) throw new ApiError(500, logsRes.error.message);

  const counterpartyNames = new Map<string, string>();
  const counterparties: Array<{ id: string; name: string; is_legal_entity: boolean }> = [];
  for (const cp of counterpartiesRes.data ?? []) {
    if (typeof cp.id === 'string' && typeof cp.name === 'string') {
      counterpartyNames.set(cp.id, cp.name);
      counterparties.push({
        id: cp.id,
        name: cp.name,
        is_legal_entity: Boolean(cp.is_legal_entity),
      });
    }
  }

  const driverNames = new Map<string, string>();
  for (const drv of driversRes.data ?? []) {
    if (typeof drv.id === 'string' && typeof drv.name === 'string') {
      driverNames.set(drv.id, drv.name);
    }
  }

  const stopsByRoute = new Map<string, ShuttleStopRecord[]>();
  for (const rawStop of (stopsRes.data ?? []) as RawShuttleStopRow[]) {
    const arr = stopsByRoute.get(rawStop.route_id) ?? [];
    arr.push({
      id: rawStop.id,
      route_id: rawStop.route_id,
      address: rawStop.address,
      sort_order: rawStop.sort_order,
      is_active: rawStop.is_active,
    });
    stopsByRoute.set(rawStop.route_id, arr);
  }

  const routeNames = new Map<string, string>();
  const routeMeta = new Map<string, RouteLookupMeta>();
  // Подгружаем в том числе архивные маршруты для исторических логов
  for (const r of (routesRes.data ?? []) as RawShuttleRouteRow[]) {
    routeNames.set(r.id, r.name);
    routeMeta.set(r.id, {
      name: r.name,
      origin_name: r.origin_name,
      destination_name: r.destination_name,
      counterparty_id: r.counterparty_id,
    });
  }
  const routes: ShuttleRouteRecord[] = ((routesRes.data ?? []) as RawShuttleRouteRow[]).map((r) => {
    return {
      id: r.id,
      organization_id: r.organization_id,
      name: r.name,
      origin_name: r.origin_name,
      destination_name: r.destination_name,
      is_internal: r.is_internal,
      counterparty_id: r.counterparty_id,
      counterparty_name: r.counterparty_id
        ? (counterpartyNames.get(r.counterparty_id) ?? null)
        : null,
      base_price: toMoneyStr(r.base_price),
      per_stop_price: toMoneyStr(r.per_stop_price),
      included_stops_count: r.has_stops ? (r.included_stops_count ?? 1) : 0,
      has_stops: r.has_stops,
      sort_order: r.sort_order,
      is_active: r.is_active,
      stops: stopsByRoute.get(r.id) ?? [],
    };
  });

  const rawLogs = (logsRes.data ?? []) as RawShuttleLogRow[];
  const txIds = rawLogs
    .map((l) => l.payroll_transaction_id)
    .filter((id): id is string => typeof id === 'string');

  const settledTxIds = new Set<string>();
  if (txIds.length > 0) {
    const { data: txRows } = await supabase
      .from('transactions')
      .select('id, settlement_status, from_wallet_id')
      .eq('organization_id', organizationId)
      .in('id', txIds);

    for (const tx of txRows ?? []) {
      if (typeof tx.id === 'string' && tx.settlement_status === 'completed') {
        settledTxIds.add(tx.id);
      }
    }
  }

  const logs = rawLogs.map((row) =>
    mapLogRow(row, { routeNames, routeMeta, driverNames, counterpartyNames, settledTxIds }),
  );

  return {
    routes,
    counterparties,
    logs,
  };
}

export async function createShuttleRoute(
  supabase: SupabaseClient,
  organizationId: string,
  input: CreateShuttleRouteInput,
): Promise<ShuttleRouteRecord> {
  if (!input.is_internal && input.counterparty_id) {
    const { data: cp } = await supabase
      .from('counterparties')
      .select('id, name')
      .eq('id', input.counterparty_id)
      .eq('organization_id', organizationId)
      .maybeSingle();
    if (!cp) {
      throw new ApiError(404, 'Выбранный контрагент не найден в вашей организации');
    }
  }

  const { data: inserted, error } = await supabase
    .from('shuttle_routes')
    .insert({
      organization_id: organizationId,
      name: input.name.trim(),
      origin_name: input.origin_name.trim(),
      destination_name: input.destination_name.trim(),
      is_internal: input.is_internal,
      counterparty_id: input.is_internal ? null : (input.counterparty_id ?? null),
      base_price: toMoneyStr(input.base_price),
      per_stop_price: input.has_stops ? toMoneyStr(input.per_stop_price) : '0.00',
      included_stops_count: input.has_stops ? (input.included_stops_count ?? 1) : 0,
      has_stops: input.has_stops,
      sort_order: input.sort_order ?? 0,
      is_active: true,
    })
    .select('*')
    .single();

  if (error || !inserted) {
    throw new ApiError(500, error?.message || 'Ошибка создания маршрута');
  }

  const routeRow = inserted as RawShuttleRouteRow;
  const createdStops: ShuttleStopRecord[] = [];

  if (input.has_stops && input.initial_stops && input.initial_stops.length > 0) {
    const uniqueStops = Array.from(
      new Set(input.initial_stops.map((s) => s.trim()).filter(Boolean)),
    );
    if (uniqueStops.length > 0) {
      const { data: stopsData, error: stopsErr } = await supabase
        .from('shuttle_route_stops')
        .insert(
          uniqueStops.map((address, idx) => ({
            organization_id: organizationId,
            route_id: routeRow.id,
            address,
            sort_order: idx,
            is_active: true,
          })),
        )
        .select('*');

      if (!stopsErr && stopsData) {
        for (const st of stopsData as RawShuttleStopRow[]) {
          createdStops.push({
            id: st.id,
            route_id: st.route_id,
            address: st.address,
            sort_order: st.sort_order,
            is_active: st.is_active,
          });
        }
      }
    }
  }

  return {
    id: routeRow.id,
    organization_id: routeRow.organization_id,
    name: routeRow.name,
    origin_name: routeRow.origin_name,
    destination_name: routeRow.destination_name,
    is_internal: routeRow.is_internal,
    counterparty_id: routeRow.counterparty_id,
    counterparty_name: null,
    base_price: toMoneyStr(routeRow.base_price),
    per_stop_price: toMoneyStr(routeRow.per_stop_price),
    included_stops_count: routeRow.has_stops ? (routeRow.included_stops_count ?? 1) : 0,
    has_stops: routeRow.has_stops,
    sort_order: routeRow.sort_order,
    is_active: routeRow.is_active,
    stops: createdStops,
  };
}

export async function updateShuttleRoute(
  supabase: SupabaseClient,
  organizationId: string,
  routeId: string,
  input: UpdateShuttleRouteInput,
): Promise<void> {
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (input.name !== undefined) patch.name = input.name.trim();
  if (input.origin_name !== undefined) patch.origin_name = input.origin_name.trim();
  if (input.destination_name !== undefined) patch.destination_name = input.destination_name.trim();
  if (input.is_internal !== undefined) {
    patch.is_internal = input.is_internal;
    if (input.is_internal) patch.counterparty_id = null;
  }
  if (input.counterparty_id !== undefined && !input.is_internal) {
    patch.counterparty_id = input.counterparty_id;
  }
  if (input.base_price !== undefined) patch.base_price = toMoneyStr(input.base_price);
  if (input.per_stop_price !== undefined) patch.per_stop_price = toMoneyStr(input.per_stop_price);
  if (input.included_stops_count !== undefined) {
    patch.included_stops_count = input.included_stops_count;
  }
  if (input.has_stops !== undefined) patch.has_stops = input.has_stops;
  if (input.sort_order !== undefined) patch.sort_order = input.sort_order;
  if (input.is_active !== undefined) patch.is_active = input.is_active;

  const { error } = await supabase
    .from('shuttle_routes')
    .update(patch)
    .eq('id', routeId)
    .eq('organization_id', organizationId);

  if (error) throw new ApiError(500, error.message);

  // Синхронизируем плательщика для ещё не выставленных рейсов этого маршрута
  if (input.is_internal !== undefined || input.counterparty_id !== undefined) {
    const logPatch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (input.is_internal === true) {
      logPatch.is_internal = true;
      logPatch.counterparty_id = null;
      logPatch.invoice_status = 'not_billable';
      logPatch.client_amount = '0.00';
    } else if (input.is_internal === false) {
      logPatch.is_internal = false;
      logPatch.invoice_status = 'unbilled';
      if (input.counterparty_id !== undefined) {
        logPatch.counterparty_id = input.counterparty_id;
      }
    } else if (input.counterparty_id !== undefined) {
      logPatch.counterparty_id = input.counterparty_id;
    }

    await supabase
      .from('shuttle_logs')
      .update(logPatch)
      .eq('organization_id', organizationId)
      .eq('route_id', routeId)
      .neq('lifecycle_status', 'cancelled')
      .in('invoice_status', ['unbilled', 'not_billable']);
  }
}

export async function addShuttleRouteStop(
  supabase: SupabaseClient,
  organizationId: string,
  input: CreateShuttleStopInput,
): Promise<ShuttleStopRecord> {
  const { data: route } = await supabase
    .from('shuttle_routes')
    .select('id')
    .eq('id', input.route_id)
    .eq('organization_id', organizationId)
    .maybeSingle();

  if (!route) {
    throw new ApiError(404, 'Маршрут не найден');
  }

  const cleanAddress = input.address.trim();

  // Если такой активный адрес уже есть на маршруте — возвращаем его без дубля
  const { data: existing } = await supabase
    .from('shuttle_route_stops')
    .select('*')
    .eq('organization_id', organizationId)
    .eq('route_id', input.route_id)
    .eq('is_active', true)
    .ilike('address', cleanAddress)
    .maybeSingle();

  if (existing) {
    const row = existing as RawShuttleStopRow;
    return {
      id: row.id,
      route_id: row.route_id,
      address: row.address,
      sort_order: row.sort_order,
      is_active: row.is_active,
    };
  }

  const { data: inserted, error } = await supabase
    .from('shuttle_route_stops')
    .insert({
      organization_id: organizationId,
      route_id: input.route_id,
      address: cleanAddress,
      sort_order: input.sort_order ?? 0,
      is_active: true,
    })
    .select('*')
    .single();

  if (error || !inserted) {
    throw new ApiError(500, error?.message || 'Ошибка добавления адресной точки');
  }

  const st = inserted as RawShuttleStopRow;
  return {
    id: st.id,
    route_id: st.route_id,
    address: st.address,
    sort_order: st.sort_order,
    is_active: st.is_active,
  };
}

export async function removeShuttleRouteStop(
  supabase: SupabaseClient,
  organizationId: string,
  stopId: string,
): Promise<void> {
  const { error } = await supabase
    .from('shuttle_route_stops')
    .update({
      is_active: false,
      updated_at: new Date().toISOString(),
    })
    .eq('id', stopId)
    .eq('organization_id', organizationId);

  if (error) {
    throw new ApiError(500, error.message);
  }
}
