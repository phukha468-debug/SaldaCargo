import { describe, expect, it } from 'vitest';
import {
  calculateExpeditorMargin,
  calculateVatIncluded,
  createExpeditorOrderSchema,
  formatMoneyString,
  getDefaultPaymentTerms,
  mapCounterpartyToCarrierFields,
  mapCounterpartyToClientFields,
  postExpeditorOrderSchema,
  unpostExpeditorOrderSchema,
  updateExpeditorOrderSchema,
} from '../schemas';

describe('ati-expeditor schemas and helpers', () => {
  it('validates a B2B legal-entity order with carrier from CRM', () => {
    const parsed = createExpeditorOrderSchema.safeParse({
      order_number: '№ 2 от 24.12.2026',
      client_type: 'legal',
      client_id: '11111111-1111-4111-8111-111111111111',
      client_name: 'ООО «Геостройиндустрия»',
      client_inn: '6600000001',
      client_kpp: '660001001',
      client_ogrn: '1026600000001',
      client_legal_address: 'Свердловская обл., г. Верхняя Салда',
      carrier_id: '22222222-2222-4222-8222-222222222222',
      carrier_name: 'Автоэвакуатор',
      carrier_inn: '6600000002',
      pickup_address: 'Шайтанка',
      delivery_address: 'Екатеринбург',
      total_client_price: 30000,
      carrier_freight_price: 27000,
      payment_scheme: 'full_postpay',
    });

    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.client_type).toBe('legal');
      expect(parsed.data.payment_scheme).toBe('full_postpay');
      expect(parsed.data.carrier_id).toBe('22222222-2222-4222-8222-222222222222');
      expect(
        calculateExpeditorMargin(parsed.data.total_client_price, parsed.data.carrier_freight_price),
      ).toBe(3000);
    }
  });

  it('rejects negative prices and missing client_name or route', () => {
    const badPrice = createExpeditorOrderSchema.safeParse({
      client_name: 'ООО Тест',
      pickup_address: 'А',
      delivery_address: 'Б',
      total_client_price: -100,
    });
    expect(badPrice.success).toBe(false);

    const missingRoute = createExpeditorOrderSchema.safeParse({
      client_name: 'ООО Тест',
      pickup_address: '',
      delivery_address: 'Б',
    });
    expect(missingRoute.success).toBe(false);
  });

  it('rejects unknown keys on PATCH updates (strict schema)', () => {
    expect(
      updateExpeditorOrderSchema.safeParse({
        stage: 3,
        client_inn: '6600000001',
      }).success,
    ).toBe(true);

    expect(
      updateExpeditorOrderSchema.safeParse({
        stage: 3,
        unexpected_field: 'boom',
      }).success,
    ).toBe(false);
  });

  it('returns appropriate payment terms per payment scheme', () => {
    const postpay = getDefaultPaymentTerms('full_postpay', 'legal');
    expect(postpay.depositTerms).toBe('');
    expect(postpay.stage1Terms).toContain('постоплата');

    const prepay = getDefaultPaymentTerms('full_prepay', 'legal');
    expect(prepay.stage1Terms).toContain('предоплата');

    const twoStage = getDefaultPaymentTerms('two_stage', 'individual');
    expect(twoStage.depositTerms).toContain('Задаток');
    expect(twoStage.stage2Terms).toContain('водителю');
  });

  it('maps CRM counterparty fields to client and carrier forms', () => {
    const cp = {
      id: 'cp-1',
      name: 'ООО «Перевозчик»',
      inn: '6600000009',
      kpp: '660001001',
      ogrn: '1026600000009',
      legal_address: 'г. Екатеринбург',
      contact_person: 'Иванов И.И.',
      phone: '+79000000000',
      email: 'a@b.ru',
      bank_name: 'ТБанк',
      bank_account: '40702810000000000001',
      bik: '044525974',
      corr_account: '30101810145250000974',
    };

    expect(mapCounterpartyToClientFields(cp)).toMatchObject({
      client_id: 'cp-1',
      client_name: 'ООО «Перевозчик»',
      client_inn: '6600000009',
      client_kpp: '660001001',
      client_ogrn: '1026600000009',
      client_legal_address: 'г. Екатеринбург',
    });

    expect(mapCounterpartyToCarrierFields(cp)).toMatchObject({
      carrier_id: 'cp-1',
      carrier_name: 'ООО «Перевозчик»',
      carrier_inn: '6600000009',
      carrier_ogrnip: '1026600000009',
      carrier_bank: 'ТБанк',
      carrier_account: '40702810000000000001',
    });
  });

  it('calculates margin safely for missing or string values', () => {
    expect(calculateExpeditorMargin('30000', '27000')).toBe(3000);
    expect(calculateExpeditorMargin(undefined, 1000)).toBe(-1000);
    expect(calculateExpeditorMargin(null, null)).toBe(0);
  });

  it('defaults client_type to legal and validates B2B fields', () => {
    const parsed = createExpeditorOrderSchema.safeParse({
      client_name: 'ООО «Геостройиндустрия»',
      pickup_address: 'Шайтанка',
      delivery_address: 'Екатеринбург',
      total_client_price: 30000,
      carrier_freight_price: 27000,
      vat_rate: '5',
      contract_number: '14/2026',
      cargo_weight_kg: 1500,
      carrier_payment_method: 'bank_transfer',
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.client_type).toBe('legal');
      expect(parsed.data.vat_rate).toBe('5');
      expect(parsed.data.contract_number).toBe('14/2026');
      expect(parsed.data.cargo_weight_kg).toBe(1500);
      expect(parsed.data.carrier_payment_method).toBe('bank_transfer');
    }
  });

  it('calculates included VAT and formats money strings cleanly', () => {
    expect(calculateVatIncluded(30000, 'none')).toBe(0);
    expect(calculateVatIncluded(30000, '5')).toBe(1428.57);
    expect(calculateVatIncluded(30000, '7')).toBe(1962.62);
    expect(calculateVatIncluded(30000, '20')).toBe(5000);
    expect(formatMoneyString(30000)).toBe('30000.00');
    expect(formatMoneyString('27000.5')).toBe('27000.50');
    expect(formatMoneyString(-10)).toBe('0.00');
  });

  it('validates post-to-ledger payloads and requires wallets for paid modes', () => {
    const walletId = '11111111-1111-4111-8111-111111111111';

    expect(
      postExpeditorOrderSchema.safeParse({
        operation_date: '2026-12-24',
        client_mode: 'receivable',
        carrier_mode: 'paid',
        carrier_wallet_id: walletId,
        notes: 'Геостройиндустрия 30000 / Автоэвакуатор 27000',
      }).success,
    ).toBe(true);

    // paid without wallet must fail
    expect(
      postExpeditorOrderSchema.safeParse({
        operation_date: '2026-12-24',
        client_mode: 'paid',
        carrier_mode: 'skip',
      }).success,
    ).toBe(false);

    expect(
      postExpeditorOrderSchema.safeParse({
        operation_date: '2026-12-24',
        client_mode: 'receivable',
        carrier_mode: 'paid',
      }).success,
    ).toBe(false);

    expect(
      unpostExpeditorOrderSchema.safeParse({
        reason: 'Ошибка в дате проводки',
      }).success,
    ).toBe(true);
  });
});
