-- ============================================================================
-- Миграция: Двухконтурный учёт топливных пулов (Кубик ДТ / ТК) и статьи OPEX
--
-- Rollback (план отката):
--   ALTER TABLE public.trip_expenses DROP COLUMN IF EXISTS fuel_liters;
--   ALTER TABLE public.transactions DROP COLUMN IF EXISTS fuel_liters;
--   DELETE FROM public.transaction_categories WHERE code IN ('ADVERTISING', 'PAYROLL_OFFICE');
-- ============================================================================

-- 1. Точный учёт литража на расходах рейса и транзакциях пополнения/списания пулов
ALTER TABLE public.trip_expenses
  ADD COLUMN IF NOT EXISTS fuel_liters DECIMAL(10,2);

ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS fuel_liters DECIMAL(10,2);

COMMENT ON COLUMN public.trip_expenses.payment_method IS
  'Способ оплаты расхода рейса: cash (нал из кассы/выручки), driver_personal (свои деньги водителя к возмещению), fuel_card (ТК/карта компании), cube (Кубик ДТ на базе)';

-- 2. Безопасный FK ON DELETE SET NULL для linked_expense_tx_id при возврате/пересчёте рейсов
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'trip_expenses_linked_expense_tx_id_fkey'
  ) THEN
    ALTER TABLE public.trip_expenses
      DROP CONSTRAINT trip_expenses_linked_expense_tx_id_fkey;
  END IF;

  ALTER TABLE public.trip_expenses
    ADD CONSTRAINT trip_expenses_linked_expense_tx_id_fkey
    FOREIGN KEY (linked_expense_tx_id)
    REFERENCES public.transactions(id)
    ON DELETE SET NULL;
END $$;

-- 3. Системные категории сопутствующих и постоянных расходов бизнеса (OPEX) для всех организаций
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'organizations'
  ) THEN
    INSERT INTO public.transaction_categories (organization_id, code, name, direction, is_active)
    SELECT o.id, v.code, v.name, 'expense'::public.transaction_direction, true
    FROM public.organizations o
    CROSS JOIN (
      VALUES
        ('PAYROLL_OFFICE', 'ЗП офиса и управления'),
        ('ADVERTISING', 'Реклама и маркетинг')
    ) AS v(code, name)
    ON CONFLICT (organization_id, code) DO NOTHING;
  END IF;
END $$;
