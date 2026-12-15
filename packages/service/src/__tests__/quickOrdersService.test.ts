import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { OrganizationSettingsSchema } from '@saldacargo/shared';
import { getQuickOrderBootstrap, shortenLegalName } from '../orders/quickOrderBootstrap';
import {
  CreateQuickOrderSchema,
  UpdateQuickOrderActionSchema,
  normalizeMoneyString,
} from '../orders/quickOrderSchemas';
import {
  createQuickOrder,
  processScheduledAutoStartOrders,
  resolvePlannedLoadingNoonIso,
  updateQuickOrder,
} from '../orders/quickOrdersService';
import { evaluateVehicleTelemetry, type VehicleStateSnapshot } from '../telematics/stateMachine';

const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';
const CLIENT_ALPHA = 'aaaa1111-1111-4111-8111-111111111111';
const CLIENT_BETA = 'bbbb2222-2222-4222-8222-222222222222';
const CLIENT_GAMMA = 'cccc3333-3333-4333-8333-333333333333';
const DRIVER_1 = 'dddd1111-1111-4111-8111-111111111111';
const ASSET_1 = 'eeee1111-1111-4111-8111-111111111111';

interface InMemoryStore {
  counterparties: Array<Record<string, unknown>>;
  order_presets: Array<Record<string, unknown>>;
  counterparty_service_presets: Array<Record<string, unknown>>;
  orders: Array<Record<string, unknown>>;
  trip_orders: Array<Record<string, unknown>>;
  trips: Array<Record<string, unknown>>;
  users: Array<Record<string, unknown>>;
  assets: Array<Record<string, unknown>>;
}

