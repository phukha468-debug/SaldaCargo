-- ============================================================================
-- Миграция: Предоплаты контрагентов (работа по вычету), шаблоны услуг и Акты
-- ============================================================================
-- ROLLBACK PLAN:
--   DROP TABLE IF EXISTS public.service_acts CASCADE;
--   DROP TABLE IF EXISTS public.counterparty_service_presets CASCADE;
--   DROP TABLE IF EXISTS public.counterparty_prepayments CASCADE;
-- ============================================================================

-- 1. Транши предоплат (авансовых депозитов) от контрагентов
CREATE TABLE IF NOT EXISTS public.counterparty_prepayments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  counterparty_id UUID NOT NULL REFERENCES public.counterparties(id) ON DELETE RESTRICT,
  legal_entity_id UUID REFERENCES public.legal_entities(id) ON DELETE SET NULL,
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  received_date DATE NOT NULL,
  document_ref TEXT,
  bank_transaction_id UUID REFERENCES public.transactions(id) ON DELETE SET NULL,
  notes TEXT,
  lifecycle_status public.lifecycle_status NOT NULL DEFAULT 'approved',
  cancelled_reason TEXT,
  idempotency_key UUID NOT NULL,
  created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_counterparty_prepayments_org_idemp UNIQUE (organization_id, idempotency_key)
);

COMMENT ON TABLE public.counterparty_prepayments IS
  'Внесённые транши предоплат контрагентов для последующего закрытия Актами выполненных работ по вычету.';

CREATE INDEX IF NOT EXISTS idx_counterparty_prepayments_org_cp
  ON public.counterparty_prepayments (organization_id, counterparty_id, received_date DESC);

-- 2. Шаблоны маршрутов / типовых услуг контрагента для быстрого выпуска Акта
CREATE TABLE IF NOT EXISTS public.counterparty_service_presets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  counterparty_id UUID NOT NULL REFERENCES public.counterparties(id) ON DELETE CASCADE,
  service_title TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT 'Рейс',
  default_price NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (default_price >= 0),
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.counterparty_service_presets IS
  'Пресеты услуг и маршрутов контрагента с ценой по умолчанию для заполнения переменных полей Акта.';

CREATE INDEX IF NOT EXISTS idx_counterparty_service_presets_org_cp
  ON public.counterparty_service_presets (organization_id, counterparty_id, is_active, sort_order);

-- 3. Реестр выпущенных Актов выполненных работ в счёт предоплаты (1 рейс = 1 Акт или Акт без рейса)
CREATE TABLE IF NOT EXISTS public.service_acts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  counterparty_id UUID NOT NULL REFERENCES public.counterparties(id) ON DELETE RESTRICT,
  legal_entity_id UUID REFERENCES public.legal_entities(id) ON DELETE SET NULL,
  act_number TEXT NOT NULL,
  act_date DATE NOT NULL,
  service_title TEXT NOT NULL,
  quantity NUMERIC(10, 2) NOT NULL DEFAULT 1 CHECK (quantity > 0),
  unit TEXT NOT NULL DEFAULT 'Рейс',
  vat_label TEXT NOT NULL DEFAULT 'Без НДС',
  unit_price NUMERIC(12, 2) NOT NULL CHECK (unit_price >= 0),
  total_amount NUMERIC(12, 2) NOT NULL CHECK (total_amount >= 0),
  trip_order_id UUID REFERENCES public.trip_orders(id) ON DELETE SET NULL,
  manual_receivable_id UUID REFERENCES public.manual_receivables(id) ON DELETE SET NULL,
  notes TEXT,
  lifecycle_status public.lifecycle_status NOT NULL DEFAULT 'approved',
  cancelled_reason TEXT,
  idempotency_key UUID NOT NULL,
  created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_service_acts_org_idemp UNIQUE (organization_id, idempotency_key)
);

COMMENT ON TABLE public.service_acts IS
  'Закрывающие Акты выполненных работ по вычету из предоплаты: либо 1 рейс = 1 Акт (trip_order_id), либо Акт без рейса (trip_order_id IS NULL).';

CREATE INDEX IF NOT EXISTS idx_service_acts_org_cp_date
  ON public.service_acts (organization_id, counterparty_id, act_date DESC, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_service_acts_unique_active_trip_order
  ON public.service_acts (organization_id, trip_order_id)
  WHERE trip_order_id IS NOT NULL AND lifecycle_status <> 'cancelled';

-- 4. Триггеры автообновления updated_at
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'set_updated_at') THEN
    DROP TRIGGER IF EXISTS trg_counterparty_prepayments_updated_at ON public.counterparty_prepayments;
    CREATE TRIGGER trg_counterparty_prepayments_updated_at
      BEFORE UPDATE ON public.counterparty_prepayments
      FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

    DROP TRIGGER IF EXISTS trg_counterparty_service_presets_updated_at ON public.counterparty_service_presets;
    CREATE TRIGGER trg_counterparty_service_presets_updated_at
      BEFORE UPDATE ON public.counterparty_service_presets
      FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

    DROP TRIGGER IF EXISTS trg_service_acts_updated_at ON public.service_acts;
    CREATE TRIGGER trg_service_acts_updated_at
      BEFORE UPDATE ON public.service_acts
      FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
  END IF;
END $$;

-- 5. Строгий Row Level Security (Multi-tenancy)
ALTER TABLE public.counterparty_prepayments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.counterparty_service_presets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.service_acts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation_all ON public.counterparty_prepayments;
CREATE POLICY tenant_isolation_all ON public.counterparty_prepayments
  FOR ALL
  USING (organization_id = public.current_organization_id())
  WITH CHECK (organization_id = public.current_organization_id());

DROP POLICY IF EXISTS tenant_isolation_all ON public.counterparty_service_presets;
CREATE POLICY tenant_isolation_all ON public.counterparty_service_presets
  FOR ALL
  USING (organization_id = public.current_organization_id())
  WITH CHECK (organization_id = public.current_organization_id());

DROP POLICY IF EXISTS tenant_isolation_all ON public.service_acts;
CREATE POLICY tenant_isolation_all ON public.service_acts
  FOR ALL
  USING (organization_id = public.current_organization_id())
  WITH CHECK (organization_id = public.current_organization_id());

-- 6. Права доступа (без anon)
GRANT SELECT, INSERT, UPDATE, DELETE ON public.counterparty_prepayments TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.counterparty_service_presets TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.service_acts TO authenticated, service_role;
