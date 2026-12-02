# PROJECT_CONTEXT.md — Технический паспорт SALDA

## 1. Общая архитектура и стек

### Бэкенд

- **Язык и рантайм:** TypeScript `5.4.5`, Node.js `>= 20.0.0`, менеджер пакетов `pnpm@10.33.1`, сборка монорепозитория `turbo@2.0.3`.
- **Фреймворк:** Next.js `16.2.4` (App Router Route Handlers — отдельные API-слои в `apps/web/app/api/**` и `apps/miniapp/app/api/**`).
- **Архитектура:** Модульный multi-tenant монолит (B2B SaaS) с разделением на слои:
  1. **API / Transport Layer:** Next.js Route Handlers (`apps/web/app/api/`, `apps/miniapp/app/api/`). Новые роуты используют типизированную обёртку `createApiHandler` (`packages/shared/src/apiHandler.ts`) / `createWebApiHandler` (Rate Limiting, Auth/RBAC, Zod-валидация query/body, единая обработка ошибок + Sentry).
  2. **Domain Service Layer:** `@saldacargo/domain-service` (`packages/service/src/`) — бизнес-логика финансов, телематики, документов, интеграций и настроек организаций.
  3. **Shared / Contracts Layer:** `@saldacargo/shared` (утилиты, фича-флаги, криптография, логгер, расчёты), `@saldacargo/shared-types` (`packages/types/src/`), `@saldacargo/domain-identity`, `@saldacargo/domain-payroll`.
  4. **Data Access Layer:** Прямой доступ через Supabase Admin Client (`createAdminClient()` с `service_role`, обходящий RLS) и SSR-клиент (`@supabase/ssr`).

### Фронтенд

- **Приложения:**
  - `apps/web` (`@saldacargo/web`) — Web Dashboard для руководителя, диспетчера, бухгалтера и мастера СТО (Next.js `16.2.4`, React `19.2.4`, порт `3000`).
  - `apps/miniapp` (`@saldacargo/miniapp`) — MiniApp для мессенджера MAX (кабинеты водителя, механика, грузчика, админа; Next.js `16.2.4`, React `19.2.4`, порт `3001`).
  - `apps/android` — нативный Android-клиент (официально **заморожен** правилами проекта, не развивается).
- **Стейт-менеджмент:** `@tanstack/react-query@5.100.6` (серверный стейт, кэширование и инвалидация запросов), локальный React state (`useState`/`useMemo`), формы — `react-hook-form@7.74.0` + `@hookform/resolvers` + `zod@3.24.4`.
- **UI-библиотека:** Tailwind CSS v4 (`@tailwindcss/postcss`), кастомный пакет `@saldacargo/ui` (`packages/ui/src/`: `class-variance-authority`, `clsx`, `tailwind-merge`, `lucide-react`).
- **Взаимодействие с API:** Исключительно REST JSON (`fetch` к Next.js Route Handlers). GraphQL и WebSockets не используются.

### База данных, кэширование и фоновые задачи

- **СУБД:** PostgreSQL в **Supabase** (Auth, Storage, RLS; `85` SQL-миграций в `supabase/migrations/`).
- **ORM:** Не используется. Запросы идут через `@supabase/supabase-js@2.105.1` (PostgREST). Типы БД генерируются в `packages/types/src/database.types.ts` (прим.: часть новых таблиц, например `orders` и `daily_finance_audits`, отсутствует в сгенерированных типах, из-за чего в роутах широко используется `as any`).
- **Кэширование:** Redis/Upstash отсутствует. Используются:
  - In-memory кэш балансов кошельков (`invalidateWalletsCache` в `packages/service/src/finance/wallets.ts`).
  - In-memory sliding-window rate limiter в `packages/shared/src/rateLimit.ts` (per-instance, сбрасывается при холодном старте serverless-функции).
  - Таблица-кэш в PostgreSQL `telematics_geocode_cache` для кэширования обратного геокодирования OSM/геозон.
- **Очереди и планировщик:** Celery/BullMQ отсутствуют. Фоновые задачи выполняются по расписанию через:
  - **Vercel Cron** (`apps/web/vercel.json`):
    - `GET /api/cron/alerts` (`0 6 * * *` UTC) — утренние алерты в MAX Bot (страховки/ТО документов, просроченная дебиторка 14+ дн., кредиты).
    - `GET /api/cron/official-payroll` (`0 6 * * *` UTC) — официальные начисления ЗП.
    - `GET /api/cron/evening-audit` (`30 16 * * *` UTC / 19:30 локального) — напоминание руководителю о сверке суточного баланса и сейфа.
  - **GitHub Actions Cron** (`.github/workflows/wialon-sync.yml`):
    - `POST /api/cron/wialon-sync` (`*/5 * * * *`) — опрос телематики Wialon каждые 5 минут.

### Инфраструктура и деплой