function createInMemorySupabase(store: InMemoryStore): SupabaseClient {
  let idSeq = 1;

  const enrichOrderRow = (row: Record<string, unknown>) => ({
    ...row,
    client: store.counterparties.find((c) => c.id === row.client_id) ?? null,
    vehicle: store.assets.find((a) => a.id === row.assigned_vehicle_id) ?? null,
    driver: store.users.find((u) => u.id === row.assigned_driver_id) ?? null,
    trip: store.trips.find((t) => t.id === row.active_trip_id) ?? null,
  });

  const makeBuilder = (tableName: keyof InMemoryStore) => {
    const filters: Array<(row: Record<string, unknown>) => boolean> = [];
    let pendingOp: 'select' | 'insert' | 'update' | 'upsert' = 'select';
    let insertItems: Array<Record<string, unknown>> = [];
    let updatePatch: Record<string, unknown> = {};
    let limitCount: number | null = null;
    let sortField: string | null = null;
    let sortAsc = true;

    const execute = (): {
      data: Array<Record<string, unknown>>;
      error: null | { code?: string; message: string };
    } => {
      const table = store[tableName];

      if (pendingOp === 'insert' || pendingOp === 'upsert') {
        const created: Array<Record<string, unknown>> = [];
        for (const item of insertItems) {
          if (tableName === 'orders' && item.idempotency_key) {
            const dup = table.find(
              (r) =>
                r.organization_id === item.organization_id &&
                r.idempotency_key === item.idempotency_key,
            );
            if (dup) {
              return { data: [], error: { code: '23505', message: 'duplicate key value' } };
            }
          }
          if (tableName === 'trip_orders' && item.idempotency_key && pendingOp === 'upsert') {
            const dup = table.find((r) => r.idempotency_key === item.idempotency_key);
            if (dup) {
              created.push(dup);
              continue;
            }
          }
          const nextId =
            typeof item.id === 'string'
              ? item.id
              : `00000000-0000-4000-8000-${String(idSeq++).padStart(12, '0')}`;
          const row: Record<string, unknown> = {
            ...item,
            id: nextId,
            ...(tableName === 'orders' && !item.order_number ? { order_number: 500 + idSeq } : {}),
            ...(tableName === 'trips' && !item.trip_number ? { trip_number: 700 + idSeq } : {}),
            created_at: item.created_at ?? '2026-12-15T09:00:00.000Z',
          };
          table.push(row);
          created.push(tableName === 'orders' ? enrichOrderRow(row) : row);
        }
        return { data: created, error: null };
      }

      let matched = table.filter((r) => filters.every((fn) => fn(r)));

      if (pendingOp === 'update') {
        for (const row of matched) {
          Object.assign(row, updatePatch);
        }
        const out = tableName === 'orders' ? matched.map(enrichOrderRow) : matched;
        return { data: out, error: null };
      }

      if (sortField) {
        const sf = sortField;
        matched = [...matched].sort((a, b) => {
          const va = a[sf] ?? '';
          const vb = b[sf] ?? '';
          if (va < vb) return sortAsc ? -1 : 1;
          if (va > vb) return sortAsc ? 1 : -1;
          return 0;
        });
      }
      if (limitCount !== null) {
        matched = matched.slice(0, limitCount);
      }
      const out = tableName === 'orders' ? matched.map(enrichOrderRow) : matched;
      return { data: out, error: null };
    };

    const builder = {
      select: () => builder,
      insert: (payload: Record<string, unknown> | Array<Record<string, unknown>>) => {
        pendingOp = 'insert';
        insertItems = Array.isArray(payload) ? payload : [payload];
        return builder;
      },
      upsert: (payload: Record<string, unknown> | Array<Record<string, unknown>>) => {
        pendingOp = 'upsert';
        insertItems = Array.isArray(payload) ? payload : [payload];
        return builder;
      },
      update: (patch: Record<string, unknown>) => {
        pendingOp = 'update';
        updatePatch = patch;
        return builder;
      },
      eq: (col: string, val: unknown) => {
        filters.push((r) => r[col] === val);
        return builder;
      },
      neq: (col: string, val: unknown) => {
        filters.push((r) => r[col] !== val);
        return builder;
      },
      in: (col: string, vals: unknown[]) => {
        filters.push((r) => vals.includes(r[col]));
        return builder;
      },
      is: (col: string, val: unknown) => {
        filters.push((r) => (r[col] ?? null) === val);
        return builder;
      },
      not: (col: string, op: string, val: unknown) => {
        if (op === 'is') {
          filters.push((r) => (r[col] ?? null) !== val);
        } else if (op === 'ilike' && typeof val === 'string') {
          const prefix = val.replace(/%$/, '').toLowerCase();
          filters.push(
            (r) =>
              !String(r[col] ?? '')
                .toLowerCase()
                .startsWith(prefix),
          );
        }
        return builder;
      },
      contains: (col: string, arr: unknown[]) => {
        filters.push(
          (r) => Array.isArray(r[col]) && arr.every((x) => (r[col] as unknown[]).includes(x)),
        );
        return builder;
      },
      lte: (col: string, val: string) => {
        filters.push((r) => typeof r[col] === 'string' && String(r[col]) <= val);
        return builder;
      },
      or: () => builder,
      order: (col: string, opts?: { ascending?: boolean }) => {
        sortField = col;
        sortAsc = opts?.ascending ?? true;
        return builder;
      },
      limit: (n: number) => {
        limitCount = n;
        return builder;
      },
      maybeSingle: async () => {
        const res = execute();
        return { data: res.data[0] ?? null, error: res.error };
      },
      single: async () => {
        const res = execute();
        return {
          data: res.data[0] ?? null,
          error: res.error ?? (res.data[0] ? null : { message: 'Not found' }),
        };
      },
      then: <TResult1 = unknown, TResult2 = never>(
        onfulfilled?:
          | ((value: {
              data: Array<Record<string, unknown>>;
              error: unknown;
            }) => TResult1 | PromiseLike<TResult1>)
          | null,
        onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
      ) => Promise.resolve(execute()).then(onfulfilled, onrejected),
    };

    return builder;
  };

  return {
    from: (table: string) => makeBuilder(table as keyof InMemoryStore),
  } as unknown as SupabaseClient;
}

