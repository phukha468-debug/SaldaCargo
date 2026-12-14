import { describe, expect, it } from 'vitest';
import {
  calculateCombinedGarageTotals,
  renderCombinedGarageOrderHtml,
  type CombinedGarageOrderItem,
  type CombinedGaragePrintSettings,
} from '../documents/garageCombinedOrderPrint';

const SETTINGS: CombinedGaragePrintSettings = {
  hourlyRate: 2000,
  hourlyRateOwn: 1600,
  companyName: 'СТО СалдаКарго',
  companyAddress: 'г. Верхняя Салда',
  companyPhone: '+7 (999) 000-00-00',
};

function makeOrder(overrides: Partial<CombinedGarageOrderItem>): CombinedGarageOrderItem {
  return {
    id: '00000000-0000-0000-0000-000000000001',
    order_number: 171,
    created_at: '2026-12-14T08:00:00.000Z',
    machine_type: 'client',
    problem_description: null,
    admin_note: null,
    mechanic_note: null,
    odometer_start: null,
    odometer_end: null,
    client_name: 'Максимов Андрей',
    client_phone: '+7 900 111-22-33',
    client_vehicle_brand: 'Газель',
    client_vehicle_model: 'Бизнес',
    client_vehicle_reg: 'А000АА96',
    asset: null,
    mechanic: { name: 'Шайдулин' },
    second_mechanic: null,
    works: [],
    parts: [],
    ...overrides,
  };
}

describe('calculateCombinedGarageTotals', () => {
  it('sums active works and parts across multiple orders and excludes cancelled works', () => {
    const orders: CombinedGarageOrderItem[] = [
      makeOrder({
        order_number: 171,
        works: [
          {
            id: 'w1',
            status: 'completed',
            quantity: 1,
            norm_minutes: 120,
            actual_minutes: 120,
            price_client: '67200.00',
            work_description: null,
            custom_work_name: 'Установка бензобака',
            work_catalog: null,
          },
          {
            id: 'w-cancelled',
            status: 'cancelled',
            quantity: 1,
            norm_minutes: 60,
            actual_minutes: 60,
            price_client: '9999.00',
            work_description: null,
            custom_work_name: 'Отменённая работа',
            work_catalog: null,
          },
        ],
      }),
      makeOrder({
        order_number: 198,
        works: [
          {
            id: 'w2',
            status: 'completed',
            quantity: 1,
            norm_minutes: 60,
            actual_minutes: 60,
            price_client: '8000.00',
            work_description: null,
            custom_work_name: 'Замена сцепления',
            work_catalog: null,
          },
        ],
        parts: [
          {
            id: 'p1',
            quantity: 2,
            unit_price: '500.00',
            client_price: '750.50',
            custom_part_name: 'Хомут глушителя',
            unit: 'шт',
            part: null,
          },
        ],
      }),
    ];

    const totals = calculateCombinedGarageTotals(orders);

    expect(totals.activeWorksCount).toBe(2);
    expect(totals.partsCount).toBe(1);
    expect(totals.worksTotal).toBe(75200);
    expect(totals.partsTotal).toBe(1501);
    expect(totals.grandTotal).toBe(76701);
  });
});

