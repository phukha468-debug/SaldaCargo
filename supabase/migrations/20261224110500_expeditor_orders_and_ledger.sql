-- ============================================================================
-- Migration: 20261224110500_expeditor_orders_and_ledger.sql
-- Purpose:
--   1. Выделить экспедиторские рейсы из audit_log в отдельную multi-tenant
--      таблицу public.expeditor_orders (без лимита 500 записей и авто-ротации).
--   2. Добавить поля для B2B (НДС, договор-основание, вес/объём/места,
--      способ оплаты перевозчику, legal_entity_id) и поля проводки по базе
--      (client_receivable_id, client_income_tx_id, carrier_expense_tx_id,
--      posted_at, posted_by, posting_notes).
--   3. Добавить категории transaction_categories для экспедирования:
--      - EXPEDITOR_CARRIER (расход: Оплата перевозчику / экспедирование)
--      - EXPEDITOR_INCOME  (доход:  Экспедиторские услуги)
--   4. Идемпотентно перенести существующие записи из audit_log
--      (table_name = 'ati_expeditor_orders').
--
-- ROLLBACK PLAN:
--   DROP TABLE IF EXISTS public.expeditor_orders;
--   DELETE FROM public.transaction_categories
--     WHERE code IN ('EXPEDITOR_CARRIER', 'EXPEDITOR_INCOME');
-- ============================================================================

