import type { SupabaseClient } from '@supabase/supabase-js';
import {
  ApiError,
  isInternalCounterparty,
  isNoCashCounterparty,
  isWialonGpsAsset,
  type OrganizationSettings,
} from '@saldacargo/shared';
import { normalizeMoneyString, type QuickOrderPaymentMethod } from './quickOrderSchemas';

export interface QuickClientDefaults {
  preset_id: string | null;
  forwarder_id: string | null;
  forwarder_name: string | null;
  loading_city: string;
  loading_address: string;
  loading_org_name: string | null;
  unloading_city: string;
  unloading_address: string;
  cargo_name: string;
  weight_gross_kg: number | null;
  price_without_vat: string;
  payment_method: QuickOrderPaymentMethod;
}

export interface QuickClientOption {
  id: string;
  name: string;
  short_label: string;
  inn: string | null;
  phone: string | null;
  is_quick_pinned: boolean;
  quick_pin_order: number;
  usage_count: number;
  no_cash: boolean;
  defaults: QuickClientDefaults;
}

export interface QuickDriverOption {
  id: string;
  name: string;
  phone: string | null;
  current_asset_id: string | null;
  active_trip_number: number | null;
}

export interface QuickVehicleOption {
  id: string;
  short_name: string;
  reg_number: string;
  assigned_driver_id: string | null;
  odometer_current: number;
  has_gps: boolean;
  active_trip_number: number | null;
}

export interface QuickLocationChip {
  key: string;
  label: string;
  city: string;
  address: string;
  role: 'loading' | 'unloading' | 'any';
}

export interface QuickOrderBootstrapData {
  quickClients: QuickClientOption[];
  allClients: QuickClientOption[];
  drivers: QuickDriverOption[];
  vehicles: QuickVehicleOption[];
  locationChips: QuickLocationChip[];
}

interface RawCounterpartyRow {
  id: string;
  name: string;
  inn: string | null;
  phone: string | null;
  type: string;
  is_quick_pinned: boolean | null;
  quick_pin_order: number | null;
}

interface RawOrderPresetRow {
  id: string;
  title: string;
  client_counterparty_id: string | null;
  forwarder_counterparty_id: string | null;
  loading_point:
    | { name: string; structured_address: unknown }
    | Array<{ name: string; structured_address: unknown }>
    | null;
  forwarder: { id: string; name: string } | Array<{ id: string; name: string }> | null;
}

interface RawServicePresetRow {
  counterparty_id: string;
  service_title: string;
  default_price: number | string;
}

interface RawRecentOrderRow {
  client_id: string | null;
  forwarder_id: string | null;
  preset_id: string | null;
  loading_org_name: string | null;
  loading_address_json: unknown;
  unloading_address_json: unknown;
  cargo_name: string | null;
  weight_gross_kg: number | null;
  price_without_vat: number | string | null;
  raw_parser_payload: unknown;
}

