import { describe, it, expect } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  buildFormattedShuttleReportText,
  calculateShuttleAmounts,
  formatShuttleRouteLine,
  createShuttleLog,
  cancelShuttleLog,
  billShuttleLogsToReceivable,
  unbillShuttleLog,
  bulkCancelShuttleLogs,
} from '../shuttle';

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_ORG_ID = '22222222-2222-4222-8222-222222222222';
const ADMIN_ID = '33333333-3333-4333-8333-333333333333';
const DRIVER_ID = '44444444-4444-4444-8444-444444444444';
const CLIENT_ID = '55555555-5555-4555-8555-555555555555';
const ROUTE_EXTERNAL_ID = '66666666-6666-4666-8666-666666666666';
const ROUTE_INTERNAL_ID = '77777777-7777-4777-8777-777777777777';
const PAYROLL_CAT_ID = '88888888-8888-4888-8888-888888888888';

type RowRecord = Record<string, unknown>;

function createInMemorySupabase(seed: Record<string, RowRecord[]>) {
  const db: Record<string, RowRecord[]> = {};
  for (const [k, v] of Object.entries(seed)) {
    db[k] = v.map((r) => ({ ...r }));
  }
  let seq = 1;

  const client = {
    db,
    from(table: string) {
      const filters: Array<(row: RowRecord) => boolean> = [];
      let pendingUpdate: RowRecord | null = null;
      let pendingDelete = false;
      let insertedRow: RowRecord | null = null;

      const applyFilters = () => (db[table] ?? []).filter((r) => filters.every((fn) => fn(r)));

      const chain = {
        select() {
          return chain;
        },
        eq(col: string, val: unknown) {
          filters.push((r) => r[col] === val);
          return chain;
        },
        neq(col: string, val: unknown) {
          filters.push((r) => r[col] !== val);
          return chain;
        },
        in(col: string, vals: unknown[]) {
          filters.push((r) => vals.includes(r[col]));
          return chain;
        },
        gte(col: string, val: string) {
          filters.push((r) => String(r[col] ?? '') >= val);
          return chain;
        },
        lte(col: string, val: string) {
          filters.push((r) => String(r[col] ?? '') <= val);
          return chain;
        },
        ilike(col: string, val: string) {
          filters.push((r) => String(r[col] ?? '').toLowerCase() === val.toLowerCase());
          return chain;
        },
        order() {
          return chain;
        },
        insert(payload: RowRecord | RowRecord[]) {
          const items = Array.isArray(payload) ? payload : [payload];
          if (!db[table]) db[table] = [];
          for (const item of items) {
            const newRow: RowRecord = {
              id:
                typeof item.id === 'string'
                  ? item.id
                  : `00000000-0000-4000-8000-${String(seq++).padStart(12, '0')}`,
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
              ...item,
            };
            db[table].push(newRow);
            insertedRow = newRow;
          }
          return chain;
        },
        update(patch: RowRecord) {
          pendingUpdate = patch;
          return chain;
        },
        delete() {
          pendingDelete = true;
          return chain;
        },
        maybeSingle: async () => {
          if (insertedRow) return { data: insertedRow, error: null };
          const rows = applyFilters();
          return { data: rows[0] ?? null, error: null };
        },
        single: async () => {
          if (insertedRow) return { data: insertedRow, error: null };
          if (pendingUpdate) {
            const rows = applyFilters();
            for (const r of rows) Object.assign(r, pendingUpdate);
            return { data: rows[0] ?? null, error: rows[0] ? null : { message: 'Not found' } };
          }
          const rows = applyFilters();
          return { data: rows[0] ?? null, error: rows[0] ? null : { message: 'Not found' } };
        },
        then(resolve: (val: { data: RowRecord[]; error: null }) => void) {
          const rows = applyFilters();
          if (pendingDelete) {
            const toRemove = new Set(rows);
            db[table] = (db[table] ?? []).filter((r) => !toRemove.has(r));
          } else if (pendingUpdate) {
            for (const r of rows) Object.assign(r, pendingUpdate);
          }
          resolve({ data: rows, error: null });
        },
      };
      return chain;
    },
  };

  return client as unknown as SupabaseClient & { db: Record<string, RowRecord[]> };
}

