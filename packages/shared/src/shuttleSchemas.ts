import { z } from 'zod';

const moneyStringSchema = z
  .string()
  .trim()
  .regex(/^\d+(\.\d{1,2})?$/, 'Укажите корректную денежную сумму (например, 2000 или 2500.00)');

const isoDateSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Дата должна быть в формате YYYY-MM-DD');

export const shuttleDirectionSchema = z.enum(['to_destination', 'from_destination', 'single']);

export type ShuttleDirection = z.infer<typeof shuttleDirectionSchema>;

export const shuttleInvoiceStatusSchema = z.enum(['not_billable', 'unbilled', 'billed', 'paid']);

export type ShuttleInvoiceStatus = z.infer<typeof shuttleInvoiceStatusSchema>;

export const createShuttleRouteSchema = z.object({
  name: z.string().trim().min(2, 'Укажите название маршрута').max(160),
  origin_name: z.string().trim().min(1, 'Укажите пункт отправления').max(120),
  destination_name: z.string().trim().min(1, 'Укажите пункт назначения').max(120),
  is_internal: z.boolean().default(false),
  counterparty_id: z.string().uuid().nullable().optional(),
  base_price: moneyStringSchema,
  per_stop_price: moneyStringSchema.default('0.00'),
  included_stops_count: z.number().int().min(0).max(50).default(1),
  has_stops: z.boolean().default(true),
  sort_order: z.number().int().min(0).max(1000).default(0),
  initial_stops: z.array(z.string().trim().min(1).max(200)).max(100).optional(),
});

export type CreateShuttleRouteInput = z.infer<typeof createShuttleRouteSchema>;

export const updateShuttleRouteSchema = z.object({
  name: z.string().trim().min(2).max(160).optional(),
  origin_name: z.string().trim().min(1).max(120).optional(),
  destination_name: z.string().trim().min(1).max(120).optional(),
  is_internal: z.boolean().optional(),
  counterparty_id: z.string().uuid().nullable().optional(),
  base_price: moneyStringSchema.optional(),
  per_stop_price: moneyStringSchema.optional(),
  included_stops_count: z.number().int().min(0).max(50).optional(),
  has_stops: z.boolean().optional(),
  sort_order: z.number().int().min(0).max(1000).optional(),
  is_active: z.boolean().optional(),
});

export type UpdateShuttleRouteInput = z.infer<typeof updateShuttleRouteSchema>;

export const createShuttleStopSchema = z.object({
  route_id: z.string().uuid(),
  address: z.string().trim().min(1, 'Укажите адрес точки').max(200),
  sort_order: z.number().int().min(0).max(1000).optional(),
});

export type CreateShuttleStopInput = z.infer<typeof createShuttleStopSchema>;

export const createShuttleLogSchema = z.object({
  driver_id: z.string().uuid(),
  route_id: z.string().uuid(),
  work_date: isoDateSchema,
  direction_type: shuttleDirectionSchema.default('to_destination'),
  is_extra: z.boolean().default(false),
  stops: z.array(z.string().trim().min(1).max(200)).max(50).default([]),
  driver_amount_override: moneyStringSchema.nullable().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
  idempotency_key: z.string().uuid(),
});

export type CreateShuttleLogInput = z.infer<typeof createShuttleLogSchema>;

export const updateShuttleLogSchema = z.object({
  work_date: isoDateSchema.optional(),
  direction_type: shuttleDirectionSchema.optional(),
  is_extra: z.boolean().optional(),
  stops: z.array(z.string().trim().min(1).max(200)).max(50).optional(),
  driver_amount_override: moneyStringSchema.nullable().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
});

export type UpdateShuttleLogInput = z.infer<typeof updateShuttleLogSchema>;

export const cancelShuttleLogSchema = z.object({
  cancelled_reason: z.string().trim().min(1).max(300).default('Отменено администратором в табеле'),
});

export type CancelShuttleLogInput = z.infer<typeof cancelShuttleLogSchema>;

export const shuttleBootstrapQuerySchema = z.object({
  driver_id: z.string().uuid().optional(),
  date_from: isoDateSchema,
  date_to: isoDateSchema,
});

export type ShuttleBootstrapQuery = z.infer<typeof shuttleBootstrapQuerySchema>;

export const shuttleReportQuerySchema = z.object({
  date_from: isoDateSchema,
  date_to: isoDateSchema,
  driver_id: z.string().uuid().optional(),
  route_id: z.string().uuid().optional(),
  counterparty_id: z.string().uuid().optional(),
  billing_filter: z.enum(['all', 'external_only', 'internal_only', 'unbilled_only']).default('all'),
});

export type ShuttleReportQuery = z.infer<typeof shuttleReportQuerySchema>;

export const billShuttleLogsSchema = z.object({
  log_ids: z.array(z.string().uuid()).min(1, 'Выберите хотя бы один рейс для выставления счёта'),
  counterparty_id: z.string().uuid(),
  invoice_date: isoDateSchema,
  description_override: z.string().trim().max(1000).optional(),
});

export type BillShuttleLogsInput = z.infer<typeof billShuttleLogsSchema>;

export const unbillShuttleLogSchema = z.object({
  reason: z.string().trim().min(1).max(300).default('Отзыв счёта администратором в табеле'),
});

export type UnbillShuttleLogInput = z.infer<typeof unbillShuttleLogSchema>;

export const bulkCancelShuttleLogsSchema = z.object({
  driver_id: z.string().uuid(),
  date_from: isoDateSchema,
  date_to: isoDateSchema,
  include_billed: z.boolean().default(false),
  cancelled_reason: z
    .string()
    .trim()
    .min(1)
    .max(300)
    .default('Очистка периода администратором в табеле'),
});

export type BulkCancelShuttleLogsInput = z.infer<typeof bulkCancelShuttleLogsSchema>;