interface RawRecentTripOrderRow {
  counterparty_id: string | null;
  amount: number | string | null;
  payment_method: string | null;
  description: string | null;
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

/**
 * Универсальное сокращение ОПФ и кавычек для компактной кнопки клиента на мобильном экране.
 */
export function shortenLegalName(fullName: string): string {
  const cleaned = fullName
    .replace(/^(?:ПАО|ОАО|ЗАО|ООО|АО|ИП)\s+/i, '')
    .replace(/[«»"']/g, '')
    .replace(/^(?:Корпорация|Компания|ТК|ГК)\s+/i, '')
    .trim();
  const base = cleaned.length >= 2 ? cleaned : fullName.trim();
  return base.length > 24 ? `${base.slice(0, 23).trim()}…` : base;
}

function parsePaymentMethod(raw: unknown, noCash: boolean): QuickOrderPaymentMethod {
  if (noCash) return 'bank_invoice';
  if (raw === 'cash' || raw === 'qr' || raw === 'debt_cash' || raw === 'bank_invoice') {
    return raw;
  }
  return 'bank_invoice';
}

function buildLocationChips(orgSettings: OrganizationSettings): QuickLocationChip[] {
  const chips: QuickLocationChip[] = [];
  const seenCities = new Set<string>();

  const pushChip = (
    key: string,
    label: string,
    city: string,
    address: string,
    role: 'loading' | 'unloading' | 'any',
  ) => {
    const norm = city.trim().toLowerCase();
    if (!norm || seenCities.has(norm)) return;
    seenCities.add(norm);
    chips.push({ key, label, city: city.trim(), address: address.trim() || city.trim(), role });
  };

  const base = orgSettings.telematics.base_geofence;
  if (base?.name) {
    pushChip('base', base.name, base.name, base.name, 'any');
  }

  for (const gf of orgSettings.telematics.known_geofences) {
    pushChip(gf.id, gf.city || gf.name, gf.city, gf.raw_address || gf.name, gf.role);
  }

  for (const dir of orgSettings.fleet_rules.directions) {
    const trimmed = dir.trim();
    if (!trimmed || trimmed.toLowerCase() === 'межгород' || trimmed.toLowerCase() === 'по городу') {
      continue;
    }
    pushChip(`dir_${trimmed}`, trimmed, trimmed, trimmed, 'any');
  }

  return chips;
}

export async function getQuickOrderBootstrap(
  supabase: SupabaseClient,
  organizationId: string,
  orgSettings: OrganizationSettings,
  maxQuickButtons = 8,
): Promise<QuickOrderBootstrapData> {
  const [
    cpRes,
    presetsRes,
    servicePresetsRes,
    recentOrdersRes,
    recentTripOrdersRes,
    driversRes,
    assetsRes,
    activeTripsRes,
  ] = await Promise.all([
    supabase
      .from('counterparties')
      .select('id, name, inn, phone, type, is_quick_pinned, quick_pin_order')
      .eq('organization_id', organizationId)
      .eq('is_active', true)
      .in('type', ['client', 'both'])
      .order('name'),
    supabase
      .from('order_presets')
      .select(
        'id, title, client_counterparty_id, forwarder_counterparty_id, loading_point:loading_points_directory(name, structured_address), forwarder:counterparties!order_presets_forwarder_counterparty_id_fkey(id, name)',
      )
      .eq('organization_id', organizationId)
      .eq('is_active', true)
      .not('title', 'ilike', '[ПЛ]%')
      .not('title', 'ilike', '[ТН]%'),
    supabase
      .from('counterparty_service_presets')
      .select('counterparty_id, service_title, default_price')
      .eq('organization_id', organizationId)
      .eq('is_active', true)
      .order('sort_order', { ascending: true }),
    supabase
      .from('orders')
      .select(
        'client_id, forwarder_id, preset_id, loading_org_name, loading_address_json, unloading_address_json, cargo_name, weight_gross_kg, price_without_vat, raw_parser_payload',
      )
      .eq('organization_id', organizationId)
      .neq('status', 'cancelled')
      .not('client_id', 'is', null)
      .order('created_at', { ascending: false })
      .limit(150),
    supabase
      .from('trip_orders')
      .select('counterparty_id, amount, payment_method, description')
      .eq('organization_id', organizationId)
      .neq('lifecycle_status', 'cancelled')
      .not('counterparty_id', 'is', null)
      .order('created_at', { ascending: false })
      .limit(250),
    supabase
      .from('users')
      .select('id, name, phone, current_asset_id')
      .eq('organization_id', organizationId)
      .contains('roles', ['driver'])
      .eq('is_active', true)
      .order('name'),
    supabase
      .from('assets')
      .select('id, short_name, reg_number, assigned_driver_id, odometer_current, wialon_id')
      .eq('organization_id', organizationId)
      .eq('status', 'active')
      .order('short_name'),
    supabase
      .from('trips')
      .select('id, trip_number, driver_id, asset_id')
      .eq('organization_id', organizationId)
      .eq('status', 'in_progress')
      .neq('lifecycle_status', 'cancelled'),
  ]);

  if (cpRes.error) {
    throw new ApiError(500, `Ошибка загрузки контрагентов: ${cpRes.error.message}`);
  }

  const presetByClient = new Map<string, RawOrderPresetRow>();
  for (const p of (presetsRes.data ?? []) as RawOrderPresetRow[]) {
    if (p.client_counterparty_id && !presetByClient.has(p.client_counterparty_id)) {
      presetByClient.set(p.client_counterparty_id, p);
    }
  }

  const servicePresetByClient = new Map<string, RawServicePresetRow>();
  for (const sp of (servicePresetsRes.data ?? []) as RawServicePresetRow[]) {
    if (sp.counterparty_id && !servicePresetByClient.has(sp.counterparty_id)) {
      servicePresetByClient.set(sp.counterparty_id, sp);
    }
  }

  const telematicsPresetByClient = new Map(
    orgSettings.telematics.route_presets
      .filter((rp) => Boolean(rp.client_id))
      .map((rp) => [String(rp.client_id), rp]),
  );

  const usageCount = new Map<string, number>();
  const latestOrderByClient = new Map<string, RawRecentOrderRow>();
  for (const o of (recentOrdersRes.data ?? []) as RawRecentOrderRow[]) {
    if (!o.client_id) continue;
    usageCount.set(o.client_id, (usageCount.get(o.client_id) ?? 0) + 2);
    if (!latestOrderByClient.has(o.client_id)) {
      latestOrderByClient.set(o.client_id, o);
    }
  }

  const latestTripOrderByClient = new Map<string, RawRecentTripOrderRow>();
  for (const to of (recentTripOrdersRes.data ?? []) as RawRecentTripOrderRow[]) {
    if (!to.counterparty_id) continue;
    usageCount.set(to.counterparty_id, (usageCount.get(to.counterparty_id) ?? 0) + 1);
    if (!latestTripOrderByClient.has(to.counterparty_id)) {
      latestTripOrderByClient.set(to.counterparty_id, to);
    }
  }

  const baseCity = orgSettings.telematics.base_geofence.name || '';
  const allClients: QuickClientOption[] = [];

  for (const cp of (cpRes.data ?? []) as RawCounterpartyRow[]) {
    if (isInternalCounterparty(cp.name, orgSettings)) continue;

    const noCash = isNoCashCounterparty(cp.name, orgSettings);
    const preset = presetByClient.get(cp.id);
    const servicePreset = servicePresetByClient.get(cp.id);
    const routePreset = telematicsPresetByClient.get(cp.id);
    const lastOrder = latestOrderByClient.get(cp.id);
    const lastTripOrder = latestTripOrderByClient.get(cp.id);

    const loadAddrObj = asRecord(lastOrder?.loading_address_json);
    const unloadAddrObj = asRecord(lastOrder?.unloading_address_json);
    const lp = firstJoined(preset?.loading_point);
    const lpAddr = asRecord(lp?.structured_address);
    const fwd = firstJoined(preset?.forwarder);
    const rawPayload = asRecord(lastOrder?.raw_parser_payload);

    const loadingCity =
      String(loadAddrObj.city || '') ||
      routePreset?.default_loading_city ||
      String(lpAddr.city || '') ||
      baseCity;
    const loadingAddress =
      String(loadAddrObj.raw || '') ||
      routePreset?.default_loading_raw ||
      [lpAddr.city, lpAddr.street, lpAddr.house].filter(Boolean).join(', ') ||
      loadingCity;

    const unloadingCity =
      String(unloadAddrObj.city || '') || routePreset?.default_unloading_city || '';
    const unloadingAddress =
      String(unloadAddrObj.raw || '') || routePreset?.default_unloading_raw || unloadingCity;

    const cargoName =
      (lastOrder?.cargo_name && !lastOrder.cargo_name.includes('Выезд без заявки')
        ? lastOrder.cargo_name
        : '') ||
      routePreset?.cargo_name ||
      servicePreset?.service_title ||
      (lastTripOrder?.description ?? '') ||
      '';

    const resolvedPrice =
      (lastOrder?.price_without_vat && Number(lastOrder.price_without_vat) > 0
        ? lastOrder.price_without_vat
        : null) ??
      (routePreset?.price_without_vat && routePreset.price_without_vat > 0
        ? routePreset.price_without_vat
        : null) ??
      (servicePreset?.default_price && Number(servicePreset.default_price) > 0
        ? servicePreset.default_price
        : null) ??
      (lastTripOrder?.amount && Number(lastTripOrder.amount) > 0 ? lastTripOrder.amount : '0.00');

    allClients.push({
      id: cp.id,
      name: cp.name,
      short_label: shortenLegalName(cp.name),
      inn: cp.inn ?? null,
      phone: cp.phone ?? null,
      is_quick_pinned: Boolean(cp.is_quick_pinned),
      quick_pin_order: Number(cp.quick_pin_order ?? 0),
      usage_count: usageCount.get(cp.id) ?? 0,
      no_cash: noCash,
      defaults: {
        preset_id: preset?.id ?? lastOrder?.preset_id ?? null,
        forwarder_id: preset?.forwarder_counterparty_id ?? lastOrder?.forwarder_id ?? null,
        forwarder_name: fwd?.name ?? null,
        loading_city: loadingCity,
        loading_address: loadingAddress,
        loading_org_name: lastOrder?.loading_org_name ?? lp?.name ?? null,
        unloading_city: unloadingCity,
        unloading_address: unloadingAddress,
        cargo_name: cargoName,
        weight_gross_kg:
          lastOrder?.weight_gross_kg && Number(lastOrder.weight_gross_kg) > 0
            ? Number(lastOrder.weight_gross_kg)
            : null,
        price_without_vat: normalizeMoneyString(resolvedPrice),
        payment_method: parsePaymentMethod(
          rawPayload.payment_method ?? lastTripOrder?.payment_method,
          noCash,
        ),
      },
    });
  }

  // Закреплённые клиенты идут первыми, затем дополняем топом частых клиентов организации
  const pinned = allClients
    .filter((c) => c.is_quick_pinned)
    .sort((a, b) => a.quick_pin_order - b.quick_pin_order || a.name.localeCompare(b.name, 'ru'));

  const frequentUnpinned = allClients
    .filter((c) => !c.is_quick_pinned && c.usage_count > 0)
    .sort((a, b) => b.usage_count - a.usage_count || a.name.localeCompare(b.name, 'ru'));

  const fallbackUnpinned = allClients.filter((c) => !c.is_quick_pinned && c.usage_count === 0);

  const quickClients = [...pinned, ...frequentUnpinned, ...fallbackUnpinned].slice(
    0,
    Math.max(maxQuickButtons, pinned.length),
  );

  const activeTripByDriver = new Map<string, number>();
  const activeTripByAsset = new Map<string, number>();
  for (const t of (activeTripsRes.data ?? []) as Array<{
    trip_number: number;
    driver_id: string | null;
    asset_id: string | null;
  }>) {
    if (t.driver_id) activeTripByDriver.set(t.driver_id, t.trip_number);
    if (t.asset_id) activeTripByAsset.set(t.asset_id, t.trip_number);
  }

  const drivers: QuickDriverOption[] = (
    (driversRes.data ?? []) as Array<{
      id: string;
      name: string;
      phone: string | null;
      current_asset_id: string | null;
    }>
  ).map((d) => ({
    id: d.id,
    name: d.name,
    phone: d.phone,
    current_asset_id: d.current_asset_id,
    active_trip_number: activeTripByDriver.get(d.id) ?? null,
  }));

  const vehicles: QuickVehicleOption[] = (
    (assetsRes.data ?? []) as Array<{
      id: string;
      short_name: string;
      reg_number: string;
      assigned_driver_id: string | null;
      odometer_current: number | null;
      wialon_id: string | null;
    }>
  )
    .filter((a) => a.reg_number !== 'БЕЗ АВТО' && !a.short_name?.toLowerCase().includes('без авто'))
    .map((a) => ({
      id: a.id,
      short_name: a.short_name,
      reg_number: a.reg_number,
      assigned_driver_id: a.assigned_driver_id,
      odometer_current: Number(a.odometer_current ?? 0),
      has_gps: Boolean(a.wialon_id) || isWialonGpsAsset(a, orgSettings),
      active_trip_number: activeTripByAsset.get(a.id) ?? null,
    }));

  return {
    quickClients,
    allClients,
    drivers,
    vehicles,
    locationChips: buildLocationChips(orgSettings),
  };
}
