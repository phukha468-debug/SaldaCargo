-- Вынос клиентских ключевых слов поставщиков ТК501 из кода классификатора
-- (`packages/service/src/finance/poolClassification.ts` и `apps/web/app/(dashboard)/finance/page.tsx`)
-- в настройки организации Тенанта №1 (`organizations.settings.finance.expense_keyword_rules`).
-- Миграция идемпотентна: не перезаписывает уже настроенные вручную правила.

UPDATE public.organizations
SET
  settings = jsonb_set(
    jsonb_set(
      COALESCE(settings, '{}'::jsonb),
      '{finance}',
      COALESCE(settings -> 'finance', '{}'::jsonb),
      true
    ),
    '{finance,expense_keyword_rules}',
    jsonb_build_object(
      'fuel', jsonb_build_array('дерябин'),
      'parts_repair', jsonb_build_array('ромашин', 'новиков')
    ) || COALESCE(settings -> 'finance' -> 'expense_keyword_rules', '{}'::jsonb),
    true
  ),
  updated_at = NOW()
WHERE id = '00000000-0000-4000-8000-000000000001';