describe('Shuttle calculator and invoice line formatting', () => {
  it('calculates base + per-stop tariff with 100% driver payout for external route', () => {
    const res4Stops = calculateShuttleAmounts({
      basePrice: '2000.00',
      perStopPrice: '250.00',
      hasStops: true,
      stopsCount: 4,
      isInternal: false,
    });
    expect(res4Stops).toEqual({
      tariffAmount: '3000.00',
      clientAmount: '3000.00',
      driverAmount: '3000.00',
      billableStopsCount: 4,
    });

    const res3Stops = calculateShuttleAmounts({
      basePrice: '2000',
      perStopPrice: '250',
      hasStops: true,
      stopsCount: 3,
      isInternal: false,
    });
    expect(res3Stops.clientAmount).toBe('2750.00');
    expect(res3Stops.driverAmount).toBe('2750.00');
  });

  it('sets clientAmount=0.00 and driverAmount=1000.00 for internal company route without stops', () => {
    const resInternal = calculateShuttleAmounts({
      basePrice: '1000.00',
      perStopPrice: '0.00',
      hasStops: false,
      stopsCount: 5, // ignored because hasStops=false
      isInternal: true,
    });
    expect(resInternal).toEqual({
      tariffAmount: '1000.00',
      clientAmount: '0.00',
      driverAmount: '1000.00',
      billableStopsCount: 0,
    });
  });

  it('respects manual driverAmountOverride invariant when specified by admin', () => {
    const res = calculateShuttleAmounts({
      basePrice: '2000.00',
      perStopPrice: '250.00',
      hasStops: true,
      stopsCount: 2,
      isInternal: false,
      driverAmountOverride: '2800.50',
    });
    expect(res.clientAmount).toBe('2500.00');
    expect(res.driverAmount).toBe('2800.50');
  });

  it('formats route direction and ordered addresses (1..N) compactly for invoices', () => {
    const fromMine = formatShuttleRouteLine({
      originName: 'Пункт А',
      destinationName: 'Объект Б',
      directionType: 'from_destination',
      hasStops: true,
      stops: ['Улица 1', 'Улица 2', 'Улица 3', 'Улица 4'],
      isExtra: false,
    });
    expect(fromMine).toBe('Объект Б — Пункт А (1: Улица 1, 2: Улица 2, 3: Улица 3, 4: Улица 4)');

    const toMine = formatShuttleRouteLine({
      originName: 'Пункт А',
      destinationName: 'Объект Б',
      directionType: 'to_destination',
      hasStops: true,
      stops: ['Улица 4', 'Улица 3'],
      isExtra: true,
    });
    expect(toMine).toBe('Пункт А (1: Улица 4, 2: Улица 3) — Объект Б [Доп. рейс]');

    const reportText = buildFormattedShuttleReportText([
      {
        workDate: '2026-11-30',
        formattedLine: 'Объект Б — Пункт А (Адрес 1: Улица 1, Адрес 2: Улица 2)',
        amount: '3000.00',
      },
      { workDate: '2026-12-01', formattedLine: toMine, amount: '2500.00' },
    ]);
    expect(reportText).toContain('30.11.2026 Объект Б — Пункт А (1: Улица 1, 2: Улица 2)');
    expect(reportText).toContain('01.12.2026 Пункт А (1: Улица 4, 2: Улица 3)');
    expect(reportText).not.toContain('Адрес ');
    expect(reportText).not.toContain('3 000 ₽');
    expect(reportText).not.toContain('2 500 ₽');
    expect(reportText).toContain('ИТОГО: 5 500 ₽');
  });

  it('includes first stop in base tariff and charges subsequent stops at per_stop_price', () => {
    const common = {
      basePrice: '2000.00',
      perStopPrice: '300.00',
      hasStops: true,
      includedStopsCount: 1,
      isInternal: false,
    };

    expect(calculateShuttleAmounts({ ...common, stopsCount: 0 })).toMatchObject({
      tariffAmount: '2000.00',
      driverAmount: '2000.00',
      billableStopsCount: 0,
    });
    expect(calculateShuttleAmounts({ ...common, stopsCount: 1 })).toMatchObject({
      tariffAmount: '2000.00',
      driverAmount: '2000.00',
      billableStopsCount: 0,
    });
    expect(calculateShuttleAmounts({ ...common, stopsCount: 2 })).toMatchObject({
      tariffAmount: '2300.00',
      driverAmount: '2300.00',
      billableStopsCount: 1,
    });
    expect(calculateShuttleAmounts({ ...common, stopsCount: 4 })).toMatchObject({
      tariffAmount: '2900.00',
      driverAmount: '2900.00',
      billableStopsCount: 3,
    });
  });
});