- **Контейнеризация:** Docker не используется.
- **Хостинг:** Vercel (регион `fra1`, см. `vercel.json`); статический лендинг деплоится на REG.RU через `scripts/deploy/deploy_to_regru.py`.
- **Ключевые секции переменных окружения** (по `.env.example`):
  - **Core Supabase:** `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_PROJECT_REF`.
  - **App URLs:** `NEXT_PUBLIC_WEB_URL`, `NEXT_PUBLIC_MINIAPP_URL`.
  - **Безопасность и Cron:** `AUTH_SESSION_SECRET`, `CRON_SECRET`, `ENCRYPTION_MASTER_KEY`, `ORG_REGISTRATION_INVITE_CODE`.
  - **MAX Bot / MiniApp:** `MAX_BOT_TOKEN`, `MAX_OAUTH_CLIENT_ID`, `MAX_OAUTH_CLIENT_SECRET`, `NEXT_PUBLIC_MAX_BOT_USERNAME`.
  - **Интеграции (env-фоллбэк, в prod хранятся зашифрованными в `organization_integrations`):**
    - Т-Банк Open API (`TBANK_API_TOKEN`, `TBANK_ACCOUNT_NUMBER`),
    - Opti24 / Газпромнефть (`OPTI24_API_URL`, `OPTI24_LOGIN`, `OPTI24_PASSWORD_HASH`, `OPTI24_API_KEY`),
    - Wialon GPS (`WIALON_HOST`, `WIALON_TOKEN`, `WIALON_BASE_LAT`, `WIALON_BASE_LON`, `WIALON_BASE_RADIUS_METERS`, `WIALON_WEBHOOK_SECRET`),
    - Яндекс.Карты (`YANDEX_MAPS_API_KEY`),
    - Email SMTP (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM_NAME`).
  - **Мониторинг:** `SENTRY_DSN`, `NEXT_PUBLIC_SENTRY_DSN`.
  - **REG.RU SFTP:** `REGRU_SFTP_HOST`, `REGRU_SFTP_PORT`, `REGRU_SFTP_USER`, `REGRU_SFTP_PASS`.

---

## 2. Структура проекта и доменная модель

### Дерево основных директорий

```text
/
├── apps/
│   ├── web/                  # Основной Web Dashboard (Next.js 16): страницы app/(dashboard)/*, API app/api/*, UI-фичи features/*
│   ├── miniapp/              # MiniApp для MAX (Next.js 16): интерфейсы водителя, механика, грузчика, админа + свой API-слой
│   └── android/              # Устаревший Android-клиент (заморожен)
├── packages/
│   ├── service/              # Единый доменный слой (@saldacargo/domain-service): телематика, финансы, интеграции, документы
│   ├── shared/               # Общие утилиты (@saldacargo/shared): apiHandler, logger, rateLimit, modules, orgSettings, tripCalc, crypto
│   ├── types/                # Типы БД (database.types.ts), доменные модели (models.ts), enums (enums.ts)
│   ├── ui/                   # Общий UI-кит (@saldacargo/ui): Badge, Button, Money, TripRouteSheet
│   ├── identity/             # Аутентификация MAX
│   └── payroll/              # Расчёт зарплат и ведомостей
├── supabase/
│   ├── migrations/           # 85 SQL-миграций схемы, RLS-политик, грантов и индексов
│   └── seed/                 # Сиды БД
├── scripts/                  # Утилиты деплоя (REG.RU), диагностики БД и импорта
├── e2e/ & tests/             # Playwright E2E и тесты
├── .github/workflows/        # CI (ci.yml) и крон телематики (wialon-sync.yml)
└── docs/ & kb/               # Проектная документация и база знаний
```

### Главные сущности БД и ключевые связи

Все бизнес-таблицы привязаны к тенанту через `organization_id` (Multi-tenancy). Денежные суммы хранятся строками (`numeric` -> `string`), удаление — преимущественно через статусы/soft-delete.

- **Тенанты и доступ:**
  - `organizations` (`enabled_modules`, `settings` JSONB, `is_active`) ↔ `organization_members` ↔ `users` (`roles[]`: `owner`, `admin`, `driver`, `loader`, `mechanic`, `mechanic_lead`, `accountant`, `cleaner`; `max_user_id`, `mechanic_salary_pct`, PIN).
  - `organization_integrations` — зашифрованные настройки интеграций на тенанта (`wialon`, `max_bot`, `tbank`, `smtp` и др.).
  - `legal_entities` — свои юрлица/реквизиты организации.
- **Автопарк и контрагенты:**
  - `assets` (`reg_number`, `short_name`, `status`: `active | repair | reserve | sold | written_off`, `wialon_id`, `odometer_current`, `odometer_offset_km`, `assigned_driver_id`, `notes`) → `asset_types`, `asset_documents`, `driver_documents`, `document_sends`.
  - `counterparties` — клиенты, поставщики, клиенты СТО (`is_legal_entity`).
- **Заявки и рейсы:**
  - `orders` — заявки на перевозку (в т.ч. создаваемые Автопилотом Wialon; `active_trip_id`, `assigned_vehicle_id`, `routes_json`, `raw_parser_payload`, статусы `in_progress`, `pending_review`, `docs_collection`, `completed`).
  - `trips` (`trip_number`, `asset_id`, `driver_id`, `loader_id`, `odometer_start`, `odometer_end`, `status`, `lifecycle_status`, `admin_note`) → 1:N `trip_orders` (выручка, `driver_pay`, `loader_pay`, `payment_method`, `settlement_status`) и 1:N `trip_expenses` (ГСМ, прочие расходы).
- **Финансы и ЗП (двухосный статус: `lifecycle_status` + `settlement_status`):**
  - `wallets` (`bank_account`, `cash_register`, `fuel_card`, `driver_accountable`, `owner_personal`) — балансы динамические, считаются из `transactions`.
  - `transactions` (`direction`: `income | expense | transfer`, `from_wallet_id`, `to_wallet_id`, `category_id`, `trip_id`, `service_order_id`, `related_user_id`, `idempotency_key`) → `transaction_categories`.
  - `manual_receivables`, `receivable_follow_ups`, `cash_collections`, `loans`, `daily_finance_audits`, `payroll_periods`, `payroll_rules`.
- **Гараж (СТО) и склад:**
  - `service_orders` (`order_number`, `machine_type`: `own | client`, `asset_id`, `client_vehicle_id`, `assigned_mechanic_id`, `second_mechanic_id`, `status`, `lifecycle_status`, `payment_received`) → 1:N `service_order_works` (→ `work_catalog`, `work_time_logs`) и 1:N `service_order_parts` (→ `parts`).
  - `repair_requests` (заявки водителей на ремонт → `fault_catalog`, `service_order_id`), `defect_log`, `maintenance_items`, `maintenance_regulations`, `part_movements`, `purchase_requests`, `client_vehicles`, `client_vehicle_maintenance_rules`, `client_vehicle_recommendations`, `sto_settings`.
- **Телематика и аудит:**
  - `vehicle_telematics_state` (текущее состояние FSM + lease-lock `locked_until`/`locked_by` на каждое ТС), `telematics_events` (лог решений автопилота), `telematics_geocode_cache` (кэш геокодирования), `audit_log`.

### Модули и разделы приложения

В системе 6 фича-флагов модулей (`packages/shared/src/modules.ts`): `transport`, `garage`, `expeditor`, `warehouse`, `payroll`, `finance`.

- **Web Dashboard (`apps/web/app/(dashboard)/`):**
  - `/` — сводная аналитика.
  - `/orders` — заявки и диспетчеризация (в т.ч. парсинг документов, ТН/ЭТРН/путевой лист 4-С).
  - `/deliveries` — доставки и публичные заявки.
  - `/review` — **Ревью** (приёмка и финансовый аудит рейсов и заказ-нарядов СТО).
  - `/fleet` — автопарк, статусы ТС, документы, одометры.
  - `/garage` — **Гараж (СТО)**, заказ-наряды, заявки на ремонт, ТО, склад запчастей, клиентские ТС.
  - `/ati` — экспедиция и АТИ-заявки.
  - `/finance` — ДДС, кошельки, сверка выписок Т-Банк, суточный контроль сейфа.
  - `/receivables` и `/payables` — дебиторская и кредиторская задолженность.
  - `/loans` — кредиты и лизинг.
  - `/staff` — сотрудники, ЗП, авансы, смены, расчёты.
  - `/counterparties` — база контрагентов и объединение дублей.
  - `/send-docs` — пакетная отправка документов/пропусков по email.
  - `/retro` — ретро-ввод рейсов.
  - `/settings` — настройки организации, юрлиц, модулей и интеграций.
- **MiniApp (`apps/miniapp/app/`):** мобильные кабинеты для ролей `driver` (`/driver/*`, `/trip/*`), `mechanic` (`/(mechanic)/mechanic/*`), `loader` (`/loader`), `admin` (`/admin/*`).

---

## 3. Глубокий разбор проблемных модулей

### 3.1. Раздел «Гараж (СТО)»

#### Модели данных

- **`service_orders`**: заказ-наряды для своих (`machine_type = 'own'`, связь с `assets`) и сторонних (`machine_type = 'client'`, связь с `client_vehicles` + денормализованные `client_vehicle_*`, `client_name`, `client_phone`) машин. Имеет два статуса: операционный `status` (`created | in_progress | completed | cancelled`) и учётный `lifecycle_status` (`draft | approved | returned | cancelled`), плюс флаг `payment_received`, `mechanic_pay`, `second_mechanic_pay`, `odometer_start/end`.
- **`service_order_works`**: работы в наряде (`work_catalog_id` или `custom_work_name`, `norm_minutes`, `actual_minutes`, `price_client`, `mechanic_id`, `second_mechanic_id`, `status`, `salary_paid`, `notes`). К ним привязаны таймеры `work_time_logs`.
- **`service_order_parts`**: запчасти в наряде (`part_id` или `custom_part_name`, `quantity`, `unit_price`, `client_price`, `status`). Складской учёт: `parts`, `part_movements`, `purchase_requests`.
- **`repair_requests`**: заявки водителей на ремонт (`status`: `new | approved | rejected`, `fault_catalog_id`, `custom_description`, `service_json` — JSON от ИИ с готовым списком работ/запчастей, `service_order_id`).
- **`maintenance_items` / `maintenance_regulations`**: регламентное ТО по пробегу (`interval_km`, `next_due_km`) и времени (`interval_months`, `next_due_at`), `alert_status` (`ok | soon | overdue | active_order`).
- **`sto_settings`**: нормо-час для клиентов (`hourly_rate`, дефолт `2000`) и для своего парка (`hourly_rate_own`, дефолт `1600`).

#### Бизнес-логика ремонтов и статуса ТС

1. **Создание наряда:**
   - Из заявки водителя (`PATCH /api/garage/repair-requests/[id]` с `action: 'approve'`): создаётся `service_orders` (`status: 'in_progress'`, `lifecycle_status: 'draft'`, `payment_received: true`), переносятся работы/запчасти из `service_json` (приоритет) или `work_catalog`.
   - Вручную в Web (`POST /api/garage/orders`): поддерживает внутренний наряд и **сторонний сервис** (`is_external: true` — сразу создаётся в `status: 'completed'`, `lifecycle_status: 'approved'` и генерирует расходную транзакцию на сторонний ремонт).
2. **Выполнение механиком (MiniApp):** механик работает с нарядом через `/api/mechanic/orders/[id]/*` (claim, start/stop/complete работы, добавление допработ/запчастей). При закрытии (`PATCH /api/mechanic/orders/[id]` со `status: 'completed'`) проверяется наличие ≥1 работы, обязательный одометр для клиентских авто и при работах по замене масла/фильтров (`isOilOrFilterWork`), незавершённые работы авто-закрываются, наряд уходит в `lifecycle_status = 'draft'` (на проверку в «Ревью»).
3. **Утверждение / Закрытие / Возврат (`PATCH /api/garage/orders/[id]`):**
   - `action: 'approve_works'`: промежуточная приёмка выполненных работ в открытом наряде — дописывает маркер `[reviewed]` в текстовое поле `service_order_works.notes`.
   - `action: 'approve'`: переводит наряд в `status: 'completed', lifecycle_status: 'approved'`. Обновляет `odometer_current` в `assets` (а при замене масла/фильтров парсит и перезаписывает JSON-тег `[DOCS_DATA:{...}]` в `assets.notes`, проставляя `oil_last_km` и `oil_last_date`). Для клиентских ТС при `payment_received === true` создаёт доходную транзакцию выручки. Для механиков начисляет ЗП (ручные `mechanic_pays` или авторасчёт от `price_client` / `norm_minutes * hourlyRate` × `mechanic_salary_pct`, при 2 механиках цена делится пополам) в `transactions` (`settlement_status: 'pending'`, `from_wallet_id: null`) и ставит `salary_paid = true`.
   - `action: 'return'`: возвращает наряд в `status: 'in_progress'`, удаляет все связанные `transactions` по `service_order_id` и сбрасывает `salary_paid = false`.
4. **Статус автомобиля (`assets.status`):**
   - **Важный факт из кода:** несмотря на наличие значения `'repair'` в ENUM `asset_status`, **ни один роут в Гараже или MiniApp механика НЕ переводит `assets.status` в `'repair'` при создании наряда и НЕ возвращает в `'active'` при закрытии**. Статус машины меняется только вручную в разделе «Автопарк» (`/api/fleet/[id]`).

#### Фоновые задачи и вебхуки

- Отдельных кронов или вебхуков для Гаража/ТО нет. Статусы ТО (`ok | soon | overdue`) в `maintenance_items` пересчитываются **лениво** в памяти при каждом `GET /api/garage/maintenance` на основе `assets.odometer_current` и текущей даты.

#### Потенциальные узкие места и баги

- **Критическая дыра безопасности и multi-tenancy:** `GET`, `PATCH`, `DELETE` в `apps/web/app/api/garage/orders/route.ts` и `apps/web/app/api/garage/orders/[id]/route.ts` используют `createAdminClient()` (обход RLS), **не проверяют сессию/RBAC** (в `GET` вообще нет вызова `getVerifiedWebSession()`, в `POST`/`PATCH` фоллбэк на `DEFAULT_ORGANIZATION_ID`) и **не фильтруют выборки/удаления по `organization_id`**. На `DELETE` стоит хардкод-пароль `body.password !== '9111'`.
- **Race condition при утверждении (`approve`):** проверка `if (order.lifecycle_status === 'approved')` выполняется в JS после `SELECT`, без атомарного `UPDATE ... WHERE lifecycle_status != 'approved'`. Двойной клик или параллельный запрос создаст дубли транзакций ЗП и выручки (т.к. `idempotency_key: crypto.randomUUID()` каждый раз новый).
- **Отсутствие SQL-транзакций:** операции `edit_order`, `approve`, `return`, `DELETE` выполняют 4–7 последовательных запросов (`delete` -> `insert` -> `update`). Ошибка на середине оставляет наряд без работ/запчастей или с «висящими» транзакциями.
- **Хардкод UUID кошельков и категорий:** в `orders/route.ts` и `orders/[id]/route.ts` зашиты UUID `REPAIR_EXTERNAL_CAT`, `CAT_SERVICE_REVENUE`, `CAT_PAYROLL_MECHANIC`, `GARAGE_WALLET_ID` (`...0005`), сейф (`...0002`), что ломает работу для других организаций-тенантов.
- **Метаданные в текстовых полях:** даты `started_at`/`completed_at` сериализуются в `admin_note`/`mechanic_note` (через `formatOrderDatesNote`), процент ЗП `[salary_pct:XX]` и флаг `[reviewed]` — в `service_order_works.notes`, данные о масле `[DOCS_DATA:{...}]` — в `assets.notes`.
- **Рассинхрон со складом:** `POST /api/garage/orders/[id]/parts` добавляет запчасть как `custom_part_name` без списания остатков из `parts` и без записи в `part_movements`.

#### Ключевые файлы

- Web API: `apps/web/app/api/garage/orders/route.ts`, `apps/web/app/api/garage/orders/[id]/route.ts`, `apps/web/app/api/garage/repair-requests/[id]/route.ts`, `apps/web/app/api/garage/maintenance/route.ts`, `apps/web/app/api/garage/orders/[id]/parts/route.ts`.
- MiniApp API: `apps/miniapp/app/api/mechanic/orders/[id]/route.ts` и подроуты `work/[workId]/{start,stop,complete}`, `claim`, `parts`.
- Frontend: `apps/web/app/(dashboard)/garage/page.tsx`, `apps/web/features/garage/{orders,clients,maintenance,settings}/*`, `apps/miniapp/app/(mechanic)/mechanic/*`.

---

### 3.2. Раздел «Ревью»

#### Бизнес-логика из кода

«Ревью» (`apps/web/app/(dashboard)/review/page.tsx`) — это **единый центр операционно-финансовой приёмки и аудита** для директора/администратора. Внутри две вкладки-секции (`reviewSection`):

1. **`auto` (Автопарк и ПРР):** проверка завершённых рейсов водителей (`trips` + `trip_orders` + `trip_expenses`) перед проведением в финансовый учёт.
2. **`garage` (Гараж/СТО):** проверка закрытых заказ-нарядов (`service_orders` в `lifecycle_status = 'draft'`) и открытых нарядов, в которых механики завершили неоплаченные работы без тега `[reviewed]`.

Три режима работы (`mode`):

- `review` — очередь на проверку (`trips` в `status = 'completed'` и `lifecycle_status IN ('draft', 'returned')`; `service_orders` через `filter=review`).
- `active` — текущие рейсы в пути (`status = 'in_progress', lifecycle_status = 'draft'`) и открытые наряды СТО.
- `history` — утверждённый архив (`approved`) с группировкой по машинам за день / неделю / месяц и поиском по номеру рейса.

#### Что проверяется, аудит и отчёты

- **Аудит ГСМ (`auditTripFuel` -> `apps/web/features/review/trip-card/TripAuditModals.tsx`):** сверяет заправленные литры, пробег рейса, норму расхода (л/100км), ёмкость бака и расчётный остаток топлива (опирается на ручную калибровку бака в `assets.notes` -> `[DOCS_DATA]`). При утверждении рейса остаток пересчитывается и сохраняется обратно в `assets.notes`.
- **Аудит телеметрии Wialon (`GET/POST /api/trips/[id]/wialon-telematics` -> `TripWialonAuditModal`):** сравнивает введённый водителем пробег с данными Wialon CAN/GPS. Если расхождение `> 5 км`, подсвечивается предупреждение. Кнопка «Применить Wialon» перезаписывает `odometer_start/end` рейса и `assets.odometer_current`, пересчитывает ЗП водителя (`10 ₽/км + 1000 ₽/день`) и нормативный ГСМ (`18 л/100км @ 82 ₽/л`), дописывает тег `[WIALON_AUDIT:{...}]` в `trips.admin_note` и вызывает `syncTripFinancials`.
- **Утверждение рейса (`POST /api/trips/[id]/approve`):**
  - Переводит `trips`, `trip_orders` и связанные `transactions` в `lifecycle_status = 'approved'`.
  - **Защита дебиторки:** для юрлиц (`counterparty.is_legal_entity`) и строгих контрагентов (`isNoCashCounterparty` / `isStrictDocCounterparty`) принудительно меняет оплату с `cash`/`qr` на `bank_invoice` (или `debt_cash`) с `settlement_status = 'pending'`.
  - Синхронизирует связанные заявки в `orders`: для строгих контрагентов переводит в `docs_collection` (`syncStrictOrdersForTrip`), для остальных — в `completed`.
  - Вызывает `syncTripFinancials` (генерация/синхронизация транзакций выручки, ФОТ, расходов) и сбрасывает кэш кошельков (`invalidateWalletsCache`).
- **Возврат на доработку (`POST /api/trips/[id]/return`):** удаляет все `transactions` по `trip_id` (и по `ilike('%рейс №...')`), переводит `trips` в `lifecycle_status = 'returned'`, `trip_orders` в `draft`, `orders` в `pending_review`.
- **Агрегация P&L по ТС (`apps/web/features/review/fleetAggregation.ts`):** на клиенте сводит рейсы + ремонты СТО (`machine_type = 'own'`) по каждому автомобилю: выручка, собранная выручка, дебиторка, ФОТ водителя/грузчиков, ГСМ, ремонты (запчасти + ЗП механиков), чистая прибыль.
- **Права доступа:** `POST /api/trips/[id]/approve` и `return` защищены `createWebApiHandler` (`roles: ['admin', 'owner']`, `requiredModule: 'transport'`).

#### Фоновые задачи

- Смежный вечерний финансовый контроль — крон `apps/web/app/api/cron/evening-audit/route.ts` (`30 16 * * *` UTC): проверяет таблицу `daily_finance_audits` за сегодня и при отсутствии подтверждения отправляет в MAX Bot расчётные остатки сейфа, банка и топливных карт.

#### Потенциальные узкие места и баги

- **Нет Auth и tenant-фильтрации на чтение:** `GET /api/trips` (`apps/web/app/api/trips/route.ts`) и `GET/POST /api/trips/[id]/wialon-telematics` используют `createAdminClient()` **без проверки авторизации и без `.eq('organization_id', ...)`**.
- **Синтетический одометр при утверждении:** в `apps/web/app/api/trips/[id]/approve/route.ts` (строки 110–126), если у рейса не заполнен или нулевой одометр, система **не блокирует утверждение**, а молча подставляет `curOdoStart + 350` (или `120500 -> 120850`!), искажая пробег, ЗП и норму ГСМ.
- **Хардкод бизнес-правил и тарифов:**
  - В `approve/route.ts:132` захардкожена фамилия владельца (`driverName.toLowerCase().includes('нигамедьянов')`) и `CAT_FUEL_ID`.
  - В `wialon-telematics/route.ts` захардкожены ставки `10 ₽/км`, `1000 ₽/день`, `18 л/100км`, `82 ₽/л`, подпись `(Валдай)` и `CAT_FUEL_ID` — не зависят от `orgSettings` и типа ТС.
- **Обрезка окна ревью 60 днями:** `GET /api/trips` (режим `draft`) фильтрует `created_at >= now - 60 days`; старые незакрытые рейсы бесшумно исчезают из очереди ревью.
- **Нет транзакционности при `approve`/`return`:** при ошибке на середине `return` транзакции могут быть удалены, а статус рейса — не обновлён.

#### Ключевые файлы

- API: `apps/web/app/api/trips/route.ts`, `apps/web/app/api/trips/[id]/approve/route.ts`, `apps/web/app/api/trips/[id]/return/route.ts`, `apps/web/app/api/trips/[id]/wialon-telematics/route.ts`, `apps/web/app/api/cron/evening-audit/route.ts`.
- Domain: `packages/service/src/finance/tripFinancials.ts`, `packages/shared/src/tripCalc.ts`.
- Frontend: `apps/web/app/(dashboard)/review/page.tsx`, `apps/web/features/review/fleetAggregation.ts`, `apps/web/features/review/trip-card/TripAuditModals.tsx`, `apps/web/features/review/{trip-card,garage-order}/*`.

---

### 3.3. Интеграция с Wialon (отслеживание и автоматический контроль ТС)

#### Подключение к Wialon API

- **Транспорт:** Прямой HTTP/REST к `<host>/wialon/ajax.html` без SDK (класс `WialonTelematicsProvider` в `packages/service/src/providers/telematics/wialonProvider.ts`, таймаут `10s` / `15s` для треков).
- **Авторизация и `eid`:** токен и хост берутся из таблицы `organization_integrations` (провайдер `'wialon'`, дефолтный хост `https://host.local4.wialon.host`). Логин через `svc=token/login`, полученный `eid` кэшируется в поле экземпляра `this.sessionId` в рамках одного цикла запроса/крона. **Автоматического переподключения (re-login) при истечении `eid` (ошибка Wialon `code 1`) внутри цикла нет.**

#### Какие данные забираются и как часто

- **Забираемые данные:**
  - Снимки объектов (`core/search_items`, `itemsType: 'avl_unit'`, флаги `1+256+1024+4096+0x80000`): координаты (`pos.y`, `pos.x`), скорость (`pos.s`), timestamp (`pos.t`), спутники (`pos.sc`), одометр (`lmsg.p.mileage ?? can_mileage ?? cnm`, с нормализацией `> 2_000_000` -> деление на 1000), зажигание (`ign | ignition | engine_on | pwr_ext`). **Моточасы и датчики уровня топлива (ДУТ) из Wialon не забираются.**
  - Исторические треки (`messages/load_interval`): чанкованная выгрузка по `5 000` сообщений, максимум `6` страниц (`30 000` сообщений за запрос).
  - Геозоны (`core/search_items`, `itemsType: 'avl_resource'`).
- **Режимы и частота:**
  1. **Polling (Cron):** GitHub Actions (`.github/workflows/wialon-sync.yml`) каждые **5 минут** (`*/5 * * * *`) дёргает `POST /api/cron/wialon-sync` (общий бюджет времени `45s`, параллелизм `concurrency = 3` машины на организацию). Также доступен ручной запуск с UI (`?view=1` или без флага).
  2. **Webhooks:** `GET`/`POST /api/webhooks/wialon` (`apps/web/app/api/webhooks/wialon/route.ts`) — принимает уведомления Wialon о входе/выходе из геозоны базы, парсит текст/поля (`departure`/`arrival`), дозапрашивает актуальный снимок из Wialon API и прогоняет через тот же движок `processVehicleSnapshot`.
  3. **On-demand (Ревью):** `GET/POST /api/trips/[id]/wialon-telematics` — точечная сверка пробега рейса.

#### Как работает автоматический контроль (Autopilot v2)

Ядро — чистый конечный автомат (`packages/service/src/telematics/stateMachine.ts`) + оркестратор (`packages/service/src/telematics/autopilotEngine.ts`) + исполнитель команд (`packages/service/src/telematics/tripCommands.ts`).
Состояние каждой машины хранится в `vehicle_telematics_state` (`AT_BASE | EN_ROUTE | AT_STOP | IN_BASE_TRANSIT`) с **lease-lock** (`locked_until = now + 60s`, `locked_by`) для защиты от гонки cron ↔ webhook. Все решения пишутся в `telematics_events`.

**Фактически реализованные правила и действия:**

1. **Фильтрация GPS-шума и устаревших данных:** отбрасывание координат `(0,0)` / невалидных и устаревших пакетов (`msgAge > max_gps_age_min`).
2. **Открытие рейса (`OPEN_TRIP`):** выход за пределы геозоны базы с гистерезисом (`distBaseM >= radius_m + departure_hysteresis_m`), либо 2 последовательных подтверждения в движении (`speed >= min_moving_speed_kmh`), либо webhook `departure`. Автоматически создаёт `orders` + `trips` (`status: 'in_progress'`).
3. **Детекция и запись стоянок (`RECORD_STOP`):** для активного рейса догружается трек и прогоняется через `detectStopsFromTrack` (`packages/service/src/telematics/stopDetector.ts`): пространственный кластер радиусом `stop_cluster_radius_m`, отсечение GPS-телепортов (`impliedKmh > 220`), учёт потери GPS в ангарах/сне трекера. Новые остановки геокодируются через `telematics_geocode_cache` -> известные геозоны из `orgSettings` -> OSM Nominatim. Техстоянки (АЗС/кафе) и короткие остановки отфильтровываются; подтверждённые пишутся в `orders.routes_json` с идемпотентным ключом `stopKey = tripId:latGrid:lonGrid:timeBucket30m`.
4. **Транзитный заезд на базу (`ENTER_TRANSIT` / `RESUME_FROM_TRANSIT`):** если машина выехала на восток (напр. погрузка на карьере), вернулась на базу без выгрузки и не уходила на запад — рейс не закрывается, машина переходит в `IN_BASE_TRANSIT` на срок до `max_transit_hours` (напр. 36ч). При превышении лимита — принудительное `CLOSE_TRIP_TO_REVIEW` (`transit_timeout`).
5. **Закрытие рейса на ревью (`CLOSE_TRIP_TO_REVIEW`):** при возврате в геозону базы и подтверждении (anti-bounce `arrival_confirm_min` или webhook `arrival`) рейс закрывается (`status: 'completed'`, `lifecycle_status: 'draft'`) и попадает в раздел «Ревью».

_Примечание:_ правил автоматического контроля **превышения скорости**, **отклонения от маршрута**, **простоев с алертами** или **автоматического триггера ТО по пробегу Wialon** в коде **нет**.

#### Маппинг объектов Wialon -> `assets`

Реализован в `matchAssetToSnapshot` (`packages/service/src/telematics/autopilotEngine.ts`, строки 450–471) и `findOrgAsset` (`apps/web/app/api/webhooks/wialon/route.ts`, строки 144–180):

1. Приоритет 1: точное совпадение `assets.wialon_id === String(externalUnitId)`.
2. Приоритет 2 (fallback): нормализация госномера (`normalizePlate`: верхний регистр, унификация кириллицы/латиницы) — точное или подстрочное совпадение `reg_number` с именем юнита Wialon (`unitName`).
3. Приоритет 3 (fallback): подстрочное совпадение `short_name` (если длина `>= 3` символов) с `unitName`.
   Выбираются только активы со `status = 'active'`.

#### Потенциальные узкие места и баги

- **Раздвоение реализации (Legacy vs Autopilot v2):** параллельно с новым multi-tenant `packages/service/src/telematics/*` в репозитории остаётся legacy-модуль `packages/service/src/orders/wialonTracker.ts` (1566 строк) и `wialonOrderSync.ts` с хардкодом координат (Верхняя Салда, Шайтанка, Маминское) и `GEOSTROY_CLIENT_ID`. Он до сих пор вызывается из `/api/trips/[id]/wialon-telematics` (`fetchTripWialonMileage`).
- **Рассинхрон состояния FSM при сбое команды:** в `processVehicleSnapshot` (`packages/service/src/telematics/autopilotEngine.ts`, строки 383–444) переменная `nextState = evaluation.nextState` перезаписывается **до** цикла выполнения команд `executeAutopilotCommand`, а `finally` всегда сохраняет `nextState` в `vehicle_telematics_state`. Если команда `OPEN_TRIP` или `CLOSE_TRIP_TO_REVIEW` упадёт с ошибкой БД, состояние в `vehicle_telematics_state` всё равно переключится (напр. в `EN_ROUTE` без реального рейса).
- **Тихий обрыв загрузки трека:** в `WialonTelematicsProvider.fetchTrack` (`packages/service/src/providers/telematics/wialonProvider.ts`, строки 235–237) при `!res.ok` или `data.error` (включая истекший `eid`) цикл просто делает `break` без ретрая и без выброса ошибки — детектор остановок получает обрезанный трек.
- **Опциональная проверка секрета вебхука:** в `webhooks/wialon/route.ts:253` (`if (expectedSecret && providedSecret !== expectedSecret)`), если у организации не задан `webhook_secret` / `WIALON_WEBHOOK_SECRET`, эндпоинт открыт для неавторизованных вызовов.
- **Ложные срабатывания маппинга и пропуск ТС в статусе `repair`/`reserve`:** подстрочный поиск по `short_name` (`>= 3` символов) без `wialon_id` может сматчить не ту машину; машины не в статусе `active` полностью игнорируются синхронизацией.
- **Нестабильность расписания GitHub Actions:** `cron: '*/5 * * * *'` в GitHub Actions в пиковые часы может задерживаться на 5–20 минут, а URL веб-приложения захардкожен в `.github/workflows/wialon-sync.yml`.

#### Ключевые файлы

- Провайдер и движок v2: `packages/service/src/providers/telematics/wialonProvider.ts`, `packages/service/src/telematics/autopilotEngine.ts`, `packages/service/src/telematics/stateMachine.ts`, `packages/service/src/telematics/stopDetector.ts`, `packages/service/src/telematics/tripCommands.ts`, `packages/service/src/telematics/geocodeCache.ts`.
- API и кроны: `apps/web/app/api/cron/wialon-sync/route.ts`, `apps/web/app/api/webhooks/wialon/route.ts`, `apps/web/app/api/telematics/diagnostics/route.ts`, `.github/workflows/wialon-sync.yml`.
- Legacy-слой: `packages/service/src/orders/wialonTracker.ts`, `packages/service/src/orders/wialonOrderSync.ts`.

---

## 4. Известные проблемы и логирование

### Маркеры `TODO` / `FIXME` / `HACK`

- В трёх целевых модулях (**Гараж**, **Ревью**, **Wialon**) явных комментариев `TODO` / `FIXME` / `HACK` / `XXX` **не найдено**.
- Единственный `TODO` в кодовой базе находится в слое авторизации MiniApp: `apps/miniapp/lib/auth/max-auth.ts:11` — `TODO (после MVP): реализовать реальную проверку подписи МАХ.`

### Логирование ошибок и мониторинг

- **Структурированный логгер:** `packages/shared/src/logger.ts` (без Winston/Pino/Loguru). Пишет JSON-строки (`ts`, `level`, `msg`, `ctx`, `error`) в `console.log`/`warn`/`error` (в production попадают в **Vercel Logs**). Автоматически маскирует чувствительные поля (`pass`, `pin`, `token`, `secret`, `apikey`, `authorization`, `cookie`, `initdata`, `signature`, `hash` -> `[REDACTED]`) и обрезает stack trace в `production`.
- **Sentry:** без тяжёлого SDK — в `logger.ts` реализована прямая отправка событий в **Sentry Envelope API** (`reportError`), активируется при задании `SENTRY_DSN` или `NEXT_PUBLIC_SENTRY_DSN`. Автоматически вызывается из `createApiHandler` при необработанных 500-ошибках.
- **Алерты по кронам:** `notifyCronFailure` (в `logger.ts`) логирует сбой, отправляет событие в Sentry и рассылает сообщение администраторам в **MAX Bot**.
- **Аудит в БД:** решения телематики пишутся в `telematics_events`; общие действия — в `audit_log`.
- **Пробел в покрытии:** старые API-роуты (в частности, большинство роутов **Гаража**, `GET /api/trips` и `/api/trips/[id]/wialon-telematics`) не обёрнуты в `createApiHandler`, не шлют ошибки в Sentry и используют обычный `console.error`.