function makeBaseStore(): InMemoryStore {
  return {
    counterparties: [
      {
        id: CLIENT_ALPHA,
        organization_id: ORG_A,
        name: 'ПАО «Корпорация АльфаМеталл»',
        inn: '6601000001',
        phone: null,
        type: 'client',
        is_active: true,
        is_quick_pinned: false,
        quick_pin_order: 0,
      },
      {
        id: CLIENT_BETA,
        organization_id: ORG_A,
        name: 'ООО "СеверРуда"',
        inn: '6602000002',
        phone: null,
        type: 'client',
        is_active: true,
        is_quick_pinned: true,
        quick_pin_order: 1,
      },
      {
        id: CLIENT_GAMMA,
        organization_id: ORG_B,
        name: 'ООО «ЧужойТенант»',
        inn: '7700000000',
        phone: null,
        type: 'client',
        is_active: true,
        is_quick_pinned: true,
        quick_pin_order: 1,
      },
    ],
    order_presets: [],
    counterparty_service_presets: [
      {
        organization_id: ORG_A,
        counterparty_id: CLIENT_BETA,
        service_title: 'Доставка рудных проб',
        default_price: 45000,
        sort_order: 0,
        is_active: true,
      },
    ],
    orders: [
      {
        id: '99990000-0000-4000-8000-000000000001',
        organization_id: ORG_A,
        order_number: 510,
        base_doc_number: '510',
        status: 'completed',
        client_id: CLIENT_ALPHA,
        loading_address_json: { city: 'Заречный', raw: 'г. Заречный, Промзона' },
        unloading_address_json: { city: 'Екатеринбург', raw: 'г. Екатеринбург' },
        cargo_name: 'Труба нержавеющая',
        weight_gross_kg: 1200,
        price_without_vat: 28000,
        raw_parser_payload: { payment_method: 'bank_invoice' },
        created_at: '2026-12-10T10:00:00.000Z',
      },
    ],
    trip_orders: [],
    trips: [],
    users: [
      {
        id: DRIVER_1,
        organization_id: ORG_A,
        name: 'Иванов Сергей',
        phone: '+79001112233',
        roles: ['driver'],
        is_active: true,
        current_asset_id: ASSET_1,
      },
    ],
    assets: [
      {
        id: ASSET_1,
        organization_id: ORG_A,
        short_name: 'Камаз',
        reg_number: 'А123ВС196',
        assigned_driver_id: DRIVER_1,
        odometer_current: 85400,
        wialon_id: 'wialon-1',
        status: 'active',
      },
    ],
  };
}

describe('Quick orders schemas & money invariants', () => {
  it('normalizes money strings strictly to DECIMAL(12,2) format', () => {
    expect(normalizeMoneyString('15000')).toBe('15000.00');
    expect(normalizeMoneyString('40000,5')).toBe('40000.50');
    expect(normalizeMoneyString('')).toBe('0.00');

    const parsed = CreateQuickOrderSchema.parse({
      idempotency_key: '10000000-0000-4000-8000-000000000001',
      client_id: CLIENT_ALPHA,
      price_without_vat: '52500,5',
    });
    expect(parsed.price_without_vat).toBe('52500.50');
  });

  it('resolves loading date to 12:00 local time in organization timezone', () => {
    // Asia/Yekaterinburg (UTC+5): 12:00 local == 07:00:00Z
    expect(resolvePlannedLoadingNoonIso('2026-12-16', 'Asia/Yekaterinburg')).toBe(
      '2026-12-16T07:00:00.000Z',
    );
    // Europe/Moscow (UTC+3): 12:00 local == 09:00:00Z
    expect(resolvePlannedLoadingNoonIso('2026-12-16', 'Europe/Moscow')).toBe(
      '2026-12-16T09:00:00.000Z',
    );
  });

  it('requires cancelled_reason on soft-delete cancel action', () => {
    const fail = UpdateQuickOrderActionSchema.safeParse({
      action: 'cancel',
      cancelled_reason: ' ',
    });
    expect(fail.success).toBe(false);

    const ok = UpdateQuickOrderActionSchema.safeParse({
      action: 'cancel',
      cancelled_reason: 'Отмена заказчиком',
    });
    expect(ok.success).toBe(true);
  });
});

