-- ============================================================================
-- Migration: 20261215143000_quick_orders_and_scheduled_autostart.sql
-- Purpose:   1. Быстрые кнопки клиентов (is_quick_pinned, quick_pin_order в counterparties)
--            2. Идемпотентность создания заявок (idempotency_key в orders)
--            3. Плановый автостарт рейса по дате погрузки (auto_start_on_planned_at)
--               и причина мягкой отмены (cancelled_reason) в orders
--
-- ROLLBACK PLAN:
--   DROP INDEX IF EXISTS public.idx_orders_scheduled_autostart;
--   DROP INDEX IF EXISTS public.uq_orders_org_idempotency;
--   DROP INDEX IF EXISTS public.idx_counterparties_org_quick_pinned;
--   ALTER TABLE public.orders
--     DROP COLUMN IF EXISTS cancelled_reason,
--     DROP COLUMN IF EXISTS auto_start_on_planned_at,
--     DROP COLUMN IF EXISTS idempotency_key;
--   ALTER TABLE public.counterparties
--     DROP COLUMN IF EXISTS quick_pin_order,
--     DROP COLUMN IF EXISTS is_quick_pinned;
-- ============================================================================

-- 1. Быстрые кнопки закреплённых клиентов на уровне организации
ALTER TABLE public.counterparties
  ADD COLUMN IF NOT EXISTS is_quick_pinned BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS quick_pin_order INTEGER NOT NULL DEFAULT 0;

COMMENT ON COLUMN public.counterparties.is_quick_pinned IS
  'Закреплён ли контрагент в панели быстрых кнопок создания заявки (MiniApp / Web).';

COMMENT ON COLUMN public.counterparties.quick_pin_order IS
  'Порядок отображения закреплённой кнопки клиента (по возрастанию).';

CREATE INDEX IF NOT EXISTS idx_counterparties_org_quick_pinned
  ON public.counterparties (organization_id, quick_pin_order, name)
  WHERE is_active = true AND is_quick_pinned = true;

-- 2. Расширение таблицы заявок orders: идемпотентность, автостарт по дате, soft-delete причина
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS idempotency_key UUID,
  ADD COLUMN IF NOT EXISTS auto_start_on_planned_at BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS cancelled_reason TEXT;

COMMENT ON COLUMN public.orders.idempotency_key IS
  'Ключ идемпотентности при создании заявки (защита от дублей при повторной отправке).';

COMMENT ON COLUMN public.orders.auto_start_on_planned_at IS
  'Если true — при наступлении planned_loading_at назначенная заявка (status = assigned) автоматически открывает активный рейс.';

COMMENT ON COLUMN public.orders.cancelled_reason IS
  'Причина мягкой отмены заявки (status = cancelled).';

CREATE UNIQUE INDEX IF NOT EXISTS uq_orders_org_idempotency
  ON public.orders (organization_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_orders_scheduled_autostart
  ON public.orders (organization_id, planned_loading_at)
  WHERE status = 'assigned'
    AND auto_start_on_planned_at = true
    AND active_trip_id IS NULL
    AND planned_loading_at IS NOT NULL;