describe('renderCombinedGarageOrderHtml', () => {
  it('renders combined works act sorted by order_number with overrides and mechanics', () => {
    const orders: CombinedGarageOrderItem[] = [
      makeOrder({
        order_number: 200,
        created_at: '2026-12-14T10:00:00.000Z',
        mechanic: null,
        works: [
          {
            id: 'w200',
            status: 'completed',
            quantity: 1,
            norm_minutes: 300,
            actual_minutes: 300,
            price_client: '10000.00',
            work_description: 'Подключение электрики',
            custom_work_name: 'Электрика',
            work_catalog: null,
          },
        ],
      }),
      makeOrder({
        order_number: 199,
        created_at: '2026-12-13T10:00:00.000Z',
        mechanic: { name: 'Сучков' },
        works: [
          {
            id: 'w199',
            status: 'completed',
            quantity: 1,
            norm_minutes: 600,
            actual_minutes: 600,
            price_client: '20000.00',
            work_description: null,
            custom_work_name: 'Замена панели',
            work_catalog: null,
          },
        ],
      }),
    ];

    const html = renderCombinedGarageOrderHtml({
      orders,
      doc: 'works',
      settings: SETTINGS,
      overrides: {
        clientName: 'Максимов Андрей',
        vehicle: 'Газель Бизнес',
      },
    });

    expect(html).toContain('СВОДНЫЙ АКТ ВЫПОЛНЕННЫХ РАБОТ');
    expect(html).toContain('НЗ-199, НЗ-200');
    expect(html).toContain('Максимов Андрей');
    expect(html).toContain('Газель Бизнес');
    expect(html).toContain('Сучков');
    expect(html).toContain('30\u00A0000 ₽');
    expect(html.indexOf('НЗ-199')).toBeLessThan(html.indexOf('НЗ-200'));
  });

  it('escapes HTML in user-provided strings to prevent XSS', () => {
    const html = renderCombinedGarageOrderHtml({
      orders: [
        makeOrder({
          client_name: '<script>alert(1)</script>',
          works: [
            {
              id: 'w1',
              status: 'completed',
              quantity: 1,
              norm_minutes: 60,
              actual_minutes: 60,
              price_client: '1000',
              work_description: '<img src=x onerror=alert(2)>',
              custom_work_name: '<b>Work</b>',
              work_catalog: null,
            },
          ],
        }),
      ],
      doc: 'works',
      settings: SETTINGS,
    });

    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;b&gt;Work&lt;/b&gt;');
  });

  it('supports agreement and parts document modes', () => {
    const order = makeOrder({
      parts: [
        {
          id: 'p1',
          quantity: 1,
          unit_price: '1200',
          client_price: null,
          custom_part_name: 'Фильтр масляный',
          unit: 'шт',
          part: null,
        },
      ],
    });

    const agreementHtml = renderCombinedGarageOrderHtml({
      orders: [order],
      doc: 'agreement',
      settings: SETTINGS,
    });
    expect(agreementHtml).toContain('СВОДНЫЙ ЗАКАЗ-НАРЯД НА СОГЛАСОВАНИЕ');
    expect(agreementHtml).toContain('Фильтр масляный');

    const partsHtml = renderCombinedGarageOrderHtml({
      orders: [order],
      doc: 'parts',
      settings: SETTINGS,
    });
    expect(partsHtml).toContain('СВОДНЫЙ ПЕРЕЧЕНЬ ЗАПЧАСТЕЙ');
    expect(partsHtml).toContain('1\u00A0200 ₽');
  });

  it('strips internal [ORDER_DATES:...] service tags from mechanic notes and hides empty note box', () => {
    const html = renderCombinedGarageOrderHtml({
      orders: [
        makeOrder({
          order_number: 198,
          mechanic_note:
            '[ORDER_DATES:{"started_at":"2026-12-13T08:00:00.000Z","completed_at":"2026-12-13T17:00:00.000Z"}]',
        }),
        makeOrder({
          order_number: 199,
          mechanic_note:
            'Проверить уровень масла [ORDER_DATES:{"started_at":"2026-12-13T08:00:00.000Z"}]',
        }),
      ],
      doc: 'works',
      settings: SETTINGS,
    });

    expect(html).not.toContain('ORDER_DATES');
    expect(html).toContain('Проверить уровень масла');
    expect(html).not.toContain('НЗ-198</span></div>');

    const htmlOnlyTag = renderCombinedGarageOrderHtml({
      orders: [
        makeOrder({
          order_number: 198,
          mechanic_note: '[ORDER_DATES:{"started_at":"2026-12-13T08:00:00.000Z"}]',
        }),
      ],
      doc: 'works',
      settings: SETTINGS,
    });

    expect(htmlOnlyTag).not.toContain('Детали выполнения (заметки мастера):');
  });
});