describe('getQuickOrderBootstrap (dynamic quick client buttons & multi-tenancy)', () => {
  it('shortens legal entity names cleanly without client hardcoding', () => {
    expect(shortenLegalName('ПАО «Корпорация АльфаМеталл»')).toBe('АльфаМеталл');
    expect(shortenLegalName('ООО "СеверРуда"')).toBe('СеверРуда');
    expect(shortenLegalName('ООО «УралКонструкция»')).toBe('УралКонструкция');
  });

  it('orders pinned clients first, supplements with frequent clients, auto-fills defaults and isolates tenants', async () => {
    const store = makeBaseStore();
    const supabase = createInMemorySupabase(store);
    const settings = OrganizationSettingsSchema.parse({
      counterparty_rules: { no_cash_patterns: ['альфаметалл'] },
    });

    const bootstrap = await getQuickOrderBootstrap(supabase, ORG_A, settings);

    // Чужой тенант ORG_B не должен попасть в список
    expect(bootstrap.allClients.some((c) => c.id === CLIENT_GAMMA)).toBe(false);

    // Первым идёт закреплённый СеверРуда, вторым — частый АльфаМеталл по истории заявок
    expect(bootstrap.quickClients.map((c) => c.id)).toEqual([CLIENT_BETA, CLIENT_ALPHA]);

    const beta = bootstrap.quickClients[0]!;
    expect(beta.defaults.cargo_name).toBe('Доставка рудных проб');
    expect(beta.defaults.price_without_vat).toBe('45000.00');

    const alpha = bootstrap.quickClients[1]!;
    expect(alpha.no_cash).toBe(true);
    expect(alpha.defaults.loading_city).toBe('Заречный');
    expect(alpha.defaults.unloading_city).toBe('Екатеринбург');
    expect(alpha.defaults.price_without_vat).toBe('28000.00');
  });
});

describe('createQuickOrder, idempotency, assignment & default 12:00 auto-start', () => {
  it('auto-pairs driver vehicle, enables 12:00 auto-start by default, handles idempotency_key and transitions at noon', async () => {
    const store = makeBaseStore();
    const supabase = createInMemorySupabase(store);
    const idemKey = '30000000-0000-4000-8000-000000000099';

    // 1. Создание с назначением водителя на 16.12 → автоподстановка ТС и автостарт в 12:00 (07:00Z для UTC+5) по умолчанию
    const first = await createQuickOrder(
      supabase,
      ORG_A,
      CreateQuickOrderSchema.parse({
        idempotency_key: idemKey,
        client_id: CLIENT_ALPHA,
        loading_city: 'База',
        unloading_city: 'Пермь',
        planned_loading_at: '2026-12-16',
        price_without_vat: '35000',
        assigned_driver_id: DRIVER_1,
      }),
      '2026-12-15T10:00:00.000Z',
      'Asia/Yekaterinburg',
    );

    expect(first.alreadyExisted).toBe(false);
    expect(first.order.status).toBe('assigned');
    expect(first.order.assigned_vehicle_id).toBe(ASSET_1);
    expect(first.order.auto_start_on_planned_at).toBe(true);
    expect(first.order.planned_loading_at).toBe('2026-12-16T07:00:00.000Z');
    expect(first.order.active_trip_id).toBeNull();

    // 2. Повторная отправка с тем же idempotency_key возвращает ту же заявку без дубля
    const duplicate = await createQuickOrder(
      supabase,
      ORG_A,
      CreateQuickOrderSchema.parse({
        idempotency_key: idemKey,
        client_id: CLIENT_ALPHA,
        price_without_vat: '35000',
      }),
      '2026-12-15T10:00:05.000Z',
      'Asia/Yekaterinburg',
    );
    expect(duplicate.alreadyExisted).toBe(true);
    expect(duplicate.order.id).toBe(first.order.id);

    // 3. Обновляем ставку на заявке
    const updated = await updateQuickOrder(
      supabase,
      ORG_A,
      first.order.id,
      UpdateQuickOrderActionSchema.parse({
        action: 'assign',
        assigned_driver_id: DRIVER_1,
        assigned_vehicle_id: ASSET_1,
        planned_loading_at: '2026-12-16',
        price_without_vat: '36000',
      }),
      '2026-12-15T10:30:00.000Z',
      'Asia/Yekaterinburg',
    );
    expect(updated.status).toBe('assigned');
    expect(updated.auto_start_on_planned_at).toBe(true);
    expect(updated.price_without_vat).toBe('36000.00');

    // В 11:55 по Екатеринбургу (06:55Z) крон ещё не открывает рейс
    const beforeDue = await processScheduledAutoStartOrders(
      supabase,
      ORG_A,
      '2026-12-16T06:55:00.000Z',
    );
    expect(beforeDue.started).toBe(0);

    // В 12:01 по Екатеринбургу (07:01Z) крон автоматически переводит заявку «В пути» и создаёт черновик trip_orders с ручной ЗП "0.00"
    const afterDue = await processScheduledAutoStartOrders(
      supabase,
      ORG_A,
      '2026-12-16T07:01:00.000Z',
    );
    expect(afterDue.started).toBe(1);
    expect(store.trips).toHaveLength(1);
    expect(store.trips[0]?.status).toBe('in_progress');
    expect(store.trip_orders).toHaveLength(1);
    expect(store.trip_orders[0]?.amount).toBe('36000.00');
    expect(store.trip_orders[0]?.driver_pay).toBe('0.00');
  });

  it('defers scheduled auto-start safely if driver/vehicle is still busy in another active trip', async () => {
    const store = makeBaseStore();
    store.trips.push({
      id: '77770000-0000-4000-8000-000000000001',
      organization_id: ORG_A,
      trip_number: 701,
      driver_id: DRIVER_1,
      asset_id: ASSET_1,
      status: 'in_progress',
      lifecycle_status: 'draft',
    });
    const supabase = createInMemorySupabase(store);

    const created = await createQuickOrder(
      supabase,
      ORG_A,
      CreateQuickOrderSchema.parse({
        idempotency_key: '40000000-0000-4000-8000-000000000001',
        client_id: CLIENT_BETA,
        price_without_vat: '45000',
        assigned_driver_id: DRIVER_1,
        assigned_vehicle_id: ASSET_1,
        planned_loading_at: '2026-12-15',
      }),
      '2026-12-15T10:00:00.000Z',
      'Asia/Yekaterinburg',
    );

    // Т.к. машина сейчас в активном рейсе №701, новая заявка остаётся в assigned без ошибки 409
    expect(created.order.status).toBe('assigned');
    expect(created.order.active_trip_id).toBeNull();

    const report = await processScheduledAutoStartOrders(
      supabase,
      ORG_A,
      '2026-12-15T10:05:00.000Z',
    );
    expect(report.started).toBe(0);
    expect(report.deferredBusy).toBe(1);
  });
});

