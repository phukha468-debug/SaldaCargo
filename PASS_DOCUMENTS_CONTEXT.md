# Контекст фичи: Быстрая отправка пакета документов на пропуск

**Статус:** Реализовано, миграция применена к Supabase, выкачено в `main` (коммит `2b7c194`).  
**Дата:** 24.11.2026  
**Платформы:** `apps/web` (Web Dashboard), `apps/miniapp` (MAX MiniApp), общие пакеты `packages/*` (`apps/android` не затрагивался).

---

## 1. Бизнес-задача и утверждённый UX/дизайн

- **Задача:** отправка пакета документов водителя и автомобиля (обычно 2 JPG + 1 DOCX, а также PDF/PNG) на email заказчика для оформления пропусков на въезд в 1–2 клика.
- **Утверждённая компоновка:** **«Две колонки»**
  - **ПК (`apps/web`):** слева выбор заказчика (из справочника с автоподстановкой email или ручной ввод), машины с её документами и водителя с его документами; справа — живой предпросмотр письма (тема, редактируемый текст, подпись с реквизитами компании, чипы вложений) и кнопка отправки с итоговым количеством и весом файлов.
  - **Мобильный (`apps/miniapp`):** те же блоки разбиты на 2 вкладки — **«Файлы»** и **«Письмо и отправка»**.
- **Утверждённая визуальная тема:** **«Т-Банк»** (светло-серый фон `#F6F7F8`, белые карточки `rounded-[18px]`, тонкие границы `#E7E8EA`, жёлтые кнопки основного действия `#FFDD2D` с чёрным текстом `#111111`, мягкие серые бейджи файлов).

---

## 2. База данных и Storage (Supabase)

Миграция: `supabase/migrations/20261124000001_pass_documents_package.sql` (уже применена через `pnpm exec supabase db push`).

1. **`public.driver_documents`** — добавлены колонки:
   - `is_pass_package BOOLEAN NOT NULL DEFAULT true` (включать файл в пакет по умолчанию);
   - `file_size_bytes BIGINT`, `mime_type TEXT`;
   - индекс `(organization_id, driver_id)`.
2. **`public.asset_documents`** — новая таблица документов ТС (СТС, СТС прицепа, ОСАГО и др.):
   - привязка к `public.assets(id)` и `organization_id`;
   - поля `file_name` (оригинальное имя), `file_path`, `file_type`, `file_size_bytes`, `mime_type`, `is_pass_package BOOLEAN NOT NULL DEFAULT true`, `created_at`, `created_by`;
   - включён multi-tenant RLS (`organization_id = public.current_organization_id()`).
3. **`public.document_sends`** — журнал (аудит) отправок:
   - `organization_id`, `sent_by`, `recipient_email`, `counterparty_id`, `asset_id`, `driver_id`, `document_ids (jsonb)`, `subject`, `attachments_count`, `total_size_bytes`, `provider`, `external_message_id`, `created_at`;
   - включён multi-tenant RLS.
4. **Supabase Storage (`driver-documents`):**
   - приватный бакет (`public = false`);
   - лимит **10 МБ на файл** (`file_size_limit = 10485760`);
   - разрешённые форматы: `.jpg`, `.jpeg`, `.png`, `.pdf`, `.docx`;
   - структура путей с изоляцией по тенанту: `{organizationId}/{drivers|assets}/{entityId}/{uuid}.{ext}` (оригинальное имя сохраняется в БД);
   - RLS-политики Storage проверяют префикс `organization_id`.

Типы БД обновлены в `packages/types/src/database.types.ts`, список провайдеров интеграций — в `packages/types/src/models.ts` (добавлен `'smtp'`).

---

## 3. Сервисный слой (`packages/service` и `packages/shared`)

### Почтовые провайдеры (`packages/service/src/providers/email/`)

- `types.ts` — абстрактный интерфейс `EmailProvider`.
- `smtpProvider.ts` — адаптер `SmtpEmailProvider` на **`nodemailer`** (для отправки напрямую с Mail.ru, Яндекс и любого корпоративного SMTP).
- `resendProvider.ts` — адаптер `ResendEmailProvider` и резолвер `resolveEmailProvider(supabase, organizationId)`:
  1. **Приоритет 1:** интеграция `smtp` из `organization_integrations` (секреты шифруются AES-256-GCM).
  2. **Приоритет 2:** интеграция `resend` из `organization_integrations`.
  3. **Dev-фоллбэк (`NODE_ENV !== 'production'`):** переменные `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM_NAME` или `RESEND_API_KEY`, `RESEND_FROM_EMAIL` из `.env.local`.

### Сервис документов (`packages/service/src/documents/`)