-- 1. Таблица экспедиторских рейсов
CREATE TABLE IF NOT EXISTS public.expeditor_orders (
  id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id             UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  legal_entity_id             UUID REFERENCES public.legal_entities(id) ON DELETE SET NULL,
  idempotency_key             UUID,

  order_number                TEXT NOT NULL,
  order_date                  DATE NOT NULL DEFAULT CURRENT_DATE,
  stage                       SMALLINT NOT NULL DEFAULT 1 CHECK (stage BETWEEN 1 AND 6),
  doc_type                    TEXT NOT NULL DEFAULT 'paper' CHECK (doc_type IN ('etrn', 'paper')),
  client_type                 TEXT NOT NULL DEFAULT 'legal' CHECK (client_type IN ('individual', 'legal')),

  -- Заказчик
  client_id                   UUID REFERENCES public.counterparties(id) ON DELETE SET NULL,
  client_name                 TEXT NOT NULL,
  client_inn                  TEXT DEFAULT '',
  client_kpp                  TEXT DEFAULT '',
  client_ogrn                 TEXT DEFAULT '',
  client_legal_address        TEXT DEFAULT '',
  client_passport             TEXT DEFAULT '',
  client_passport_series      TEXT DEFAULT '',
  client_passport_number      TEXT DEFAULT '',
  client_passport_issued_by   TEXT DEFAULT '',
  client_passport_issued_date TEXT DEFAULT '',
  client_passport_code        TEXT DEFAULT '',
  client_reg_address          TEXT DEFAULT '',
  client_contact              TEXT DEFAULT '',
  client_phone                TEXT DEFAULT '',
  client_email                TEXT DEFAULT '',
  client_ati_code             TEXT DEFAULT '',
  passenger_in_cabin          BOOLEAN NOT NULL DEFAULT false,

  -- Договор-основание B2B
  contract_number             TEXT DEFAULT '',
  contract_date               DATE,

  -- Перевозчик
  carrier_id                  UUID REFERENCES public.counterparties(id) ON DELETE SET NULL,
  carrier_name                TEXT DEFAULT '',
  carrier_inn                 TEXT DEFAULT '',
  carrier_ogrnip              TEXT DEFAULT '',
  carrier_passport            TEXT DEFAULT '',
  carrier_reg_address         TEXT DEFAULT '',
  carrier_contact             TEXT DEFAULT '',
  carrier_phone               TEXT DEFAULT '',
  carrier_email               TEXT DEFAULT '',
  carrier_ati_code            TEXT DEFAULT '',
  carrier_account             TEXT DEFAULT '',
  carrier_bank                TEXT DEFAULT '',
  carrier_bik                 TEXT DEFAULT '',
  carrier_corr_account        TEXT DEFAULT '',
  carrier_payment_method      TEXT DEFAULT 'bank_transfer'
    CHECK (carrier_payment_method IN ('bank_transfer', 'card_sbp', 'cash')),

  -- ТС и водитель
  carrier_vehicle             TEXT DEFAULT '',
  carrier_reg_number          TEXT DEFAULT '',
  carrier_vin                 TEXT DEFAULT '',
  carrier_driver_name         TEXT DEFAULT '',
  carrier_driver_phone        TEXT DEFAULT '',
  carrier_driver_license      TEXT DEFAULT '',

  -- Маршрут и груз
  pickup_route_title          TEXT DEFAULT '',
  pickup_address              TEXT NOT NULL,
  pickup_points               JSONB NOT NULL DEFAULT '[]'::jsonb,
  pickup_date_time            TEXT DEFAULT '',
  pickup_contact              TEXT DEFAULT '',
  cargo_description           TEXT DEFAULT '',
  cargo_weight_kg             NUMERIC(12,2),
  cargo_volume_m3             NUMERIC(10,2),
  cargo_places                INTEGER,
  loading_conditions          TEXT DEFAULT '',

  delivery_route_title        TEXT DEFAULT '',
  delivery_address            TEXT NOT NULL,
  delivery_points             JSONB NOT NULL DEFAULT '[]'::jsonb,
  delivery_date               TEXT DEFAULT '',
  delivery_contact            TEXT DEFAULT '',

  -- Финансы (строгий decimal без float)
  total_client_price          NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (total_client_price >= 0),
  carrier_freight_price       NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (carrier_freight_price >= 0),
  vat_rate                    TEXT NOT NULL DEFAULT 'none'
    CHECK (vat_rate IN ('none', '5', '7', '20')),
  vat_amount                  NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (vat_amount >= 0),

  -- Схема оплаты и этапы
  payment_scheme              TEXT NOT NULL DEFAULT 'full_postpay'
    CHECK (payment_scheme IN ('two_stage', 'full_prepay', 'full_postpay')),
  deposit_amount              NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (deposit_amount >= 0),
  deposit_paid                BOOLEAN NOT NULL DEFAULT false,
  deposit_paid_at             TIMESTAMPTZ,
  deposit_terms               TEXT DEFAULT '',

  stage1_amount               NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (stage1_amount >= 0),
  stage1_terms                TEXT DEFAULT '',
  stage1_paid                 BOOLEAN NOT NULL DEFAULT false,
  stage1_paid_at              TIMESTAMPTZ,

  stage2_amount               NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (stage2_amount >= 0),
  stage2_terms                TEXT DEFAULT '',
  stage2_paid                 BOOLEAN NOT NULL DEFAULT false,
  stage2_paid_at              TIMESTAMPTZ,

  -- Штрафы
  penalty_delay_hourly        NUMERIC(12,2) NOT NULL DEFAULT 1000,
  penalty_cancellation        NUMERIC(12,2) NOT NULL DEFAULT 24000,
  non_disclosure_penalty      NUMERIC(12,2) NOT NULL DEFAULT 200000,

  -- Документы и флаги исполнения
  documents                   JSONB NOT NULL DEFAULT '[]'::jsonb,
  docs_signed                 BOOLEAN NOT NULL DEFAULT false,
  loaded_confirmed            BOOLEAN NOT NULL DEFAULT false,
  delivered_confirmed         BOOLEAN NOT NULL DEFAULT false,

  -- Проводка по финансовой базе
  client_receivable_id        UUID REFERENCES public.manual_receivables(id) ON DELETE SET NULL,
  client_income_tx_id         UUID REFERENCES public.transactions(id) ON DELETE SET NULL,
  carrier_expense_tx_id       UUID REFERENCES public.transactions(id) ON DELETE SET NULL,
  posted_at                   TIMESTAMPTZ,
  posted_by                   UUID REFERENCES public.users(id) ON DELETE SET NULL,
  posting_notes               TEXT,

  -- Мягкая отмена / удаление
  is_cancelled                BOOLEAN NOT NULL DEFAULT false,
  cancel_reason               TEXT DEFAULT '',
  cancelled_at                TIMESTAMPTZ,
  deleted_at                  TIMESTAMPTZ,

  notes                       TEXT DEFAULT '',
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_expeditor_orders_org_stage
  ON public.expeditor_orders (organization_id, stage)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_expeditor_orders_org_created
  ON public.expeditor_orders (organization_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_expeditor_orders_org_posted
  ON public.expeditor_orders (organization_id, posted_at)
  WHERE deleted_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_expeditor_orders_org_idempotency
  ON public.expeditor_orders (organization_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

ALTER TABLE public.expeditor_orders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation_all ON public.expeditor_orders;
CREATE POLICY tenant_isolation_all ON public.expeditor_orders
  FOR ALL
  USING (organization_id = public.current_organization_id())
  WITH CHECK (organization_id = public.current_organization_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.expeditor_orders TO service_role;

-- 2. Категории транзакций для экспедирования (для каждой существующей организации)
INSERT INTO public.transaction_categories (organization_id, code, name, direction, is_active)
SELECT o.id, 'EXPEDITOR_CARRIER', 'Оплата перевозчику (экспедирование)', 'expense', true
FROM public.organizations o
WHERE NOT EXISTS (
  SELECT 1 FROM public.transaction_categories tc
  WHERE tc.organization_id = o.id AND tc.code = 'EXPEDITOR_CARRIER'
);

INSERT INTO public.transaction_categories (organization_id, code, name, direction, is_active)
SELECT o.id, 'EXPEDITOR_INCOME', 'Экспедиторские услуги (B2B)', 'income', true
FROM public.organizations o
WHERE NOT EXISTS (
  SELECT 1 FROM public.transaction_categories tc
  WHERE tc.organization_id = o.id AND tc.code = 'EXPEDITOR_INCOME'
);

-- 3. Идемпотентный перенос существующих заявок из audit_log
INSERT INTO public.expeditor_orders (
  id,
  organization_id,
  order_number,
  order_date,
  stage,
  doc_type,
  client_type,
  client_id,
  client_name,
  client_inn,
  client_kpp,
  client_ogrn,
  client_legal_address,
  client_passport,
  client_passport_series,
  client_passport_number,
  client_passport_issued_by,
  client_passport_issued_date,
  client_passport_code,
  client_reg_address,
  client_contact,
  client_phone,
  client_email,
  client_ati_code,
  passenger_in_cabin,
  carrier_id,
  carrier_name,
  carrier_inn,
  carrier_ogrnip,
  carrier_passport,
  carrier_reg_address,
  carrier_contact,
  carrier_phone,
  carrier_email,
  carrier_ati_code,
  carrier_account,
  carrier_bank,
  carrier_bik,
  carrier_corr_account,
  carrier_vehicle,
  carrier_reg_number,
  carrier_vin,
  carrier_driver_name,
  carrier_driver_phone,
  carrier_driver_license,
  pickup_route_title,
  pickup_address,
  pickup_points,
  pickup_date_time,
  pickup_contact,
  cargo_description,
  loading_conditions,
  delivery_route_title,
  delivery_address,
  delivery_points,
  delivery_date,
  delivery_contact,
  total_client_price,
  carrier_freight_price,
  payment_scheme,
  deposit_amount,
  deposit_paid,
  deposit_paid_at,
  deposit_terms,
  stage1_amount,
  stage1_terms,
  stage1_paid,
  stage1_paid_at,
  stage2_amount,
  stage2_terms,
  stage2_paid,
  stage2_paid_at,
  penalty_delay_hourly,
  penalty_cancellation,
  non_disclosure_penalty,
  documents,
  docs_signed,
  loaded_confirmed,
  delivered_confirmed,
  is_cancelled,
  cancel_reason,
  cancelled_at,
  notes,
  created_at,
  updated_at
)
SELECT
  a.id,
  a.organization_id,
  COALESCE(NULLIF(a.new_values->>'order_number', ''), '№ ' || left(a.id::text, 6)),
  CASE
    WHEN (a.new_values->>'order_date') ~ '^\d{4}-\d{2}-\d{2}$'
      THEN (a.new_values->>'order_date')::date
    ELSE COALESCE(a.changed_at::date, CURRENT_DATE)
  END,
  LEAST(GREATEST(COALESCE((a.new_values->>'stage')::smallint, 1), 1), 6),
  CASE WHEN a.new_values->>'doc_type' = 'etrn' THEN 'etrn' ELSE 'paper' END,
  CASE WHEN a.new_values->>'client_type' = 'legal' THEN 'legal' ELSE 'individual' END,
  CASE
    WHEN (a.new_values->>'client_id') ~* '^[0-9a-f-]{36}$'
      THEN (a.new_values->>'client_id')::uuid
    ELSE NULL
  END,
  COALESCE(NULLIF(a.new_values->>'client_name', ''), 'Заказчик'),
  COALESCE(a.new_values->>'client_inn', ''),
  COALESCE(a.new_values->>'client_kpp', ''),
  COALESCE(a.new_values->>'client_ogrn', ''),
  COALESCE(a.new_values->>'client_legal_address', ''),
  COALESCE(a.new_values->>'client_passport', ''),
  COALESCE(a.new_values->>'client_passport_series', ''),
  COALESCE(a.new_values->>'client_passport_number', ''),
  COALESCE(a.new_values->>'client_passport_issued_by', ''),
  COALESCE(a.new_values->>'client_passport_issued_date', ''),
  COALESCE(a.new_values->>'client_passport_code', ''),
  COALESCE(a.new_values->>'client_reg_address', ''),
  COALESCE(a.new_values->>'client_contact', ''),
  COALESCE(a.new_values->>'client_phone', ''),
  COALESCE(a.new_values->>'client_email', ''),
  COALESCE(a.new_values->>'client_ati_code', ''),
  COALESCE((a.new_values->>'passenger_in_cabin')::boolean, false),
  CASE
    WHEN (a.new_values->>'carrier_id') ~* '^[0-9a-f-]{36}$'
      THEN (a.new_values->>'carrier_id')::uuid
    ELSE NULL
  END,
  COALESCE(a.new_values->>'carrier_name', ''),
  COALESCE(a.new_values->>'carrier_inn', ''),
  COALESCE(a.new_values->>'carrier_ogrnip', ''),
  COALESCE(a.new_values->>'carrier_passport', ''),
  COALESCE(a.new_values->>'carrier_reg_address', ''),
  COALESCE(a.new_values->>'carrier_contact', ''),
  COALESCE(a.new_values->>'carrier_phone', ''),
  COALESCE(a.new_values->>'carrier_email', ''),
  COALESCE(a.new_values->>'carrier_ati_code', ''),
  COALESCE(a.new_values->>'carrier_account', ''),
  COALESCE(a.new_values->>'carrier_bank', ''),
  COALESCE(a.new_values->>'carrier_bik', ''),
  COALESCE(a.new_values->>'carrier_corr_account', ''),
  COALESCE(a.new_values->>'carrier_vehicle', ''),
  COALESCE(a.new_values->>'carrier_reg_number', ''),
  COALESCE(a.new_values->>'carrier_vin', ''),
  COALESCE(a.new_values->>'carrier_driver_name', ''),
  COALESCE(a.new_values->>'carrier_driver_phone', ''),
  COALESCE(a.new_values->>'carrier_driver_license', ''),
  COALESCE(a.new_values->>'pickup_route_title', ''),
  COALESCE(NULLIF(a.new_values->>'pickup_address', ''), '—'),
  COALESCE(a.new_values->'pickup_points', '[]'::jsonb),
  COALESCE(a.new_values->>'pickup_date_time', ''),
  COALESCE(a.new_values->>'pickup_contact', ''),
  COALESCE(a.new_values->>'cargo_description', ''),
  COALESCE(a.new_values->>'loading_conditions', ''),
  COALESCE(a.new_values->>'delivery_route_title', ''),
  COALESCE(NULLIF(a.new_values->>'delivery_address', ''), '—'),
  COALESCE(a.new_values->'delivery_points', '[]'::jsonb),
  COALESCE(a.new_values->>'delivery_date', ''),
  COALESCE(a.new_values->>'delivery_contact', ''),
  GREATEST(COALESCE(NULLIF(a.new_values->>'total_client_price', '')::numeric, 0), 0),
  GREATEST(COALESCE(NULLIF(a.new_values->>'carrier_freight_price', '')::numeric, 0), 0),
  CASE
    WHEN a.new_values->>'payment_scheme' IN ('two_stage', 'full_prepay', 'full_postpay')
      THEN a.new_values->>'payment_scheme'
    ELSE 'full_postpay'
  END,
  GREATEST(COALESCE(NULLIF(a.new_values->>'deposit_amount', '')::numeric, 0), 0),
  COALESCE((a.new_values->>'deposit_paid')::boolean, false),
  NULLIF(a.new_values->>'deposit_paid_at', '')::timestamptz,
  COALESCE(a.new_values->>'deposit_terms', ''),
  GREATEST(COALESCE(NULLIF(a.new_values->>'stage1_amount', '')::numeric, 0), 0),
  COALESCE(a.new_values->>'stage1_terms', ''),
  COALESCE((a.new_values->>'stage1_paid')::boolean, false),
  NULLIF(a.new_values->>'stage1_paid_at', '')::timestamptz,
  GREATEST(COALESCE(NULLIF(a.new_values->>'stage2_amount', '')::numeric, 0), 0),
  COALESCE(a.new_values->>'stage2_terms', ''),
  COALESCE((a.new_values->>'stage2_paid')::boolean, false),
  NULLIF(a.new_values->>'stage2_paid_at', '')::timestamptz,
  COALESCE(NULLIF(a.new_values->>'penalty_delay_hourly', '')::numeric, 1000),
  COALESCE(NULLIF(a.new_values->>'penalty_cancellation', '')::numeric, 24000),
  COALESCE(NULLIF(a.new_values->>'non_disclosure_penalty', '')::numeric, 200000),
  COALESCE(a.new_values->'documents', '[]'::jsonb),
  COALESCE((a.new_values->>'docs_signed')::boolean, false),
  COALESCE((a.new_values->>'loaded_confirmed')::boolean, false),
  COALESCE((a.new_values->>'delivered_confirmed')::boolean, false),
  COALESCE((a.new_values->>'is_cancelled')::boolean, false),
  COALESCE(a.new_values->>'cancel_reason', ''),
  NULLIF(a.new_values->>'cancelled_at', '')::timestamptz,
  COALESCE(a.new_values->>'notes', ''),
  COALESCE(NULLIF(a.new_values->>'created_at', '')::timestamptz, a.changed_at, now()),
  COALESCE(NULLIF(a.new_values->>'updated_at', '')::timestamptz, a.changed_at, now())
FROM public.audit_log a
WHERE a.table_name = 'ati_expeditor_orders'
  AND NOT EXISTS (
    SELECT 1 FROM public.expeditor_orders eo WHERE eo.id = a.id
  );
