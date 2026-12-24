import { z } from 'zod';

export interface ExpeditorCounterparty {
  id: string;
  name: string;
  type?: string | null;
  client_role?: string | null;
  is_legal_entity?: boolean | null;
  inn?: string | null;
  kpp?: string | null;
  ogrn?: string | null;
  legal_address?: string | null;
  actual_address?: string | null;
  contact_person?: string | null;
  phone?: string | null;
  email?: string | null;
  ati_code?: string | null;
  bank_name?: string | null;
  bank_account?: string | null;
  bik?: string | null;
  corr_account?: string | null;
}

export interface ExpeditorLegalEntity {
  id: string;
  name: string;
  type: 'ooo' | 'ip' | 'self_employed' | string;
  inn?: string | null;
  kpp?: string | null;
  ogrn?: string | null;
  tax_regime?: string | null;
  legal_address?: string | null;
  bank_name?: string | null;
  bik?: string | null;
  bank_account?: string | null;
  corr_account?: string | null;
  edo_id?: string | null;
  is_active?: boolean;
}

export interface ExpeditorWallet {
  id: string;
  name: string;
  type: string;
  is_active?: boolean;
}

export const expeditorClientTypeSchema = z.enum(['individual', 'legal']);
export const expeditorPaymentSchemeSchema = z.enum(['two_stage', 'full_prepay', 'full_postpay']);
export const expeditorVatRateSchema = z.enum(['none', '5', '7', '20']);
export const expeditorCarrierPaymentMethodSchema = z.enum(['bank_transfer', 'card_sbp', 'cash']);

export const expeditorDocumentSchema = z.object({
  id: z.string(),
  category: z.enum(['client', 'carrier', 'vehicle', 'finance']),
  name: z.string(),
  url: z.string().optional(),
  created_at: z.string(),
  notes: z.string().optional(),
});

const optionalStr = z.string().max(2000).optional();
const nullableUuidOrStr = z.string().max(200).nullable().optional();
const nonNegNumber = z.coerce.number().finite().min(0).optional();
const optionalPosNumberOrNull = z
  .union([z.coerce.number().finite().min(0), z.literal(''), z.null()])
  .optional()
  .transform((v) => (v === '' || v === undefined || v === null ? null : Number(v)));

export const createExpeditorOrderSchema = z.object({
  idempotency_key: z.string().uuid().optional(),
  legal_entity_id: z.string().uuid().nullable().optional(),
  order_number: z.string().trim().min(1).max(120).optional(),
  order_date: z.string().max(40).optional(),
  doc_type: z.enum(['etrn', 'paper']).optional(),
  client_type: expeditorClientTypeSchema.default('legal'),

  client_id: nullableUuidOrStr,
  client_name: z.string().trim().min(1, 'Укажите заказчика').max(300),
  client_inn: optionalStr,
  client_kpp: optionalStr,
  client_ogrn: optionalStr,
  client_legal_address: optionalStr,
  client_passport: optionalStr,
  client_passport_series: optionalStr,
  client_passport_number: optionalStr,
  client_passport_issued_by: optionalStr,
  client_passport_issued_date: optionalStr,
  client_passport_code: optionalStr,
  client_reg_address: optionalStr,
  client_contact: optionalStr,
  client_phone: optionalStr,
  client_email: optionalStr,
  client_ati_code: optionalStr,
  passenger_in_cabin: z.boolean().optional(),

  contract_number: optionalStr,
  contract_date: z.string().max(40).nullable().optional(),

  carrier_id: nullableUuidOrStr,
  carrier_name: z.string().trim().max(300).optional(),
  carrier_inn: optionalStr,
  carrier_ogrnip: optionalStr,
  carrier_passport: optionalStr,
  carrier_reg_address: optionalStr,
  carrier_contact: optionalStr,
  carrier_phone: optionalStr,
  carrier_email: optionalStr,
  carrier_ati_code: optionalStr,
  carrier_account: optionalStr,
  carrier_bank: optionalStr,
  carrier_bik: optionalStr,
  carrier_corr_account: optionalStr,
  carrier_payment_method: expeditorCarrierPaymentMethodSchema.optional(),

  carrier_vehicle: optionalStr,
  carrier_reg_number: optionalStr,
  carrier_vin: optionalStr,
  carrier_driver_name: optionalStr,
  carrier_driver_phone: optionalStr,
  carrier_driver_license: optionalStr,

  pickup_route_title: optionalStr,
  pickup_address: z.string().trim().min(1, 'Укажите адрес погрузки').max(1000),
  pickup_points: z.array(z.string()).optional(),
  pickup_date_time: optionalStr,
  pickup_contact: optionalStr,
  cargo_description: optionalStr,
  cargo_weight_kg: optionalPosNumberOrNull,
  cargo_volume_m3: optionalPosNumberOrNull,
  cargo_places: z
    .union([z.coerce.number().int().min(0), z.literal(''), z.null()])
    .optional()
    .transform((v) => (v === '' || v === undefined || v === null ? null : Number(v))),
  loading_conditions: optionalStr,

  delivery_route_title: optionalStr,
  delivery_address: z.string().trim().min(1, 'Укажите адрес выгрузки').max(1000),
  delivery_points: z.array(z.string()).optional(),
  delivery_date: optionalStr,
  delivery_contact: optionalStr,

  total_client_price: nonNegNumber,
  carrier_freight_price: nonNegNumber,
  vat_rate: expeditorVatRateSchema.optional(),
  vat_amount: nonNegNumber,

  deposit_amount: nonNegNumber,
  deposit_paid: z.boolean().optional(),
  deposit_paid_at: optionalStr,
  deposit_terms: optionalStr,

  payment_scheme: expeditorPaymentSchemeSchema.optional(),
  stage1_amount: nonNegNumber,
  stage1_terms: optionalStr,
  stage2_amount: nonNegNumber,
  stage2_terms: optionalStr,

  penalty_delay_hourly: nonNegNumber,
  penalty_cancellation: nonNegNumber,
  non_disclosure_penalty: nonNegNumber,
  notes: optionalStr,
});

