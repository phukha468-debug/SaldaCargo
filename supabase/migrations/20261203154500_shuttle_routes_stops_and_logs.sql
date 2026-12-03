-- ============================================================================
-- Миграция: Табель пассажирской развозки (маршруты, адресные точки и журнал рейсов)
-- ============================================================================
-- ROLLBACK PLAN:
--   DROP TABLE IF EXISTS public.shuttle_logs CASCADE;
--   DROP TABLE IF EXISTS public.shuttle_route_stops CASCADE;
--   DROP TABLE IF EXISTS public.shuttle_routes CASCADE;
-- ============================================================================

-- 1. Справочник маршрутов пассажирской развозки организации
CREATE TABLE IF NOT EXISTS public.shuttle_routes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  origin_name TEXT NOT NULL,
  destination_name TEXT NOT NULL,
  is_internal BOOLEAN NOT NULL DEFAULT false,
  counterparty_id UUID REFERENCES public.counterparties(id) ON DELETE SET NULL,
  base_price NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (base_price >= 0),
  per_stop_price NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (per_stop_price >= 0),
  has_stops BOOLEAN NOT NULL DEFAULT true,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.shuttle_routes IS
  'Маршруты регулярной и заказной развозки людей с формулой тарифа (база + доплата за точку).';
COMMENT ON COLUMN public.shuttle_routes.is_internal IS
  'true — оплачивает собственная организация (внутренний расход на ЗП водителя без выставления внешнего счёта); false — внешний заказчик.';

CREATE INDEX IF NOT EXISTS idx_shuttle_routes_org_active
  ON public.shuttle_routes (organization_id, is_active, sort_order);

-- 2. Справочник постоянных адресных точек маршрута (добавление / мягкое удаление)
CREATE TABLE IF NOT EXISTS public.shuttle_route_stops (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  route_id UUID NOT NULL REFERENCES public.shuttle_routes(id) ON DELETE CASCADE,
  address TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.shuttle_route_stops IS
  'Постоянные адресные точки посадки и высадки по маршруту развозки.';

CREATE INDEX IF NOT EXISTS idx_shuttle_route_stops_route_active
  ON public.shuttle_route_stops (organization_id, route_id, is_active, sort_order);

-- 3. Журнал выполненных рейсов развозки в Табеле смен водителя
CREATE TABLE IF NOT EXISTS public.shuttle_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  driver_id UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  route_id UUID NOT NULL REFERENCES public.shuttle_routes(id) ON DELETE RESTRICT,
  counterparty_id UUID REFERENCES public.counterparties(id) ON DELETE SET NULL,
  is_internal BOOLEAN NOT NULL DEFAULT false,
  work_date DATE NOT NULL,
  direction_type TEXT NOT NULL DEFAULT 'to_destination'
    CHECK (direction_type IN ('to_destination', 'from_destination', 'single')),
  is_extra BOOLEAN NOT NULL DEFAULT false,
  stops_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb,
  stops_count INTEGER NOT NULL DEFAULT 0 CHECK (stops_count >= 0),
  base_price_snapshot NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (base_price_snapshot >= 0),
  per_stop_snapshot NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (per_stop_snapshot >= 0),
  client_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (client_amount >= 0),
  driver_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (driver_amount >= 0),
  formatted_line TEXT NOT NULL,
  notes TEXT,
  lifecycle_status public.lifecycle_status NOT NULL DEFAULT 'approved',
  cancelled_reason TEXT,
  invoice_status TEXT NOT NULL DEFAULT 'unbilled'
    CHECK (invoice_status IN ('not_billable', 'unbilled', 'billed', 'paid')),
  receivable_id UUID REFERENCES public.manual_receivables(id) ON DELETE SET NULL,
  payroll_transaction_id UUID REFERENCES public.transactions(id) ON DELETE SET NULL,
  idempotency_key UUID NOT NULL,
  created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_shuttle_logs_org_idempotency UNIQUE (organization_id, idempotency_key)
);

COMMENT ON TABLE public.shuttle_logs IS
  'Записи Табеля смен водителя по маршрутам развозки с упорядоченным снимком проеханных адресов, 100% начислением ЗП и привязкой к дебиторке.';

CREATE INDEX IF NOT EXISTS idx_shuttle_logs_org_driver_date
  ON public.shuttle_logs (organization_id, driver_id, work_date);

CREATE INDEX IF NOT EXISTS idx_shuttle_logs_org_date
  ON public.shuttle_logs (organization_id, work_date);

CREATE INDEX IF NOT EXISTS idx_shuttle_logs_org_receivable
  ON public.shuttle_logs (organization_id, receivable_id)
  WHERE receivable_id IS NOT NULL;

-- 4. Строгий Row Level Security (Multi-tenancy)
ALTER TABLE public.shuttle_routes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shuttle_route_stops ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shuttle_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation_all ON public.shuttle_routes;
CREATE POLICY tenant_isolation_all ON public.shuttle_routes
  FOR ALL
  USING (organization_id = public.current_organization_id())
  WITH CHECK (organization_id = public.current_organization_id());

DROP POLICY IF EXISTS tenant_isolation_all ON public.shuttle_route_stops;
CREATE POLICY tenant_isolation_all ON public.shuttle_route_stops
  FOR ALL
  USING (organization_id = public.current_organization_id())
  WITH CHECK (organization_id = public.current_organization_id());

DROP POLICY IF EXISTS tenant_isolation_all ON public.shuttle_logs;
CREATE POLICY tenant_isolation_all ON public.shuttle_logs
  FOR ALL
  USING (organization_id = public.current_organization_id())
  WITH CHECK (organization_id = public.current_organization_id());

-- 5. Права доступа (без anon)
GRANT SELECT, INSERT, UPDATE, DELETE ON public.shuttle_routes TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.shuttle_route_stops TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.shuttle_logs TO authenticated, service_role;
