import { z } from 'zod';

const moneyStringSchema = z
  .string()
  .trim()
  .regex(/^\d+(\.\d{1,2})?$/, 'Укажите корректную сумму (например, 13000.00)');

const isoDateSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Дата должна быть в формате YYYY-MM-DD');

export const createPrepaymentSchema = z.object({
  counterparty_id: z.string().uuid('Выберите контрагента'),
  legal_entity_id: z.string().uuid().nullable().optional(),
  amount: moneyStringSchema,
  received_date: isoDateSchema,
  document_ref: z.string().trim().max(160).nullable().optional(),
  bank_transaction_id: z.string().uuid().nullable().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
  idempotency_key: z.string().uuid('Некорректный ключ идемпотентности'),
});

export type CreatePrepaymentInput = z.infer<typeof createPrepaymentSchema>;

export const cancelPrepaymentSchema = z.object({
  cancelled_reason: z.string().trim().min(2, 'Укажите причину отмены').max(300),
});

export type CancelPrepaymentInput = z.infer<typeof cancelPrepaymentSchema>;

export const createServiceActSchema = z.object({
  counterparty_id: z.string().uuid('Выберите контрагента'),
  legal_entity_id: z.string().uuid().nullable().optional(),
  act_number: z.string().trim().min(1, 'Укажите номер акта').max(64),
  act_date: isoDateSchema,
  service_title: z.string().trim().min(2, 'Укажите наименование услуги').max(500),
  quantity: z.number().positive('Количество должно быть больше нуля').max(100000).default(1),
  unit: z.string().trim().min(1).max(32).default('Рейс'),
  vat_label: z.string().trim().min(1).max(32).default('Без НДС'),
  unit_price: moneyStringSchema,
  trip_order_id: z.string().uuid().nullable().optional(),
  manual_receivable_id: z.string().uuid().nullable().optional(),
  save_as_preset: z.boolean().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
  idempotency_key: z.string().uuid('Некорректный ключ идемпотентности'),
});

export type CreateServiceActInput = z.infer<typeof createServiceActSchema>;

export const patchServiceActSchema = z.object({
  action: z.enum(['update', 'cancel']).default('update'),
  act_number: z.string().trim().min(1).max(64).optional(),
  act_date: isoDateSchema.optional(),
  service_title: z.string().trim().min(2).max(500).optional(),
  quantity: z.number().positive().max(100000).optional(),
  unit: z.string().trim().min(1).max(32).optional(),
  vat_label: z.string().trim().min(1).max(32).optional(),
  unit_price: moneyStringSchema.optional(),
  cancelled_reason: z.string().trim().min(2, 'Укажите причину отмены').max(300).optional(),
});

export type PatchServiceActInput = z.infer<typeof patchServiceActSchema>;

export const createServicePresetSchema = z.object({
  counterparty_id: z.string().uuid('Выберите контрагента'),
  service_title: z.string().trim().min(2, 'Укажите наименование услуги').max(500),
  unit: z.string().trim().min(1).max(32).default('Рейс'),
  default_price: moneyStringSchema,
});

export type CreateServicePresetInput = z.infer<typeof createServicePresetSchema>;

export const deleteServicePresetSchema = z.object({
  id: z.string().uuid('Некорректный идентификатор шаблона'),
});
