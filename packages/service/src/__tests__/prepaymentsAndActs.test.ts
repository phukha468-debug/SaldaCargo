import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import {
  calculatePrepaymentBalance,
  computeActTotalMoney,
  createCounterpartyPrepayment,
  createServiceAct,
  formatActDateLongRu,
  generateServiceActHtml,
  getCombinedServiceActPrintPayload,
  patchServiceAct,
  rublesInWords,
  suggestNextActNumber,
} from '../index';

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_ORG_ID = '22222222-2222-4222-8222-222222222222';
const CP_ID = '33333333-3333-4333-8333-333333333333';
const USER_ID = '44444444-4444-4444-8444-444444444444';
const TRIP_ORDER_ID = '55555555-5555-4555-8555-555555555555';

interface MockDbState {
  counterparties: Array<{ id: string; organization_id: string; name: string }>;
  prepayments: Array<Record<string, unknown>>;
  acts: Array<Record<string, unknown>>;
  presets: Array<Record<string, unknown>>;
  tripOrders: Array<Record<string, unknown>>;
  transactionsInserted: number;
}

function createInMemorySupabase(state: MockDbState): SupabaseClient {
  const client = {
    from(table: string) {
      const filters: Array<(row: Record<string, unknown>) => boolean> = [];
      let pendingInsert: Record<string, unknown> | null = null;
      let pendingUpdate: Record<string, unknown> | null = null;

      const getTableRows = (): Array<Record<string, unknown>> => {
        if (table === 'counterparties') return state.counterparties;
        if (table === 'counterparty_prepayments') return state.prepayments;
        if (table === 'service_acts') return state.acts;
        if (table === 'counterparty_service_presets') return state.presets;
        if (table === 'trip_orders') return state.tripOrders;
        if (table === 'transactions') {
          state.transactionsInserted += 1;
          return [];
        }
        return [];
      };

      const applyUpdate = () => {
        if (!pendingUpdate) return { data: null, error: null };
        const rows = getTableRows();
        let updatedRow: Record<string, unknown> | null = null;
        for (const r of rows) {
          if (filters.every((fn) => fn(r))) {
            Object.assign(r, pendingUpdate);
            updatedRow = r;
          }
        }
        return { data: updatedRow, error: null };
      };

      const builder = {
        select() {
          return builder;
        },
        eq(col: string, val: unknown) {
          filters.push((r) => r[col] === val);
          return builder;
        },
        neq(col: string, val: unknown) {
          filters.push((r) => r[col] !== val);
          return builder;
        },
        in(col: string, vals: unknown[]) {
          filters.push((r) => vals.includes(r[col]));
          return builder;
        },
        order() {
          return builder;
        },
        contains() {
          return builder;
        },
        limit() {
          return builder;
        },
        insert(payload: Record<string, unknown>) {
          if (table === 'transactions') {
            state.transactionsInserted += 1;
          }
          pendingInsert = {
            id: `id-${Math.random().toString(36).slice(2, 10)}`,
            created_at: '2026-12-12T08:00:00.000Z',
            updated_at: '2026-12-12T08:00:00.000Z',
            ...payload,
          };
          getTableRows().push(pendingInsert);
          return builder;
        },
        update(payload: Record<string, unknown>) {
          pendingUpdate = payload;
          return builder;
        },
        async maybeSingle() {
          if (pendingInsert) return { data: pendingInsert, error: null };
          if (pendingUpdate) return applyUpdate();
          const found = getTableRows().find((r) => filters.every((fn) => fn(r))) ?? null;
          return { data: found, error: null };
        },
        async single() {
          if (pendingInsert) return { data: pendingInsert, error: null };
          if (pendingUpdate) return applyUpdate();
          const found = getTableRows().find((r) => filters.every((fn) => fn(r))) ?? null;
          return { data: found, error: found ? null : { message: 'Not found' } };
        },
        then(resolve: (val: { data: unknown; error: null }) => void) {
          if (pendingUpdate) {
            resolve(applyUpdate());
            return;
          }
          if (pendingInsert) {
            resolve({ data: pendingInsert, error: null });
            return;
          }
          const matched = getTableRows().filter((r) => filters.every((fn) => fn(r)));
          resolve({ data: matched, error: null });
        },
      };

      return builder;
    },
  };

  return client as unknown as SupabaseClient;
}