describe('Shuttle service mutations, payroll sync, soft-delete and receivables', () => {
  const baseSeed = () => ({
    users: [
      { id: DRIVER_ID, name: 'Driver Test', default_organization_id: ORG_ID, is_active: true },
    ],
    counterparties: [{ id: CLIENT_ID, name: 'Client Corp', organization_id: ORG_ID }],
    transaction_categories: [
      { id: PAYROLL_CAT_ID, organization_id: ORG_ID, code: 'PAYROLL_DRIVER' },
    ],
    shuttle_routes: [
      {
        id: ROUTE_EXTERNAL_ID,
        organization_id: ORG_ID,
        name: 'Маршрут 1',
        origin_name: 'Город А',
        destination_name: 'Рудник Б',
        is_internal: false,
        counterparty_id: CLIENT_ID,
        base_price: '2000.00',
        per_stop_price: '250.00',
        included_stops_count: 0,
        has_stops: true,
        sort_order: 0,
        is_active: true,
      },
      {
        id: ROUTE_INTERNAL_ID,
        organization_id: ORG_ID,
        name: 'Маршрут 2',
        origin_name: 'Город А',
        destination_name: 'Пункт В',
        is_internal: true,
        counterparty_id: null,
        base_price: '1000.00',
        per_stop_price: '0.00',
        has_stops: false,
        sort_order: 1,
        is_active: true,
      },
    ],
    shuttle_logs: [],
    transactions: [],
    manual_receivables: [],
  });

  it('creates shuttle log, accrues 100% payroll transaction, and enforces idempotency', async () => {
    const sb = createInMemorySupabase(baseSeed());
    const idemKey = '99999999-9999-4999-8999-999999999999';

    const first = await createShuttleLog(sb, ORG_ID, ADMIN_ID, {
      driver_id: DRIVER_ID,
      route_id: ROUTE_EXTERNAL_ID,
      work_date: '2026-11-30',
      direction_type: 'from_destination',
      is_extra: false,
      stops: ['Точка 1', 'Точка 2', 'Точка 3', 'Точка 4'],
      idempotency_key: idemKey,
    });

    expect(first.isDuplicate).toBe(false);
    expect(first.log.client_amount).toBe('3000.00');
    expect(first.log.driver_amount).toBe('3000.00');
    expect(first.log.invoice_status).toBe('unbilled');
    expect(sb.db.transactions).toHaveLength(1);
    expect(sb.db.transactions?.[0]?.amount).toBe('3000.00');
    expect(sb.db.transactions?.[0]?.settlement_status).toBe('pending');
    expect(sb.db.transactions?.[0]?.lifecycle_status).toBe('approved');

    // Повторная отправка с тем же idempotency_key не создаёт дубль
    const second = await createShuttleLog(sb, ORG_ID, ADMIN_ID, {
      driver_id: DRIVER_ID,
      route_id: ROUTE_EXTERNAL_ID,
      work_date: '2026-11-30',
      direction_type: 'from_destination',
      is_extra: false,
      stops: ['Точка 1', 'Точка 2', 'Точка 3', 'Точка 4'],
      idempotency_key: idemKey,
    });
    expect(second.isDuplicate).toBe(true);
    expect(sb.db.transactions).toHaveLength(1);
    expect(sb.db.shuttle_logs).toHaveLength(1);
  });

  it('soft-cancels both shuttle_log and linked payroll transaction without physical DELETE', async () => {
    const sb = createInMemorySupabase(baseSeed());
    const created = await createShuttleLog(sb, ORG_ID, ADMIN_ID, {
      driver_id: DRIVER_ID,
      route_id: ROUTE_EXTERNAL_ID,
      work_date: '2026-12-01',
      direction_type: 'to_destination',
      is_extra: false,
      stops: ['Точка 1', 'Точка 2'],
      idempotency_key: 'aaaaaaaa-1111-4111-8111-111111111111',
    });

    await cancelShuttleLog(sb, ORG_ID, created.log.id, {
      cancelled_reason: 'Ошибочный ввод',
    });

    expect(sb.db.shuttle_logs?.[0]?.lifecycle_status).toBe('cancelled');
    expect(sb.db.transactions?.[0]?.lifecycle_status).toBe('cancelled');
    expect(sb.db.transactions?.[0]?.cancelled_reason).toBe('Ошибочный ввод');
  });

  it('bills external logs into manual_receivables and blocks billing internal or already-billed logs', async () => {
    const sb = createInMemorySupabase(baseSeed());

    const ext1 = await createShuttleLog(sb, ORG_ID, ADMIN_ID, {
      driver_id: DRIVER_ID,
      route_id: ROUTE_EXTERNAL_ID,
      work_date: '2026-11-30',
      direction_type: 'from_destination',
      is_extra: false,
      stops: ['А', 'Б', 'В', 'Г'],
      idempotency_key: 'bbbbbbbb-1111-4111-8111-111111111111',
    });

    const ext2 = await createShuttleLog(sb, ORG_ID, ADMIN_ID, {
      driver_id: DRIVER_ID,
      route_id: ROUTE_EXTERNAL_ID,
      work_date: '2026-12-01',
      direction_type: 'to_destination',
      is_extra: false,
      stops: ['А', 'Б', 'В'],
      idempotency_key: 'bbbbbbbb-2222-4222-8222-222222222222',
    });

    const internalRun = await createShuttleLog(sb, ORG_ID, ADMIN_ID, {
      driver_id: DRIVER_ID,
      route_id: ROUTE_INTERNAL_ID,
      work_date: '2026-12-02',
      direction_type: 'single',
      is_extra: false,
      stops: [],
      idempotency_key: 'bbbbbbbb-3333-4333-8333-333333333333',
    });

    expect(internalRun.log.invoice_status).toBe('not_billable');
    expect(internalRun.log.driver_amount).toBe('1000.00');

    // Попытка выставить внутренний рейс внешнему клиенту блокируется
    await expect(
      billShuttleLogsToReceivable(sb, ORG_ID, ADMIN_ID, {
        log_ids: [internalRun.log.id],
        counterparty_id: CLIENT_ID,
        invoice_date: '2026-12-03',
      }),
    ).rejects.toThrow(/Внутренние рейсы/);

    // Выставление внешних рейсов за период 30.11 - 01.12 (3000 + 2750 = 5750.00)
    const billed = await billShuttleLogsToReceivable(sb, ORG_ID, ADMIN_ID, {
      log_ids: [ext1.log.id, ext2.log.id],
      counterparty_id: CLIENT_ID,
      invoice_date: '2026-12-03',
    });

    expect(billed.total_amount).toBe('5750.00');
    expect(billed.billed_runs_count).toBe(2);
    expect(sb.db.manual_receivables).toHaveLength(1);
    expect(sb.db.manual_receivables?.[0]?.amount).toBe('5750.00');

    // Повторное выставление тех же рейсов блокируется
    await expect(
      billShuttleLogsToReceivable(sb, ORG_ID, ADMIN_ID, {
        log_ids: [ext1.log.id],
        counterparty_id: CLIENT_ID,
        invoice_date: '2026-12-03',
      }),
    ).rejects.toThrow(/уже включён/);

    // Изоляция тенанта: чужой organization_id не видит маршрут
    await expect(
      createShuttleLog(sb, OTHER_ORG_ID, ADMIN_ID, {
        driver_id: DRIVER_ID,
        route_id: ROUTE_EXTERNAL_ID,
        work_date: '2026-12-03',
        direction_type: 'to_destination',
        is_extra: false,
        stops: [],
        idempotency_key: 'cccccccc-1111-4111-8111-111111111111',
      }),
    ).rejects.toThrow();
  });

  it('unbills an unpaid receivable and unlocks all linked logs, while blocking settled receivables', async () => {
    const sb = createInMemorySupabase(baseSeed());

    const run1 = await createShuttleLog(sb, ORG_ID, ADMIN_ID, {
      driver_id: DRIVER_ID,
      route_id: ROUTE_EXTERNAL_ID,
      work_date: '2026-11-01',
      direction_type: 'to_destination',
      is_extra: false,
      stops: ['Точка 1', 'Точка 2'],
      idempotency_key: 'dddddddd-1111-4111-8111-111111111111',
    });

    const run2 = await createShuttleLog(sb, ORG_ID, ADMIN_ID, {
      driver_id: DRIVER_ID,
      route_id: ROUTE_EXTERNAL_ID,
      work_date: '2026-11-02',
      direction_type: 'from_destination',
      is_extra: false,
      stops: ['Точка 2', 'Точка 1'],
      idempotency_key: 'dddddddd-2222-4222-8222-222222222222',
    });

    const billed = await billShuttleLogsToReceivable(sb, ORG_ID, ADMIN_ID, {
      log_ids: [run1.log.id, run2.log.id],
      counterparty_id: CLIENT_ID,
      invoice_date: '2026-11-03',
    });

    expect(sb.db.manual_receivables).toHaveLength(1);

    // Если долг уже погашен, отзыв блокируется
    if (sb.db.manual_receivables?.[0]) {
      sb.db.manual_receivables[0].settled = true;
    }
    await expect(unbillShuttleLog(sb, ORG_ID, run1.log.id)).rejects.toThrow(/уже погашен/);

    // Возвращаем settled = false и отзываем счёт
    if (sb.db.manual_receivables?.[0]) {
      sb.db.manual_receivables[0].settled = false;
    }
    const unbillRes = await unbillShuttleLog(sb, ORG_ID, run1.log.id);
    expect(unbillRes.deleted_receivable_id).toBe(billed.receivable_id);
    expect(unbillRes.unbilled_count).toBe(2);
    expect(sb.db.manual_receivables).toHaveLength(0);
    expect(sb.db.shuttle_logs?.every((r) => r.invoice_status === 'unbilled')).toBe(true);
    expect(sb.db.shuttle_logs?.every((r) => r.receivable_id === null)).toBe(true);
  });

  it('bulk cancels a period including unpaid billed logs and skips payroll-settled logs', async () => {
    const sb = createInMemorySupabase(baseSeed());

    const runNov1 = await createShuttleLog(sb, ORG_ID, ADMIN_ID, {
      driver_id: DRIVER_ID,
      route_id: ROUTE_EXTERNAL_ID,
      work_date: '2026-11-01',
      direction_type: 'to_destination',
      is_extra: false,
      stops: ['А'],
      idempotency_key: 'eeeeeeee-1111-4111-8111-111111111111',
    });

    const runNov2 = await createShuttleLog(sb, ORG_ID, ADMIN_ID, {
      driver_id: DRIVER_ID,
      route_id: ROUTE_INTERNAL_ID,
      work_date: '2026-11-02',
      direction_type: 'single',
      is_extra: false,
      stops: [],
      idempotency_key: 'eeeeeeee-2222-4222-8222-222222222222',
    });

    await billShuttleLogsToReceivable(sb, ORG_ID, ADMIN_ID, {
      log_ids: [runNov1.log.id],
      counterparty_id: CLIENT_ID,
      invoice_date: '2026-11-03',
    });

    // Помечаем ЗП по runNov2 как уже выплаченную
    const tx2 = sb.db.transactions?.find((t) => t.id === runNov2.log.payroll_transaction_id);
    if (tx2) tx2.settlement_status = 'completed';

    const bulkRes = await bulkCancelShuttleLogs(sb, ORG_ID, {
      driver_id: DRIVER_ID,
      date_from: '2026-11-01',
      date_to: '2026-11-30',
      include_billed: true,
      cancelled_reason: 'Ошибочно заполнен ноябрь',
    });

    expect(bulkRes.unbilled_receivables_count).toBe(1);
    expect(bulkRes.cancelled_count).toBe(1);
    expect(bulkRes.skipped_count).toBe(1);
    expect(sb.db.manual_receivables).toHaveLength(0);
    expect(sb.db.shuttle_logs?.find((r) => r.id === runNov1.log.id)?.lifecycle_status).toBe(
      'cancelled',
    );
    expect(sb.db.shuttle_logs?.find((r) => r.id === runNov2.log.id)?.lifecycle_status).toBe(
      'approved',
    );
  });
});
