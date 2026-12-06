-- Добавляем категорию «Комиссия банка» (code = COMMISSION) и переносим в неё
-- ранее проведённые комиссии Р/С (СБП, переводы, обслуживание), попавшие в «Прочий расход».

INSERT INTO transaction_categories (id, organization_id, code, name, direction, is_active)
SELECT
  'b0000000-0000-4000-8000-000000000001'::uuid,
  '00000000-0000-4000-8000-000000000001'::uuid,
  'COMMISSION',
  'Комиссия банка',
  'expense',
  true
WHERE NOT EXISTS (
  SELECT 1 FROM transaction_categories
  WHERE organization_id = '00000000-0000-4000-8000-000000000001'::uuid
    AND code = 'COMMISSION'
);

UPDATE transactions t
SET category_id = c_comm.id
FROM transaction_categories c_comm
WHERE c_comm.organization_id = t.organization_id
  AND c_comm.code = 'COMMISSION'
  AND t.direction = 'expense'
  AND t.from_wallet_id = '10000000-0000-0000-0000-000000000001'::uuid
  AND t.category_id = 'df1022df-4ea6-46fc-b9aa-f3c9eb4e7f30'::uuid
  AND (
    t.description ILIKE '%комисси%'
    OR t.description ILIKE '%плата за пополнение%'
    OR t.description ILIKE '%пополнение по операции сбп%'
    OR t.description ILIKE '%плата за обслуживание%'
    OR t.description ILIKE '%плата за перевод%'
    OR t.description ILIKE '%за входящий перевод%'
    OR t.description ILIKE '%тариф банк%'
    OR t.description ILIKE '%смс-информирован%'
    OR t.description ILIKE '%эквайринг%'
  );
