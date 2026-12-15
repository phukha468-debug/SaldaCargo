import { z } from 'zod';

const MONEY_INPUT_REGEX = /^\d+(?:[.,]\d{1,2})?$/;

export function normalizeMoneyString(raw: string | number | null | undefined): string {
  if (raw === null || raw === undefined || raw === '') return '0.00';
  const cleaned = String(raw).trim().replace(/\s+/g, '').replace(',', '.');
  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed) || parsed < 0) return '0.00';
  return parsed.toFixed(2);
}

export const MoneyDecimalStringSchema = z
  .string()
  .trim()
  .transform((v) => (v === '' ? '0.00' : v.replace(/\s+/g, '').replace(',', '.')))
  .refine((v) => MONEY_INPUT_REGEX.test(v), {
    message: 'Сумма должна быть неотрицательным числом в формате 0.00',
  })
  .transform((v) => Number(v).toFixed(2));

export const QuickOrderPaymentMethodSchema = z.enum(['bank_invoice', 'cash', 'qr', 'debt_cash']);

export type QuickOrderPaymentMethod = z.infer<typeof QuickOrderPaymentMethodSchema>;

export const QuickOrderDispatchModeSchema = z.enum(['waiting', 'auto_start_by_date']);

export type QuickOrderDispatchMode = z.infer<typeof QuickOrderDispatchModeSchema>;

const PlannedDateTimeSchema = z
  .string()
  .trim()
  .refine(
    (v) => {
      if (!v) return true;
      const d = new Date(v);
      return !Number.isNaN(d.getTime());
    },
    { message: 'Некорректная дата/время погрузки' },
  );

export const CreateQuickOrderSchema = z
  .object({
    idempotency_key: z.string().uuid('Обязателен валидный UUID idempotency_key'),
    client_id: z.string().uuid().nullable().optional(),
    client_name_new: z.string().trim().max(160).nullable().optional(),
    forwarder_id: z.string().uuid().nullable().optional(),
    preset_id: z.string().uuid().nullable().optional(),
    loading_city: z.string().trim().max(120).default(''),
    loading_address: z.string().trim().max(240).default(''),
    loading_org_name: z.string().trim().max(160).nullable().optional(),
    unloading_city: z.string().trim().max(120).default(''),
    unloading_address: z.string().trim().max(240).default(''),
    planned_loading_at: PlannedDateTimeSchema.nullable().optional(),
    cargo_name: z.string().trim().max(160).default(''),
    weight_gross_kg: z.number().min(0).max(1_000_000).nullable().optional(),
    price_without_vat: MoneyDecimalStringSchema.default('0.00'),
    payment_method: QuickOrderPaymentMethodSchema.default('bank_invoice'),
    base_doc_number: z.string().trim().max(80).nullable().optional(),
    assigned_driver_id: z.string().uuid().nullable().optional(),
    assigned_vehicle_id: z.string().uuid().nullable().optional(),
    notes: z.string().trim().max(500).nullable().optional(),
  })
  .superRefine((val, ctx) => {
    if (!val.client_id && (!val.client_name_new || val.client_name_new.trim().length < 2)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['client_id'],
        message: 'Выберите заказчика или укажите название нового клиента',
      });
    }
  });

export type CreateQuickOrderInput = z.infer<typeof CreateQuickOrderSchema>;

export const UpdateQuickOrderActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('assign'),
    assigned_driver_id: z.string().uuid().nullable(),
    assigned_vehicle_id: z.string().uuid().nullable(),
    planned_loading_at: PlannedDateTimeSchema.nullable().optional(),
    price_without_vat: MoneyDecimalStringSchema.optional(),
  }),
  z.object({
    action: z.literal('start_now'),
  }),
  z.object({
    action: z.literal('cancel'),
    cancelled_reason: z
      .string()
      .trim()
      .min(2, 'Укажите причину отмены заявки')
      .max(300, 'Причина отмены слишком длинная'),
  }),
]);

export type UpdateQuickOrderActionInput = z.infer<typeof UpdateQuickOrderActionSchema>;

export const ToggleClientQuickPinSchema = z.object({
  counterparty_id: z.string().uuid('Некорректный ID контрагента'),
  is_quick_pinned: z.boolean(),
});

export type ToggleClientQuickPinInput = z.infer<typeof ToggleClientQuickPinSchema>;

export const QuickOrdersListQuerySchema = z.object({
  stage: z.enum(['waiting_vehicle', 'assigned', 'in_progress', 'all']).optional().default('all'),
  search: z.string().trim().max(100).optional(),
});

export type QuickOrdersListQuery = z.infer<typeof QuickOrdersListQuerySchema>;
