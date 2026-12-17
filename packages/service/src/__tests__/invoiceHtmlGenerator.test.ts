import { describe, it, expect } from 'vitest';
import {
  buildDefaultInvoiceDescription,
  extractDriverSurname,
  formatInvoiceAmountInWords,
  formatInvoiceDateRu,
  formatInvoiceMoneyRu,
  generateInvoiceHtml,
} from '../documents/invoiceHtmlGenerator';

describe('invoiceHtmlGenerator', () => {
  it('formats ISO date to DD.MM.YYYY', () => {
    expect(formatInvoiceDateRu('2026-12-08')).toBe('08.12.2026');
    expect(formatInvoiceDateRu('2026-12-08T10:15:00Z')).toBe('08.12.2026');
  });

  it('formats money strings with space thousands separator and comma decimals', () => {
    expect(formatInvoiceMoneyRu('25000.00')).toBe('25 000,00');
    expect(formatInvoiceMoneyRu('17500.50')).toBe('17 500,50');
    expect(formatInvoiceMoneyRu('1234567.89')).toBe('1 234 567,89');
  });

  it('formats amount in words with 00 копеек and Без НДС.', () => {
    expect(formatInvoiceAmountInWords('25000.00', 'Без НДС.')).toBe(
      'Двадцать пять тысяч рублей 00 копеек. Без НДС.',
    );
    expect(formatInvoiceAmountInWords('1000.50', 'Без НДС')).toBe(
      'Одна тысяча рублей 50 копеек. Без НДС.',
    );
  });

  it('extracts driver surname cleanly', () => {
    expect(extractDriverSurname('Насртдинов В.А.')).toBe('Насртдинов');
    expect(extractDriverSurname('  Иванов Иван Иванович ')).toBe('Иванов');
    expect(extractDriverSurname(null)).toBe('');
  });

  it('builds default invoice description without extra punctuation', () => {
    expect(
      buildDefaultInvoiceDescription({
        routeText: 'г.Екатеринбург-В.Салда',
        waybillNumber: '272,273',
        vehicleBrand: 'ГАЗ 331061 (Валдай)',
        vehicleRegNumber: 'О 188 ТА 196',
        driverName: 'Насртдинов В.А.',
        contractNumber: '10676',
      }),
    ).toBe(
      'Транспортные услуги по маршруту г.Екатеринбург-В.Салда. ТН №272,273, а/м Валдай №О 188 ТА 196, вод. Насртдинов. Договор №10676',
    );

    expect(
      buildDefaultInvoiceDescription({
        routeText: 'Погрузка → Салда',
      }),
    ).toBe('Транспортные услуги по маршруту Погрузка → Салда.');
  });

  it('renders printable A4 HTML invoice with escaped content and totals', () => {
    const html = generateInvoiceHtml({
      invoiceNumber: '170',
      invoiceDate: '2026-12-08',
      seller: {
        name: 'ИП Тестовый <Продавец>',
        address: '620000, г. Город, ул. Тестовая, 1',
        inn: '660000000001',
        bankAccount: '40802810000000000001',
        corrAccount: '30101810000000000001',
        bik: '046577674',
        bankName: 'ТЕСТОВЫЙ БАНК',
      },
      buyer: {
        name: 'ПАО "Тестовый Покупатель"',
        address: '620000, г. Город, ул. Покупателя, 2',
        inn: '6600000002',
        bankAccount: '40702810000000000002',
        corrAccount: '30101810000000000001',
        bik: '046577674',
        bankName: 'ТЕСТОВЫЙ БАНК',
      },
      items: [
        {
          description: 'Транспортные услуги по маршруту А - Б',
          unit: '',
          quantity: 1,
          unitPrice: '25000.00',
          amount: '25000.00',
        },
      ],
      vatLabel: 'Без НДС.',
    });

    expect(html).toContain('Счет № 170 от 08.12.2026');
    expect(html).toContain('ИП Тестовый &lt;Продавец&gt;');
    expect(html).toContain('ПАО &quot;Тестовый Покупатель&quot;');
    expect(html).toContain('25 000,00');
    expect(html).toContain('Сумма прописью: Двадцать пять тысяч рублей 00 копеек. Без НДС.');
    expect(html).toContain('Руководитель предприятия');
    expect(html).toContain('Бухгалтер');
    expect(html).toContain('Страница № 1');
  });
});