describe('Telematics stateMachine compatibility with scheduled auto-start at base', () => {
  it('does not prematurely close a scheduled auto-started trip while vehicle is still parked at base', () => {
    const settings = OrganizationSettingsSchema.parse({}).telematics;
    const nowMs = Date.parse('2026-12-15T12:15:00.000Z');
    const prevState: VehicleStateSnapshot = {
      state: 'AT_BASE',
      baseConfirmSinceIso: '2026-12-15T12:00:00.000Z',
      departConfirmCount: 0,
      transitEnteredAtIso: null,
      lastMsgTs: Math.floor(nowMs / 1000) - 60,
      lastLat: settings.base_geofence.lat,
      lastLon: settings.base_geofence.lon,
      lastSpeed: 0,
      lastOdometerKm: 85400,
    };

    const evalAtBase = evaluateVehicleTelemetry({
      source: 'cron',
      nowMs,
      settings,
      prevState,
      position: {
        lat: settings.base_geofence.lat,
        lon: settings.base_geofence.lon,
        speedKmh: 0,
        timestampSec: Math.floor(nowMs / 1000),
      },
      calibratedOdometerKm: 85400,
      activeTrip: {
        orderId: 'order-1',
        tripId: 'trip-1',
        startedAtIso: '2026-12-15T12:00:00.000Z',
        startOdometerKm: 85400,
        recordedStopKeys: [],
        departureDirection: null,
        hasDepartedWest: false,
        hasUnloaded: false,
        transitAllowed: false,
        visitedPresetGeofenceIds: [],
        scheduledBeforeDeparture: true,
      },
    });

    expect(evalAtBase.commands).toEqual([]);
    expect(evalAtBase.nextState.state).toBe('AT_BASE');
    expect(evalAtBase.diagnostics[0]?.reasonCode).toBe('AWAITING_SCHEDULED_DEPARTURE');
  });
});