describe('Prepayments, deduction acts (1 trip = 1 Act & Act without trip) and print template', () => {
  it('calculates dynamic prepayment balance strictly in kopeks (exact real case 102000 -> 19650)', () => {
    const res = calculatePrepaymentBalance(
      ['102000.00'],
      ['13000.00', '13000.00', '24000.00', '23600.00', '5750.00', '3000.00'],
    );

    expect(res.total_prepaid).toBe('102000.00');
    expect(res.total_acts_amount).toBe('82350.00');
    expect(res.remaining_balance).toBe('19650.00');
    expect(res.used_percent).toBe(81);
  });

  it('supports negative remaining balance when acts exceed prepayment', () => {
    const res = calculatePrepaymentBalance(['10000.00'], ['13000.00']);
    expect(res.remaining_balance).toBe('-3000.00');
    expect(res.used_percent).toBe(100);
    expect(computeActTotalMoney('2750.00', 2)).toBe('5500.00');
  });

  it('converts amounts to Russian words accurately for Act print view', () => {
    expect(rublesInWords('13000.00')).toBe('Тринадцать тысяч рублей');
    expect(rublesInWords('24000.00')).toBe('Двадцать четыре тысячи рублей');
    expect(rublesInWords('23600.00')).toBe('Двадцать три тысячи шестьсот рублей');
    expect(rublesInWords('5750.00')).toBe('Пять тысяч семьсот пятьдесят рублей');
    expect(rublesInWords('1001.05')).toBe('Одна тысяча один рубль 05 копеек');
    expect(rublesInWords('2002.21')).toBe('Две тысячи два рубля 21 копейка');
    expect(formatActDateLongRu('2026-12-11')).toBe('11 декабря 2026 г.');
  });

  it('suggests sequential next Act number across organization acts', () => {
    expect(suggestNextActNumber([])).toBe('1');
    expect(suggestNextActNumber(['18', '19', '21'])).toBe('22');
    expect(suggestNextActNumber(['АКТ-05', '12'])).toBe('13');
  });

  it('enforces 1 trip = 1 Act without creating duplicate bank income transaction, and rolls back on cancel', async () => {
    const state: MockDbState = {
      counterparties: [{ id: CP_ID, organization_id: ORG_ID, name: 'ООО Заказчик' }],
      prepayments: [],
      acts: [],
      presets: [],
      tripOrders: [
        {
          id: TRIP_ORDER_ID,
          organization_id: ORG_ID,
          counterparty_id: CP_ID,
          amount: '3000.00',
          settlement_status: 'pending',
          lifecycle_status: 'approved',
          invoice_status: 'unbilled',
          invoice_number: null,
        },
      ],
      transactionsInserted: 0,
    };

    const supabase = createInMemorySupabase(state);

    // 1. Вносим предоплату (идемпотентно)
    const idempPrep = '66666666-6666-4666-8666-666666666666';
    const prep1 = await createCounterpartyPrepayment(supabase, ORG_ID, USER_ID, {
      counterparty_id: CP_ID,
      amount: '102000',
      received_date: '2026-12-10',
      document_ref: 'Счёт №14',
      idempotency_key: idempPrep,
    });
    expect(prep1.isDuplicate).toBe(false);
    expect(prep1.prepayment.amount).toBe('102000.00');

    const prepDup = await createCounterpartyPrepayment(supabase, ORG_ID, USER_ID, {
      counterparty_id: CP_ID,
      amount: '102000',
      received_date: '2026-12-10',
      idempotency_key: idempPrep,
    });
    expect(prepDup.isDuplicate).toBe(true);
    expect(state.prepayments).toHaveLength(1);

    // 2. Выпускаем Акт по рейсу (1 рейс = 1 Акт)
    const actRes = await createServiceAct(supabase, ORG_ID, USER_ID, {
      counterparty_id: CP_ID,
      act_number: '23',
      act_date: '2026-12-12',
      service_title: 'Транспортные услуги по маршруту В.Салда - Рудник',
      quantity: 1,
      unit: 'Рейс',
      vat_label: 'Без НДС',
      unit_price: '3000.00',
      trip_order_id: TRIP_ORDER_ID,
      idempotency_key: '77777777-7777-4777-8777-777777777777',
    });

    expect(actRes.act.total_amount).toBe('3000.00');
    expect(state.transactionsInserted).toBe(0); // КРИТИЧНО: нет повторной доходной транзакции в банк!
    expect(state.tripOrders[0]?.settlement_status).toBe('completed');
    expect(state.tripOrders[0]?.invoice_status).toBe('paid');
    expect(state.tripOrders[0]?.invoice_number).toBe('Акт №23');

    // Повторный выпуск второго Акта на тот же рейс запрещён (1 рейс = 1 Акт)
    await expect(
      createServiceAct(supabase, ORG_ID, USER_ID, {
        counterparty_id: CP_ID,
        act_number: '24',
        act_date: '2026-12-12',
        service_title: 'Дубль',
        quantity: 1,
        unit: 'Рейс',
        vat_label: 'Без НДС',
        unit_price: '3000.00',
        trip_order_id: TRIP_ORDER_ID,
        idempotency_key: '88888888-8888-4888-8888-888888888888',
      }),
    ).rejects.toThrow(/уже выпущен Акт №23/);

    // 3. Выпускаем Акт БЕЗ рейса + сохранение шаблона маршрута
    const standaloneRes = await createServiceAct(supabase, ORG_ID, USER_ID, {
      counterparty_id: CP_ID,
      act_number: '24',
      act_date: '2026-12-12',
      service_title: 'Транспортные услуги по маршруту Екатеринбург - Рудник',
      quantity: 1,
      unit: 'Рейс',
      vat_label: 'Без НДС',
      unit_price: '13000',
      trip_order_id: null,
      save_as_preset: true,
      idempotency_key: '99999999-9999-4999-8999-999999999999',
    });
    expect(standaloneRes.act.trip_order_id).toBeNull();
    expect(standaloneRes.act.total_amount).toBe('13000.00');
    expect(state.presets).toHaveLength(1);

    // 4. Изоляция чужой организации (Multi-tenancy)
    await expect(
      createServiceAct(supabase, OTHER_ORG_ID, USER_ID, {
        counterparty_id: CP_ID,
        act_number: '1',
        act_date: '2026-12-12',
        service_title: 'Чужой тенант',
        quantity: 1,
        unit: 'Рейс',
        vat_label: 'Без НДС',
        unit_price: '1000',
        idempotency_key: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      }),
    ).rejects.toThrow(/не найден в вашей организации/);

    // 5. Soft-delete Акта по рейсу возвращает рейс обратно в Дебиторку (pending)
    const cancelRes = await patchServiceAct(supabase, ORG_ID, actRes.act.id, {
      action: 'cancel',
      cancelled_reason: 'Ошибочный выпуск',
    });
    expect(cancelRes.cancelled).toBe(true);
    expect(state.tripOrders[0]?.settlement_status).toBe('pending');
    expect(state.tripOrders[0]?.invoice_status).toBe('unbilled');
  });

  it('renders clean A4 HTML document with escaped party requisites and no external ad watermark', () => {
    const html = generateServiceActHtml({
      actNumber: '18',
      actDate: '2026-12-11',
      executor: {
        name: 'ИП ТЕСТОВ ТЕСТ ТЕСТОВИЧ',
        inn: '660000000000',
        legalAddress: 'Г. ЕКАТЕРИНБУРГ, УЛ. ПРИМЕРНАЯ, Д. 1',
        phone: '+7 900 000 00 00',
        brandTitle: 'ГРУЗОПЕРЕВОЗКИ',
      },
      customer: {
        name: 'ООО "ЗАКАЗЧИК <ТЕСТ>"',
        inn: '7800000000',
        kpp: '780101001',
        legalAddress: 'Г. САНКТ-ПЕТЕРБУРГ, ПР-КТ ТЕСТОВЫЙ, Д. 10',
      },
      serviceTitle: 'Транспортные услуги по маршруту А - Б',
      quantity: 1,
      unit: 'Рейс',
      vatLabel: 'Без НДС',
      unitPrice: '13000.00',
      totalAmount: '13000.00',
    });

    expect(html).toContain('Акт № 18 от 11 декабря 2026 г.');
    expect(html).toContain('Тринадцать тысяч рублей');
    expect(html).toContain('ООО &quot;ЗАКАЗЧИК &lt;ТЕСТ&gt;&quot;');
    expect(html).toContain('ГРУЗОПЕРЕВОЗКИ');
    expect(html).toContain('+7 900 000 00 00');
    expect(html).toContain('class="brand-van-svg"');
    expect(html).toContain('print-color-adjust: exact');
    expect(html).not.toContain('business.tbank.ru');
  });

  it('renders multi-row combined A4 HTML document with summed total in words', () => {
    const html = generateServiceActHtml({
      actNumber: '22, 23',
      actDate: '2026-12-16',
      executor: {
        name: 'ИП ТЕСТОВ',
        inn: '660000000000',
        brandTitle: 'ГРУЗОПЕРЕВОЗКИ',
      },
      customer: {
        name: 'ООО "СтройСтальПроект"',
        inn: '7805747616',
      },
      serviceTitle: 'Первая строка',
      quantity: 1,
      unit: 'Рейс',
      vatLabel: 'Без НДС',
      unitPrice: '8750.00',
      totalAmount: '25750.00',
      items: [
        {
          serviceTitle: 'Екатеринбург-верхняя салда',
          quantity: 1,
          unit: 'Рейс',
          vatLabel: 'Без НДС',
          unitPrice: '17000.00',
          totalAmount: '17000.00',
        },
        {
          serviceTitle: 'Транспортные услуги по маршруту (Кабель со стройки 3к и грузчики)',
          quantity: 1,
          unit: 'Рейс',
          vatLabel: 'Без НДС',
          unitPrice: '8750.00',
          totalAmount: '8750.00',
        },
      ],
    });

    expect(html).toContain('Акт № 22, 23 от 16 декабря 2026 г.');
    expect(html).toContain('<td class="col-num">1</td>');
    expect(html).toContain('<td class="col-num">2</td>');
    expect(html).toContain('Екатеринбург-верхняя салда');
    expect(html).toContain('Кабель со стройки 3к и грузчики');
    expect(html).toContain('25\u00a0750,00');
    expect(html).toContain('Двадцать пять тысяч семьсот пятьдесят рублей');
  });

  it('builds combined print payload for same counterparty and rejects mixed counterparties', async () => {
    const OTHER_CP_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const state: MockDbState = {
      counterparties: [
        { id: CP_ID, organization_id: ORG_ID, name: 'ООО Клиент 1' },
        { id: OTHER_CP_ID, organization_id: ORG_ID, name: 'ООО Клиент 2' },
      ],
      prepayments: [],
      acts: [
        {
          id: 'act-2',
          organization_id: ORG_ID,
          counterparty_id: CP_ID,
          legal_entity_id: null,
          act_number: '23',
          act_date: '2026-12-16',
          service_title: 'Услуга 2',
          quantity: 1,
          unit: 'Рейс',
          vat_label: 'Без НДС',
          unit_price: '8750.00',
          total_amount: '8750.00',
          trip_order_id: null,
          manual_receivable_id: null,
          notes: null,
          lifecycle_status: 'approved',
          created_at: '2026-12-16T10:00:00.000Z',
        },
        {
          id: 'act-1',
          organization_id: ORG_ID,
          counterparty_id: CP_ID,
          legal_entity_id: null,
          act_number: '22',
          act_date: '2026-12-15',
          service_title: 'Услуга 1',
          quantity: 1,
          unit: 'Рейс',
          vat_label: 'Без НДС',
          unit_price: '17000.00',
          total_amount: '17000.00',
          trip_order_id: null,
          manual_receivable_id: null,
          notes: null,
          lifecycle_status: 'approved',
          created_at: '2026-12-15T10:00:00.000Z',
        },
        {
          id: 'act-other-cp',
          organization_id: ORG_ID,
          counterparty_id: OTHER_CP_ID,
          legal_entity_id: null,
          act_number: '24',
          act_date: '2026-12-16',
          service_title: 'Чужой клиент',
          quantity: 1,
          unit: 'Рейс',
          vat_label: 'Без НДС',
          unit_price: '4000.00',
          total_amount: '4000.00',
          trip_order_id: null,
          manual_receivable_id: null,
          notes: null,
          lifecycle_status: 'approved',
          created_at: '2026-12-16T11:00:00.000Z',
        },
      ],
      presets: [],
      tripOrders: [],
      transactionsInserted: 0,
    };
    const supabase = createInMemorySupabase(state);

    const payload = await getCombinedServiceActPrintPayload(supabase, ORG_ID, ['act-2', 'act-1'], {
      actNumber: '22-23',
      actDate: '2026-12-16',
    });

    expect(payload.actNumber).toBe('22-23');
    expect(payload.actDate).toBe('2026-12-16');
    expect(payload.totalAmount).toBe('25750.00');
    expect(payload.items).toHaveLength(2);
    // Хронологический порядок: сначала 2026-12-15 (act-1), потом 2026-12-16 (act-2)
    expect(payload.items?.[0]?.serviceTitle).toBe('Услуга 1');
    expect(payload.items?.[1]?.serviceTitle).toBe('Услуга 2');

    // Нельзя смешивать акты разных контрагентов
    await expect(
      getCombinedServiceActPrintPayload(supabase, ORG_ID, ['act-1', 'act-other-cp']),
    ).rejects.toThrow(/одного контрагента/);

    // Изоляция чужой организации
    await expect(
      getCombinedServiceActPrintPayload(supabase, OTHER_ORG_ID, ['act-1', 'act-2']),
    ).rejects.toThrow(/не найдены/);
  });
});