export const updateExpeditorOrderSchema = createExpeditorOrderSchema
  .partial()
  .extend({
    client_name: z.string().trim().min(1).max(300).optional(),
    pickup_address: z.string().trim().min(1).max(1000).optional(),
    delivery_address: z.string().trim().min(1).max(1000).optional(),
    stage: z.coerce.number().int().min(1).max(6).optional(),
    stage1_paid: z.boolean().optional(),
    stage1_paid_at: optionalStr,
    stage2_paid: z.boolean().optional(),
    stage2_paid_at: optionalStr,
    docs_signed: z.boolean().optional(),
    loaded_confirmed: z.boolean().optional(),
    delivered_confirmed: z.boolean().optional(),
    is_cancelled: z.boolean().optional(),
    cancel_reason: optionalStr,
    cancelled_at: optionalStr,
    documents: z.array(expeditorDocumentSchema).optional(),
  })
  .strict();

export const postExpeditorOrderSchema = z
  .object({
    operation_date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Дата должна быть в формате ГГГГ-ММ-ДД'),
    client_mode: z.enum(['receivable', 'paid']).default('receivable'),
    client_wallet_id: z.string().uuid('Выберите кошелёк зачисления').nullable().optional(),
    carrier_mode: z.enum(['paid', 'payable', 'skip']).default('paid'),
    carrier_wallet_id: z.string().uuid('Выберите кошелёк оплаты перевозчику').nullable().optional(),
    notes: z.string().max(1000).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.client_mode === 'paid' && !data.client_wallet_id) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['client_wallet_id'],
        message: 'Укажите кошелёк, на который поступила оплата от заказчика',
      });
    }
    if (data.carrier_mode === 'paid' && !data.carrier_wallet_id) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['carrier_wallet_id'],
        message: 'Укажите кошелёк, с которого оплачен перевозчик',
      });
    }
  });

export const unpostExpeditorOrderSchema = z.object({
  reason: z.string().trim().min(2, 'Укажите причину отмены проводки').max(500).optional(),
});

export function calculateExpeditorMargin(
  totalClientPrice?: number | string | null,
  carrierFreightPrice?: number | string | null,
): number {
  const client = Number(totalClientPrice || 0);
  const carrier = Number(carrierFreightPrice || 0);
  if (!Number.isFinite(client) || !Number.isFinite(carrier)) return 0;
  return client - carrier;
}

export function calculateVatIncluded(
  totalAmount?: number | string | null,
  vatRate?: 'none' | '5' | '7' | '20' | string | null,
): number {
  const total = Number(totalAmount || 0);
  if (!Number.isFinite(total) || total <= 0) return 0;
  const pct = Number(vatRate);
  if (!Number.isFinite(pct) || pct <= 0) return 0;
  return Math.round(((total * pct) / (100 + pct)) * 100) / 100;
}

export function formatMoneyString(value?: number | string | null): string {
  const n = Number(value || 0);
  if (!Number.isFinite(n) || n < 0) return '0.00';
  return n.toFixed(2);
}

export function getDefaultPaymentTerms(
  scheme: 'two_stage' | 'full_prepay' | 'full_postpay',
  clientType: 'individual' | 'legal',
): {
  depositTerms: string;
  stage1Terms: string;
  stage2Terms: string;
} {
  if (scheme === 'full_postpay') {
    return {
      depositTerms: '',
      stage1Terms: '100% безналичная постоплата по счёту / акту выполненных работ',
      stage2Terms: '',
    };
  }
  if (scheme === 'full_prepay') {
    return {
      depositTerms: '',
      stage1Terms: '100% предоплата по счёту до начала перевозки',
      stage2Terms: '',
    };
  }
  return {
    depositTerms: 'Задаток при заключении договора (оплачен клиентом)',
    stage1Terms: 'Наличными экспедитору на погрузке',
    stage2Terms:
      clientType === 'individual'
        ? 'Оплачивается Заказчиком водителю на выгрузке'
        : 'Оплачивается Заказчиком на выгрузке',
  };
}

export function mapCounterpartyToClientFields(cp: ExpeditorCounterparty) {
  return {
    client_id: cp.id,
    client_name: cp.name || '',
    client_inn: cp.inn || '',
    client_kpp: cp.kpp || '',
    client_ogrn: cp.ogrn || '',
    client_legal_address: cp.legal_address || cp.actual_address || '',
    client_contact: cp.contact_person || '',
    client_phone: cp.phone || '',
    client_email: cp.email || '',
    client_ati_code: cp.ati_code || '',
  };
}

export function mapCounterpartyToCarrierFields(cp: ExpeditorCounterparty) {
  return {
    carrier_id: cp.id,
    carrier_name: cp.name || '',
    carrier_inn: cp.inn || '',
    carrier_ogrnip: cp.ogrn || '',
    carrier_reg_address: cp.legal_address || cp.actual_address || '',
    carrier_contact: cp.contact_person || '',
    carrier_phone: cp.phone || '',
    carrier_email: cp.email || '',
    carrier_ati_code: cp.ati_code || '',
    carrier_bank: cp.bank_name || '',
    carrier_account: cp.bank_account || '',
    carrier_bik: cp.bik || '',
    carrier_corr_account: cp.corr_account || '',
  };
}