- `constants.ts` — лимиты (10 МБ/файл, **20 МБ/пакет**), проверка расширений и MIME-типов (`validateDocumentFile`).
- `emailTemplate.ts` — генерация темы (`Документы для пропуска: ФИО · Госномер`), HTML + plain text тела письма и подписи с реквизитами организации из `organizations` / `legal_entities`.
- `passDocumentsService.ts`:
  - `listEntityDocuments`, `uploadEntityDocument`, `updateEntityDocument`, `deleteEntityDocument`, `getEntityDocumentSignedUrl`;
  - `getPassSendBootstrapData` — одним запросом отдаёт клиентов (`counterparties` с `email`), ТС с документами, водителей с документами, реквизиты компании и последние 5 отправок;
  - `sendPassDocumentsPackage` — проверяет принадлежность всех ID текущей `organization_id`, скачивает файлы напрямую через `supabase.storage.from('driver-documents').download(filePath)` (защита от SSRF), проверяет лимит 20 МБ, отправляет через `EmailProvider` и логирует в `document_sends`.
- Общие Zod-схемы вынесены в `packages/shared/src/passDocumentsSchemas.ts`.

---

## 4. API-роуты

Все роуты работают через `createWebApiHandler` / `createMiniappApiHandler` (проверка сессии, RBAC `['owner', 'admin']`, `organization_id`, `rateLimit`, без `CORS *` и без кросс-доменных запросов MiniApp → Web).

- **Web (`apps/web/app/api/`):**
  - `driver-documents/{list,upload,url,update,delete,send-email}/route.ts`
  - `asset-documents/{list,upload,url,update,delete}/route.ts`
  - `pass-documents/{bootstrap,send}/route.ts`
  - `organization/settings/route.ts` и `organization/integrations/[provider]/route.ts` — добавлен провайдер `smtp`.
- **MiniApp (`apps/miniapp/app/api/admin/`):**
  - `driver-documents/{list,upload,url,update,delete}/route.ts`
  - `pass-documents/{bootstrap,send}/route.ts`

---

## 5. UI и навигация

- **Документы в карточках:**
  - `apps/web/components/EntityDocumentsSection.tsx` — единый компонент загрузки/просмотра/удаления и переключателя `✓ Для пропуска` (поддержка `.jpg`, `.jpeg`, `.png`, `.pdf`, `.docx`).
  - `apps/web/components/DriverDocuments.tsx` — используется в `StaffModal` (`/staff`).
  - `apps/web/components/AssetDocuments.tsx` — встроен в `VehicleEditModal` в `apps/web/app/(dashboard)/fleet/page.tsx` (`/fleet`).
  - `apps/miniapp/components/DriverDocuments.tsx` — переведён на локальные `/api/admin/driver-documents/*`, добавлены `.docx` и переключатель `✓ Пропуск`.
- **Экраны отправки:**
  - Web: `apps/web/app/(dashboard)/send-docs/page.tsx` + `apps/web/features/send-docs/SendDocsWorkspace.tsx`.
  - MiniApp: `apps/miniapp/app/admin/send-docs/page.tsx`.
- **Навигация:**
  - Web (`apps/web/app/(dashboard)/layout.tsx`): пункт **«Отправить документы»** (`/send-docs`, модули `transport`, `expeditor`).
  - MiniApp (`apps/miniapp/app/admin/layout.tsx`): пункт **«Документы»** (`/admin/send-docs`, модуль `transport`).
  - MiniApp (`apps/miniapp/app/admin/page.tsx`): жёлтая кнопка быстрого перехода **«Отправить документы на пропуск →»** на главном экране.
- **Настройки интеграции:**
  - `apps/web/app/(dashboard)/settings/IntegrationConfigModal.tsx` — добавлена карточка **«Почта SMTP (Mail.ru / Яндекс)»** (поля `host`, `port`, `user`, `pass`, `from_name`) и поле `from_email` для `resend`.

---

## 6. Настройка почты Mail.ru в продакшене

1. В Mail.ru ID открыть **Безопасность → Пароли для внешних приложений** (`https://account.mail.ru/user/2-step-auth/passwords/`) и создать пароль приложения для SALDA.
2. В Web-панели SALDA открыть **Настройки → Интеграции → Почта SMTP (Mail.ru / Яндекс) → Настроить**:
   - Включить интеграцию (`✓`);
   - **SMTP-сервер:** `smtp.mail.ru`
   - **Порт:** `465`
   - **Email ящика (логин):** ваш ящик `@mail.ru`
   - **Пароль для внешнего приложения:** сгенерированный пароль из шага 1
   - **Имя отправителя:** название компании/диспетчерской (опционально)
3. Нажать **«Сохранить»**.
4. Загрузить документы водителей (`/staff`) и ТС (`/fleet`), после чего отправлять пакеты через **«Отправить документы»** (`/send-docs` или `/admin/send-docs`).
