-- Поддержка бесплатных адресов, входящих в базовый тариф маршрута развозки
-- Пример: base_price = 2000.00, included_stops_count = 1, per_stop_price = 300.00:
-- 1-й вписанный адрес входит в базу (0 ₽), начиная со 2-го адреса +300 ₽ за каждый.

ALTER TABLE public.shuttle_routes
  ADD COLUMN IF NOT EXISTS included_stops_count INTEGER NOT NULL DEFAULT 1
    CHECK (included_stops_count >= 0);

ALTER TABLE public.shuttle_logs
  ADD COLUMN IF NOT EXISTS included_stops_snapshot INTEGER NOT NULL DEFAULT 1
    CHECK (included_stops_snapshot >= 0);

COMMENT ON COLUMN public.shuttle_routes.included_stops_count IS
  'Количество первых адресов, входящих в базовый тариф бесплатно (по умолчанию 1). Начиная со следующего адреса применяется per_stop_price.';

COMMENT ON COLUMN public.shuttle_logs.included_stops_snapshot IS
  'Снимок количества бесплатных адресов на момент создания рейса.';
