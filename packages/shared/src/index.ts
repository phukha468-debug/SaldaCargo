// Утилиты, которые используются во ВСЕХ модулях

import { v4 as uuidv4 } from 'uuid';
import * as crypto from 'crypto';
import { matchesAnyOrgPattern, type OrganizationSettings } from './orgSettings';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Проверяет, является ли строка валидным UUID (формат PostgreSQL `uuid`).
 */
export function isValidUuid(value: string | null | undefined): value is string {
  return typeof value === 'string' && UUID_REGEX.test(value);
}

/**
 * Генерирует детерминированный UUID на основе сида (строки).
 * Защищает от задвоений в БД за счёт PostgreSQL UNIQUE ограничения на idempotency_key.
 */
export function generateDeterministicUuid(seed: string): string {
  const hash = crypto.createHash('md5').update(seed).digest('hex');
  return [
    hash.substring(0, 8),
    hash.substring(8, 12),
    '4' + hash.substring(13, 16),
    '8' + hash.substring(17, 20),
    hash.substring(20, 32),
  ].join('-');
}

/**
 * Гарантирует валидный PostgreSQL UUID для колонки `idempotency_key`:
 * если переданная строка уже UUID — возвращает её без изменений,
 * иначе детерминированно преобразует в UUID v4.
 */
export function toIdempotencyUuid(seed: string): string {
  return isValidUuid(seed) ? seed : generateDeterministicUuid(seed);
}

/**
 * Генерирует idempotency_key при открытии формы.
 * Передаётся с каждой мутацией чтобы сервер отбрасывал дубли.
 */
export function generateIdempotencyKey(): string {
  return uuidv4();
}

/**
 * Форматирует деньги для отображения.
 * ВАЖНО: хранение всегда в строке/DECIMAL, никогда в float.
 */
export function formatMoney(amount: string | number): string {
  const num = typeof amount === 'string' ? parseFloat(amount) : amount;
  return new Intl.NumberFormat('ru-RU', {
    style: 'currency',
    currency: 'RUB',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(num);
}

/**
 * Форматирует дату для отображения в UI.
 * Все даты в БД в UTC, отображаем в Asia/Yekaterinburg (UTC+5, Верхняя Салда).
 */
export function formatDate(isoString: string): string {
  const date = new Date(isoString);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const dateOnly = new Date(date.getFullYear(), date.getMonth(), date.getDate());

  if (dateOnly.getTime() === today.getTime()) return 'Сегодня';
  if (dateOnly.getTime() === yesterday.getTime()) return 'Вчера';

  return date.toLocaleDateString('ru-RU', {
    day: 'numeric',
    month: 'short',
    timeZone: 'Asia/Yekaterinburg',
  });
}

/**
 * Форматирует время.
 */
export function formatTime(isoString: string): string {
  return new Date(isoString).toLocaleTimeString('ru-RU', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Yekaterinburg',
  });
}

/**
 * Форматирует продолжительность в минутах → "3ч 47м"
 */
export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}м`;
  if (m === 0) return `${h}ч`;
  return `${h}ч ${m}м`;
}

export interface TripPeriodFormat {
  shortText: string;
  badgeText: string;
  startDayNum: string;
  endDayNum: string;
  startTime: string;
  endTime: string;
  isSameDay: boolean;
  fullPeriodText: string;
  durationText: string;
}

/**
 * Проверяет, имеет ли автомобиль GPS-модуль Wialon.
 * На данный момент GPS-модули установлены строго на 4 Валдаях:
 * 1. А096МВ196 (Unit 11873)
 * 2. О188ТА196 (Unit 11876)
 * 3. У446ВН96 (Unit 11875)
 * 4. У883АР96 (Unit 11874)
 * Только для этих 4 машин фиксируются точные даты и время выезда/возврата по геозонам.
 * Для всех остальных машин дата рейса строго равна дате написания/создания отчёта (created_at).
 */
export function isWialonGpsAsset(
  asset?: { reg_number?: string | null; short_name?: string | null } | string | null,
  orgSettings?: OrganizationSettings,
): boolean {
  if (!asset) return false;
  const reg = typeof asset === 'string' ? asset : asset.reg_number || asset.short_name || '';
  const clean = reg.replace(/[\s\-_]/g, '').toUpperCase();
  if (orgSettings) {
    const plates = orgSettings.fleet_rules.wialon_gps_plates;
    if (plates.length === 0) return false;
    return plates.some((plate) => {
      const normalizedPlate = plate.replace(/[\s\-_]/g, '').toUpperCase();
      return normalizedPlate.length > 0 && clean.includes(normalizedPlate);
    });
  }
  return (
    clean.includes('096') || clean.includes('188') || clean.includes('446') || clean.includes('883')
  );
}

/**
 * Форматирует период рейса: выезд из геозоны -> возврат на базу / попадание на Ревью
 * С соблюдением правила компактности 1 строки (1-Row Priority).
 * Для автомобилей без Wialon GPS дата рейса = дате написания/создания отчёта (created_at) без фальшивых часов/минут выезда.
 */
export function formatTripPeriod(
  startedAt?: string | null,
  endedAt?: string | null,
  options?: {
    createdAt?: string | null;
    asset?: { reg_number?: string | null; short_name?: string | null } | string | null;
    isWialonGps?: boolean;
  },
): TripPeriodFormat {
  const tz = 'Asia/Yekaterinburg';
  const hasGps =
    options?.isWialonGps !== undefined
      ? options.isWialonGps
      : options?.asset !== undefined
        ? isWialonGpsAsset(options.asset)
        : true; // fallback для обратной совместимости

  // Для автомобилей БЕЗ GPS модуля:
  // Дата рейса строго = дате создания отчёта (created_at) без вымышленных временных меток геозоны
  if (!hasGps) {
    const dateSource = options?.createdAt || startedAt;
    if (!dateSource) {
      return {
        shortText: '—',
        badgeText: '',
        startDayNum: '—',
        endDayNum: '—',
        startTime: '',
        endTime: '',
        isSameDay: true,
        fullPeriodText: 'Дата отчёта не указана (без GPS)',
        durationText: '',
      };
    }
    const d = new Date(dateSource);
    const startDay = d.toLocaleDateString('ru-RU', {
      day: 'numeric',
      month: 'short',
      timeZone: tz,
    });
    const startDayNum = d.toLocaleDateString('ru-RU', {
      day: '2-digit',
      month: '2-digit',
      timeZone: tz,
    });
    return {
      shortText: startDay,
      badgeText: '',
      startDayNum,
      endDayNum: startDayNum,
      startTime: '',
      endTime: '',
      isSameDay: true,
      fullPeriodText: `Дата создания отчёта: ${startDayNum}.${d.getFullYear()} (автомобиль без GPS-модуля)`,
      durationText: '',
    };
  }

  if (!startedAt) {
    return {
      shortText: '—',
      badgeText: '',
      startDayNum: '—',
      endDayNum: '—',
      startTime: '',
      endTime: '',
      isSameDay: true,
      fullPeriodText: 'Дата не указана',
      durationText: '',
    };
  }

  const dStart = new Date(startedAt);
  const dEnd = endedAt ? new Date(endedAt) : null;

  const startDay = dStart.toLocaleDateString('ru-RU', {
    day: 'numeric',
    month: 'short',
    timeZone: tz,
  });
  const startDayNum = dStart.toLocaleDateString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    timeZone: tz,
  });
  const startTime = dStart.toLocaleTimeString('ru-RU', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: tz,
  });

  if (!dEnd) {
    return {
      shortText: `Выезд: ${startDay} ${startTime}`,
      badgeText: 'В пути',
      startDayNum,
      endDayNum: 'В пути',
      startTime,
      endTime: '',
      isSameDay: true,
      fullPeriodText: `Выезд из геозоны: ${startDayNum}.${dStart.getFullYear()} ${startTime} (рейс ещё в пути)`,
      durationText: 'В пути',
    };
  }

  const endDayNum = dEnd.toLocaleDateString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    timeZone: tz,
  });
  const endTime = dEnd.toLocaleTimeString('ru-RU', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: tz,
  });

  const isSameDay = startDayNum === endDayNum;
  const diffMinutes = Math.max(1, Math.round((dEnd.getTime() - dStart.getTime()) / (1000 * 60)));
  const durationText = formatDuration(diffMinutes);
  const diffHours = diffMinutes / 60;
  const daysCount = Math.max(1, Math.ceil(diffHours / 24));
  const badgeText = isSameDay ? '1 дн' : `${daysCount} дн`;

  const shortText = isSameDay
    ? `${startDay} (${startTime} ➔ ${endTime})`
    : `${startDayNum} (${startTime}) ➔ ${endDayNum} (${endTime})`;

  const fullPeriodText = `🚀 Выезд из геозоны: ${startDayNum}.${dStart.getFullYear()} в ${startTime}\n🏁 Возврат / На ревью: ${endDayNum}.${dEnd.getFullYear()} в ${endTime}\n⏱ В пути: ${durationText} (${badgeText})`;

  return {
    shortText,
    badgeText,
    startDayNum,
    endDayNum,
    startTime,
    endTime,
    isSameDay,
    fullPeriodText,
    durationText,
  };
}

/**
 * Форматирует российский номер телефона для отображения.
 * "+79991234567" → "+7 (999) 123-45-67"
 * Работает с 10- и 11-значными номерами.
 */
export function formatPhone(raw: string | null | undefined): string {
  if (!raw) return '';
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 11 && (digits.startsWith('7') || digits.startsWith('8'))) {
    const d = digits.slice(1);
    return `+7 (${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6, 8)}-${d.slice(8, 10)}`;
  }
  if (digits.length === 10) {
    return `+7 (${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6, 8)}-${digits.slice(8, 10)}`;
  }
  return raw;
}

/**
 * Складывает денежные строки. Никогда не используй обычный +.
 * Пример: addMoney("100.50", "200.00") → "300.50"
 */
export function addMoney(...amounts: (string | number)[]): string {
  const sum = amounts.reduce<number>((acc, val) => {
    return acc + (typeof val === 'string' ? parseFloat(val) : val);
  }, 0);
  return sum.toFixed(2);
}

// ─── Системные финансовые идентификаторы ─────────────────────────────────────
export const FINANCIAL_WALLETS = {
  BANK: '10000000-0000-0000-0000-000000000001',
  CASH: '10000000-0000-0000-0000-000000000002',
  CARD_LEGACY: '10000000-0000-0000-0000-000000000003',
  FUEL_CARD: '10000000-0000-0000-0000-000000000004',
  FUEL_CUBE: '10000000-0000-0000-0000-000000000006',
} as const;

export const FINANCIAL_CATEGORIES = {
  TRIP_REVENUE: '74008cf7-0527-4e9f-afd2-d232b8f8125a',
  PAYROLL_DRIVER: 'd79213ee-3bc6-4433-b58a-ca7ea1040d00',
  PAYROLL_LOADER: '18792fa8-fda8-472d-8e04-e19d2c6c053c',
  FUEL: '62cebf3f-9982-4cc6-904b-48c6169cf5e4',
  OTHER: 'df1022df-4ea6-46fc-b9aa-f3c9eb4e7f30',
  CASH_COLLECT: '72f677d4-84af-4d0d-a845-a1b63c7ae607',
} as const;

// ─── Нормы расхода топлива (л / 100 км) и кубик (ДТ 1000л) ───────────────────
export const CUBE_FUEL_PRICE_PER_LITER = 60;
export const DIESEL_FUEL_PRICE_PER_LITER = 82; // Актуальная цена ДТ (ТК и наличные)
export const VALDAI_FUEL_RATE_PER_100KM = 18; // Норма расхода топлива для Валдая (л / 100 км)
export const DRIVER_RATE_PER_KM = 10; // Ставка водителя: 10 руб/км
export const DRIVER_PER_DIEM_PER_DAY = 1000; // Суточные водителя: 1000 руб/сутки
export const DEFAULT_FUEL_CONSUMPTION_RATE = 16;

export const FUEL_CONSUMPTION_RATES: Record<string, number> = {
  valdai_6m: 18,
  valdai_5m: 18,
  valdai_dump: 18,
  canter: 18,
  gazelle_4m: 15,
  gazelle_3m: 14,
  gazelle_project: 15,
};

/**
 * Возвращает норму расхода топлива на 100 км для типа или госномера автомобиля
 */
export function getVehicleFuelRate(
  assetTypeCode?: string | null,
  assetInfo?: { short_name?: string | null; reg_number?: string | null } | null,
): number {
  if (assetTypeCode && FUEL_CONSUMPTION_RATES[assetTypeCode]) {
    return FUEL_CONSUMPTION_RATES[assetTypeCode];
  }
  const reg = (assetInfo?.reg_number || '').toUpperCase();
  const name = (assetInfo?.short_name || '').toLowerCase();

  if (
    name.includes('валдай') ||
    reg.includes('096') ||
    reg.includes('188') ||
    reg.includes('446') ||
    reg.includes('883')
  ) {
    return 18;
  }
  if (name.includes('кантер') || reg.includes('661')) {
    return 18;
  }
  if (
    reg.includes('009') ||
    reg.includes('099') ||
    reg.includes('051') ||
    name.includes('некст') ||
    name.includes('next')
  ) {
    return 15;
  }
  if (reg.includes('866') || reg.includes('877') || reg.includes('914')) {
    return 14;
  }
  return DEFAULT_FUEL_CONSUMPTION_RATE;
}

/**
 * Рассчитывает расход топлива из кубика на основе пробега рейса и нормы авто
 */
export function calculateCubeFuel(
  mileageKm: number,
  assetTypeCode?: string | null,
  assetInfo?: { short_name?: string | null; reg_number?: string | null } | null,
  customRate?: number,
) {
  const rate = customRate ?? getVehicleFuelRate(assetTypeCode, assetInfo);
  const km = Math.max(0, Math.round(mileageKm));
  const liters = Math.round((km * rate) / 10) / 10; // округление до 0.1 л
  const amount = Math.round(liters * CUBE_FUEL_PRICE_PER_LITER);
  return {
    km,
    rate,
    liters,
    amount,
    pricePerLiter: CUBE_FUEL_PRICE_PER_LITER,
  };
}

// ─── Аналитика грузчиков (ПРР) ───────────────────────────────────────────────
export const LOADER_PROFIT_START_DATE = '2026-09-01';

export interface OrderLoaderMetrics {
  profit: number; // Чистая прибыль компании с ПРР
  thirdPartyPay: number; // Выплаты сторонним грузчикам
  driverLoaderPay: number; // Доплата водителю за самостоятельную погрузку
  totalPaid: number; // Суммарные выплаты бригаде (ФОТ ПРР)
  loadersPool: number; // Выручка, начисленная клиенту за ПРР
  margin: number; // Маржинальность компании (%)
}

export function isLoaderProfitEligible(tripStartedAt?: string | null): boolean {
  if (!tripStartedAt) return true;
  return tripStartedAt.slice(0, 10) >= LOADER_PROFIT_START_DATE;
}

/**
 * Рассчитывает финансовые метрики грузчиков для заказа.
 *
 * Методология:
 * 1. totalPaid = выплаты сторонним грузчикам + доплата водителю, если грузил сам.
 * 2. Если в заказе выделена ставка машины (driver_car_pay), то машина забирает
 *    свою долю выручки (driver_car_pay / 30%), а остаток суммы заказа — это выручка ПРР.
 * 3. Если ставки машины нет, выручка ПРР берётся по базовой норме (ФОТ грузчиков / 70%).
 * 4. Чистая прибыль = Выручка ПРР - totalPaid.
 */
export function calcOrderLoaderMetrics(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  o: any,
  tripStartedAt?: string | null,
  asset?: {
    short_name?: string | null;
    reg_number?: string | null;
    asset_type_code?: string | null;
    asset_type?: { code?: string | null } | null;
  } | null,
): OrderLoaderMetrics {
  const lp1 = parseFloat(o.loader_pay || '0');
  const lp2 = parseFloat(o.loader2_pay || '0');
  let thirdPartyPay = 0;
  if (Array.isArray(o.loaders_data) && o.loaders_data.length > 0) {
    thirdPartyPay = o.loaders_data.reduce(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (s: number, l: any) => s + (parseFloat(String(l.pay)) || 0),
      0,
    );
  } else {
    thirdPartyPay = lp1 + lp2;
  }
  const driverLoaderPay = o.is_driver_loader ? parseFloat(String(o.driver_loader_pay || '0')) : 0;
  const totalPaid = thirdPartyPay + driverLoaderPay;
  if (totalPaid <= 0) {
    return {
      profit: 0,
      thirdPartyPay: 0,
      driverLoaderPay: 0,
      totalPaid: 0,
      loadersPool: 0,
      margin: 0,
    };
  }

  // 1. Для внутренних нужд компании (ТК501 / ТК510) — это чистый внутренний расход, клиентской выручки и маржи нет
  if (isInternalCounterparty(o.counterparty)) {
    return {
      profit: 0,
      thirdPartyPay,
      driverLoaderPay,
      totalPaid,
      loadersPool: 0,
      margin: 0,
    };
  }

  // 2. До 01.09.2026 система 30% с грузчиков не действовала — маржа компании 0, весь пул шёл рабочим
  if (!isLoaderProfitEligible(tripStartedAt)) {
    return {
      profit: 0,
      thirdPartyPay,
      driverLoaderPay,
      totalPaid,
      loadersPool: totalPaid,
      margin: 0,
    };
  }

  // 3. Для тяжелых грузовиков (Валдаи, Кантер и т.п.) водитель получает фикс/тариф за направление,
  // а не 30% от заказа, поэтому формула деления ставки на 0.3 категорически неприменима!
  if (isTruckAsset(asset)) {
    return {
      profit: 0,
      thirdPartyPay,
      driverLoaderPay,
      totalPaid,
      loadersPool: totalPaid,
      margin: 0,
    };
  }

  // 4. Для Газелей: почасовой пул или расчёт из ставки авто 30%
  const dcp = parseFloat(String(o.driver_car_pay || '0'));
  const amt = parseFloat(o.amount || '0');
  let loadersPool = 0;
  if (dcp > 0 && amt > 0) {
    const mPool = Math.round(dcp / 0.3);
    loadersPool = Math.max(0, amt - mPool);
  }
  if (loadersPool < totalPaid) {
    loadersPool = Math.round(totalPaid / 0.7);
  }
  const profit = Math.max(0, loadersPool - totalPaid);
  const margin = loadersPool > 0 ? Math.round((profit / loadersPool) * 100) : 0;

  return { profit, thirdPartyPay, driverLoaderPay, totalPaid, loadersPool, margin };
}

// ─── Аналитика загрузки автомобилей ──────────────────────────────────────────
export const TRUCKS_CODES = [
  'valdai_6m',
  'valdai_5m',
  'valdai_dump',
  'canter',
  'valdai',
  'fuso',
  'heavy',
];
export const GAZELLE_CODES = [
  'gazelle_4m',
  'gazelle_3m',
  'gazelle_project',
  'gazelle_farmer',
  'gazelle',
  'gazelle_next',
  'gazelle_long',
];

/**
 * Рассчитывает загрузку автомобиля на основе выручки (70%) и количества рейсов (30%).
 *
 * Бенчмарки нормы на 1 месяц:
 * - Тяжелые грузовики (Валдай, Canter): 640 000 ₽ выручки, 15.5 рейсов
 * - Газели: 430 000 ₽ выручки, 30 рейсов
 */
export function calculateVehicleLoad(
  revenue: number,
  trips: number,
  isTruck: boolean,
  numMonths: number = 1,
): { loadPct: number; revLoad: number; tripLoad: number } {
  const safeMonths = Math.max(numMonths, 1);
  const normRev = (isTruck ? 640000 : 430000) * safeMonths;
  const normTrips = (isTruck ? 15.5 : 30) * safeMonths;

  const revLoad = Math.min(100, (revenue / normRev) * 100);
  const tripLoad = Math.min(100, (trips / normTrips) * 100);
  const loadPct = Math.min(100, Math.round(0.7 * revLoad + 0.3 * tripLoad));

  return { loadPct, revLoad, tripLoad };
}

// ─── Доменные хелперы автопарка, логистики, финансов, склада и дебиторки ───────

/**
 * Возвращает отображаемое название статуса машины.
 */
export function getAssetStatusLabel(status: string): string {
  const labels: Record<string, string> = {
    active: '✅ В работе',
    repair: '🔧 В ремонте',
    reserve: '🛏 Резерв',
    sold: 'Продана',
    written_off: 'Списана',
  };
  return labels[status] ?? status;
}

/**
 * Возвращает русское название типа рейса.
 */
export function getTripTypeLabel(type: string): string {
  const labels: Record<string, string> = {
    local: 'По городу',
    intercity: 'Межгород',
    moving: 'Переезд',
    hourly: 'Почасовой',
  };
  return labels[type] ?? type;
}

/**
 * Вычисляет итоги рейса из списка заказов.
 */
export function calcTripTotals(
  orders: Array<{
    amount: string;
    driver_pay: string;
    loader_pay: string;
    lifecycle_status: string;
  }>,
) {
  const active = orders.filter((o) => o.lifecycle_status !== 'cancelled');
  return {
    revenue: active.reduce((s, o) => s + parseFloat(o.amount || '0'), 0).toFixed(2),
    driverPay: active.reduce((s, o) => s + parseFloat(o.driver_pay || '0'), 0).toFixed(2),
    loaderPay: active.reduce((s, o) => s + parseFloat(o.loader_pay || '0'), 0).toFixed(2),
  };
}

/**
 * Вычисляет дни просрочки от даты транзакции до сегодня.
 */
export function calcOverdueDays(transactionDate: string): number {
  const diff = Date.now() - new Date(transactionDate).getTime();
  return Math.floor(diff / (1000 * 60 * 60 * 24));
}

/**
 * Возвращает статус просрочки для UI.
 */
export function getOverdueStatus(days: number): 'ok' | 'warning' | 'critical' {
  if (days <= 0) return 'ok';
  if (days <= 7) return 'warning';
  return 'critical';
}

/**
 * Вычисляет остаток позиции склада из движений.
 */
export function calcPartStock(
  movements: Array<{ quantity: number; direction: 'in' | 'out' }>,
): number {
  return movements.reduce((stock, m) => {
    return m.direction === 'in' ? stock + m.quantity : stock - m.quantity;
  }, 0);
}

/**
 * Возвращает статус остатка запчасти на складе.
 */
export function getStockStatus(current: number, minimum: number): 'ok' | 'low' | 'empty' {
  if (current <= 0) return 'empty';
  if (current <= minimum) return 'low';
  return 'ok';
}

/**
 * Вычисляет баланс кошелька из завершённых и подтверждённых транзакций.
 */
export function calculateWalletBalance(
  transactions: Array<{
    direction: string;
    amount: string;
    from_wallet_id: string | null;
    to_wallet_id: string | null;
    lifecycle_status: string;
    settlement_status: string;
  }>,
  walletId: string,
): string {
  const relevant = transactions.filter(
    (t) =>
      t.lifecycle_status === 'approved' &&
      t.settlement_status === 'completed' &&
      (t.from_wallet_id === walletId || t.to_wallet_id === walletId),
  );

  let balance = 0;
  for (const t of relevant) {
    const amount = parseFloat(t.amount || '0');
    if (t.to_wallet_id === walletId) balance += amount;
    if (t.from_wallet_id === walletId) balance -= amount;
  }
  return balance.toFixed(2);
}

/**
 * Возвращает иконку способа оплаты.
 */
export function getPaymentMethodIcon(method: string): string {
  const icons: Record<string, string> = {
    cash: '💵',
    qr: '📱',
    bank_invoice: '🏦',
    debt_cash: '⏳',
    card_driver: '💳',
  };
  return icons[method] ?? '💰';
}

/**
 * Возвращает русское название способа оплаты.
 */
export function getPaymentMethodLabel(method: string): string {
  const labels: Record<string, string> = {
    cash: 'Наличные',
    qr: 'QR на р/с',
    bank_invoice: 'Безнал по счёту',
    debt_cash: 'Долг наличными',
    card_driver: 'На карту водителя',
  };
  return labels[method] ?? method;
}

/**
 * Паттерны наименований контрагентов, для которых запрещена наличная оплата.
 * Эти компании работают строго по безналичному расчету или через дебиторскую задолженность (ждут выставления счёта):
 * - Геостройиндустрия
 * - ВСМПО
 * - УВС
 * - Территория
 * - Эко-дело
 * - Теострой
 */
export const NO_CASH_COUNTERPARTY_PATTERNS: RegExp[] = [
  /геострой/i,
  /всмпо/i,
  /(?:^|[\s"«»'.,(])увс(?:$|[\s"«»'.,)])/i,
  /территори/i,
  /эко[\s-]?дело/i,
  /теострой/i,
];

/**
 * Проверяет, запрещена ли контрагенту оплата наличными.
 * Принимает объект контрагента (с полем name), либо строку с названием.
 */
export function isNoCashCounterparty(
  cp: { name?: string | null; is_legal_entity?: boolean } | string | null | undefined,
  orgSettings?: OrganizationSettings,
): boolean {
  if (!cp) return false;
  if (typeof cp === 'object' && cp?.is_legal_entity) return true;
  const name = typeof cp === 'string' ? cp : cp.name || '';
  if (!name || typeof name !== 'string') return false;
  const trimmed = name.trim();
  if (!trimmed) return false;
  if (orgSettings) {
    return matchesAnyOrgPattern(trimmed, orgSettings.counterparty_rules.no_cash_patterns);
  }
  return NO_CASH_COUNTERPARTY_PATTERNS.some((pattern) => pattern.test(trimmed));
}

/**
 * Идентификаторы основных (мастер) контрагентов системы, дублирование которых строго запрещено.
 */
export const MASTER_COUNTERPARTY_IDS = {
  VSMPO: '6024c9f4-5d67-4b8c-93ae-e4e66ce21441',
  AVISMA: '88966c8a-4a0d-44c1-a24d-18a51e0ba00f',
  GEOSTROY: '83db41b2-c050-4013-a878-bda2ab5c226e',
} as const;

/**
 * Очищает название контрагента от организационно-правовых форм, кавычек и пометок в скобках.
 */
export function cleanCounterpartySearchName(name: string): string {
  if (!name) return '';
  return name
    .toLowerCase()
    .replace(/\(лоп\)|\(прр\)|\(ооо\)|\(ип\)|\(пао\)|\(зао\)/gi, '')
    .replace(/["'«»]/g, '')
    .replace(/\b(ооо|пао|зао|ао|ип)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Проверяет, относится ли название или ИНН к одному из ключевых мастер-контрагентов,
 * и возвращает его фиксированный ID во избежание создания дублей.
 */
export function resolveKnownMasterCounterpartyId(
  name?: string | null,
  inn?: string | null,
): string | null {
  if (inn) {
    const cleanInn = inn.replace(/\D/g, '');
    if (cleanInn === '6607000556') return MASTER_COUNTERPARTY_IDS.VSMPO;
    if (cleanInn === '6623101234') return MASTER_COUNTERPARTY_IDS.GEOSTROY;
  }
  if (!name) return null;
  const n = name.toLowerCase();
  if (n.includes('геострой')) {
    return MASTER_COUNTERPARTY_IDS.GEOSTROY;
  }
  if (n.includes('ависма')) {
    if (n.includes('ооо') || n.includes('филиал')) {
      return MASTER_COUNTERPARTY_IDS.AVISMA;
    }
    return MASTER_COUNTERPARTY_IDS.VSMPO;
  }
  if (n.includes('всмпо')) {
    return MASTER_COUNTERPARTY_IDS.VSMPO;
  }
  return null;
}

/**
 * Проверяет, является ли контрагент одним из строгих документооборотных заказчиков (ВСМПО, Ависма, Геостройиндустрия).
 * Для них после завершения рейса всегда обязателен этап сбора документов (docs_collection).
 */
export function isStrictDocCounterparty(
  name?: string | null,
  orgSettings?: OrganizationSettings,
): boolean {
  if (!name) return false;
  if (orgSettings) {
    return matchesAnyOrgPattern(name, orgSettings.counterparty_rules.strict_doc_patterns);
  }
  const n = name.toLowerCase();
  return n.includes('всмпо') || n.includes('ависма') || n.includes('геострой');
}

/**
 * Проверяет, является ли способ оплаты долговым / безналичным по счёту
 * (все такие заказы ОБЯЗАТЕЛЬНО должны попадать в дебиторскую задолженность с settlement_status = 'pending').
 */
export function isDebtPaymentMethod(paymentMethod?: string | null): boolean {
  if (!paymentMethod) return false;
  return (
    paymentMethod === 'debt_cash' ||
    paymentMethod === 'debt' ||
    paymentMethod === 'debt_bank' ||
    paymentMethod === 'bank_invoice'
  );
}

/**
 * Проверяет, является ли контрагент «Территорией».
 * Для «Территории» действует специальное строгое правило:
 * обязательно указывается Адрес (улица + дом) и Описание работы для выставления счетов.
 */
export function isTerritoryCounterparty(
  cp: { name?: string | null; is_legal_entity?: boolean } | string | null | undefined,
  orgSettings?: OrganizationSettings,
): boolean {
  if (!cp) return false;
  const name = typeof cp === 'string' ? cp : cp.name || '';
  if (!name || typeof name !== 'string') return false;
  const trimmed = name.trim();
  if (!trimmed) return false;
  if (orgSettings) {
    return matchesAnyOrgPattern(trimmed, orgSettings.counterparty_rules.territory_patterns);
  }
  return /территори/i.test(trimmed);
}

/**
 * Форматирует строку описания для заказов контрагента «Территория»:
 * «{улица + дом} — {описание работы}»
 */
export function formatTerritoryDescription(address: string, work: string): string {
  const cleanAddr = address.trim();
  const cleanWork = work.trim();
  if (cleanAddr && cleanWork) {
    return `${cleanAddr} — ${cleanWork}`;
  }
  return cleanAddr || cleanWork || '';
}

/**
 * Разбирает сохранённое описание заказа «Территории» обратно на адрес и работу.
 */
export function parseTerritoryDescription(desc: string | null | undefined): {
  address: string;
  work: string;
} {
  if (!desc) return { address: '', work: '' };
  const str = desc.trim();
  // Формат: "ул. Ленина, д. 45 — Вывоз мусора"
  const dashParts = str.split(' — ');
  if (dashParts.length >= 2 && dashParts[0] !== undefined) {
    return {
      address: dashParts[0].trim(),
      work: dashParts.slice(1).join(' — ').trim(),
    };
  }
  // Формат с разделителем "|"
  const pipeParts = str.split('|');
  if (pipeParts.length >= 2 && pipeParts[0] !== undefined) {
    return {
      address: pipeParts[0].replace(/^(?:адрес:?\s*)/i, '').trim(),
      work: pipeParts
        .slice(1)
        .join('|')
        .replace(/^(?:работа:?\s*)/i, '')
        .trim(),
    };
  }
  return { address: '', work: str };
}

/**
 * Проверяет, является ли контрагент «ООО Геостройиндустрия».
 * Для «Геостройиндустрии» водитель обязательно должен указывать Маршрут и Дату начала маршрута.
 */
export function isGeostroyCounterparty(
  cp: { name?: string | null; is_legal_entity?: boolean } | string | null | undefined,
  orgSettings?: OrganizationSettings,
): boolean {
  if (!cp) return false;
  const name = typeof cp === 'string' ? cp : cp.name || '';
  if (!name || typeof name !== 'string') return false;
  const trimmed = name.trim();
  if (!trimmed) return false;
  if (orgSettings) {
    return matchesAnyOrgPattern(trimmed, orgSettings.counterparty_rules.geostroy_patterns);
  }
  return /геострой/i.test(trimmed);
}

/**
 * Паттерны названий собственной компании и внутренних хоз. нужд.
 */
export const INTERNAL_COMPANY_COUNTERPARTY_PATTERNS = [
  /^(?:тк\s*501|тк\s*510|тк501|тк510)/i,
  /^наша\s*компания/i,
  /^собственные\s*нужды/i,
];

/**
 * Проверяет, является ли контрагент собственной компанией (ТК501 / ТК510 / Внутренние работы).
 * Для собственной компании заказы — это чистый расход без клиентской выручки:
 * выручка = 0 ₽, в дебиторку долг не идёт (settlement_status: completed),
 * начисляется только зарплата грузчикам / водителям за выполненную работу.
 */
export function isInternalCounterparty(
  cp: { name?: string | null; is_legal_entity?: boolean } | string | null | undefined,
  orgSettings?: OrganizationSettings,
): boolean {
  if (!cp) return false;
  const name = typeof cp === 'string' ? cp : cp.name || '';
  if (!name || typeof name !== 'string') return false;
  const trimmed = name.trim();
  if (!trimmed) return false;
  if (orgSettings) {
    return matchesAnyOrgPattern(trimmed, orgSettings.counterparty_rules.internal_patterns);
  }
  return INTERNAL_COMPANY_COUNTERPARTY_PATTERNS.some((pattern) => pattern.test(trimmed));
}

/**
 * Проверяет, является ли контрагент разовым частным клиентом («Частный клиент», «Частное лицо» и т.п.).
 * Для частных клиентов комментарий/описание заказа обязателен, чтобы заказ был характеризован.
 */
export function isPrivateClientCounterparty(
  cp: { name?: string | null; is_legal_entity?: boolean } | string | null | undefined,
): boolean {
  if (!cp) return false;
  const name = typeof cp === 'string' ? cp : cp.name || '';
  if (!name || typeof name !== 'string') return false;
  return /частн/i.test(name.trim());
}

export interface TripOrderValidationInput {
  counterpartyId?: string | null;
  counterpartyName?: string | null;
  amount?: string | number | null;
  description?: string | null;
}

export interface TripOrderValidationResult {
  valid: boolean;
  field?: 'counterparty' | 'amount' | 'description';
  error?: string;
}

/**
 * Единая валидация заказа рейса (UI + API):
 * 1. Клиент обязателен.
 * 2. Сумма обязательна (> 0), кроме внутренних хоз. работ (isInternalCounterparty).
 * 3. Для частного клиента обязателен комментарий/описание.
 */
export function validateTripOrderInput(
  input: TripOrderValidationInput,
  orgSettings?: OrganizationSettings,
): TripOrderValidationResult {
  const hasCounterparty = Boolean(input.counterpartyId?.trim() || input.counterpartyName?.trim());
  if (!hasCounterparty) {
    return {
      valid: false,
      field: 'counterparty',
      error: 'Укажите клиента перед сохранением',
    };
  }

  const isInternal = isInternalCounterparty(input.counterpartyName, orgSettings);
  const parsedAmount =
    typeof input.amount === 'number'
      ? input.amount
      : parseFloat(String(input.amount ?? '').replace(',', '.'));
  if (!isInternal && (!Number.isFinite(parsedAmount) || parsedAmount <= 0)) {
    return {
      valid: false,
      field: 'amount',
      error: 'Укажите сумму заказа больше 0 ₽',
    };
  }

  if (isPrivateClientCounterparty(input.counterpartyName) && !input.description?.trim()) {
    return {
      valid: false,
      field: 'description',
      error: 'Для частного клиента обязательно укажите комментарий (характеристику заказа)',
    };
  }

  return { valid: true };
}

/**
 * Маска ввода даты: принимает пользовательский ввод и форматирует в "ДД.ММ.ГГГГ".
 */
export function maskDateInput(val: string): string {
  if (!val) return '';
  const digits = val.replace(/\D/g, '').slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}.${digits.slice(2)}`;
  return `${digits.slice(0, 2)}.${digits.slice(2, 4)}.${digits.slice(4)}`;
}

/**
 * Проверяет, является ли строка корректной датой формата ДД.ММ.ГГГГ.
 */
export function isValidDateString(val: string | null | undefined): boolean {
  if (!val || typeof val !== 'string') return false;
  const trimmed = val.trim();
  const match = trimmed.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  if (!match) return false;
  const d = parseInt(match[1]!, 10);
  const m = parseInt(match[2]!, 10);
  const y = parseInt(match[3]!, 10);
  if (m < 1 || m > 12) return false;
  if (d < 1 || d > 31) return false;
  if (y < 2020 || y > 2099) return false;
  const daysInMonth = new Date(y, m, 0).getDate();
  if (d > daysInMonth) return false;
  return true;
}

/**
 * Форматирует строку описания для заказов контрагента «ООО Геостройиндустрия»:
 * «Маршрут: {маршрут} | Дата: {дата начала}»
 */
export function formatGeostroyDescription(route: string, startDate: string): string {
  // Убираем любые прилипшие хвосты "| Дата: ..." и префикс "Маршрут:"
  const cleanRoute = route
    .replace(/(?:\s*\|\s*(?:Дата начала|Дата):[^|]*)+/gi, '')
    .replace(/^Маршрут:\s*/i, '')
    .trim();
  const cleanDate = startDate.trim();

  if (cleanRoute && cleanDate) {
    return `Маршрут: ${cleanRoute} | Дата: ${cleanDate}`;
  }
  if (cleanRoute) {
    return `Маршрут: ${cleanRoute}`;
  }
  if (cleanDate) {
    return `Дата: ${cleanDate}`;
  }
  return '';
}

/**
 * Разбирает описание заказа «ООО Геостройиндустрия» на Маршрут и Дату начала.
 */
export function parseGeostroyDescription(desc: string | null | undefined): {
  route: string;
  startDate: string;
} {
  if (!desc) return { route: '', startDate: '' };
  const str = desc.trim();

  // 1. Извлекаем дату начала:
  // Проверяем явный разделитель "| Дата: <дата>" или "| Дата начала: <дата>"
  let startDate = '';
  const pipeDateMatch = str.match(/(?:\|\s*)?(?:Дата начала|Дата):\s*([0-9.]+)/i);
  if (pipeDateMatch && pipeDateMatch[1]) {
    startDate = pipeDateMatch[1].trim();
  } else {
    // Ищем дату в формате ДД.ММ.ГГГГ
    const dateMatch = str.match(/\b(\d{2}\.\d{2}\.\d{4})\b/);
    if (dateMatch && dateMatch[1]) {
      startDate = dateMatch[1];
    } else {
      const isoMatch = str.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
      if (isoMatch && isoMatch[1] && isoMatch[2] && isoMatch[3]) {
        startDate = `${isoMatch[3]}.${isoMatch[2]}.${isoMatch[1]}`;
      }
    }
  }

  // 2. Очищаем маршрут:
  // - Удаляем все блоки "| Дата: ..." и "Дата: ..."
  // - Удаляем префикс "Маршрут:"
  // ВАЖНО: сохраняем скобки `()` и `[]`, чтобы не повреждать номер заявки и километраж!
  let route = str
    .replace(/(?:\s*\|\s*(?:Дата начала|Дата):[^|]*)+/gi, '')
    .replace(/^Маршрут:\s*/gi, '')
    .trim();

  // Если дата была введена без префикса "Дата:", но распознана, удаляем её из маршрута
  if (startDate && startDate.length === 10) {
    route = route.replace(new RegExp(`\\b${startDate.replace(/\./g, '\\.')}\\b`, 'g'), '').trim();
  }

  // Убираем висячие палки "|" на концах
  route = route
    .replace(/^\s*\|\s*/, '')
    .replace(/\s*\|\s*$/, '')
    .trim();

  return { route, startDate };
}

/**
 * Проверяет, заполнены ли корректно данные для заказа «ООО Геостройиндустрия».
 */
export function isGeostroyOrderValid(description: string | null | undefined): boolean {
  const { route, startDate } = parseGeostroyDescription(description);
  return Boolean(route.trim() && isValidDateString(startDate));
}

/**
 * Возвращает сегодняшнюю дату (Asia/Yekaterinburg) в формате ДД.ММ.ГГГГ
 */
export function getTodayDateString(): string {
  return new Intl.DateTimeFormat('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'Asia/Yekaterinburg',
  }).format(new Date());
}

/**
 * Возвращает вчерашнюю дату (Asia/Yekaterinburg) в формате ДД.ММ.ГГГГ
 */
export function getYesterdayDateString(): string {
  const d = new Date(Date.now() - 24 * 60 * 60 * 1000);
  return new Intl.DateTimeFormat('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'Asia/Yekaterinburg',
  }).format(d);
}

// ── ODOMETER RULES (ПРАВИЛА ОДОМЕТРА) ──────────────────────────────────────

/**
 * Проверяет, относится ли автомобиль к Газелям (все типы Газелей)
 */
export function isGazelleAsset(
  asset:
    | {
        short_name?: string | null;
        reg_number?: string | null;
        asset_type_code?: string | null;
        asset_type?: { code?: string | null } | null;
      }
    | null
    | undefined,
): boolean {
  if (!asset) return false;
  const name = (asset.short_name || '').toLowerCase();
  const code = (asset.asset_type_code || asset.asset_type?.code || '').toLowerCase();
  const reg = (asset.reg_number || '').toUpperCase();
  if (reg === 'БЕЗ АВТО' || name.includes('без авто')) return false;
  return name.includes('газель') || code.includes('gazelle');
}

/**
 * Проверяет, относится ли автомобиль к грузовикам (Валдай, Митсубиси Кантер)
 */
export function isTruckAsset(
  asset:
    | {
        short_name?: string | null;
        reg_number?: string | null;
        asset_type_code?: string | null;
        asset_type?: { code?: string | null } | null;
      }
    | null
    | undefined,
): boolean {
  if (!asset) return false;
  const name = (asset.short_name || '').toLowerCase();
  const code = (asset.asset_type_code || asset.asset_type?.code || '').toLowerCase();
  const reg = (asset.reg_number || '').toUpperCase();
  if (reg === 'БЕЗ АВТО' || name.includes('без авто')) return false;
  return (
    name.includes('валдай') ||
    name.includes('кантер') ||
    code.startsWith('valdai') ||
    code === 'canter'
  );
}

/**
 * Проверяет, наступил ли конец месяца (с 25-го числа месяца по 2-е число следующего месяца)
 */
export function isEndOfMonth(d = new Date()): boolean {
  const day = d.getDate();
  return day >= 25 || day <= 2;
}

/**
 * Проверяет, относится ли работа или запчасть к замене масла или фильтров
 */
export function isOilOrFilterWork(name: string | null | undefined): boolean {
  if (!name) return false;
  const s = name.toLowerCase();
  return /масл|фильтр|то-1|то-2|регламент/i.test(s);
}

export type OdometerCheckResult = {
  required: boolean;
  reason: 'shift_end' | 'gazelle_shift' | 'truck_month_end' | null;
  message: string;
};

/**
 * Проверяет обязательность ввода одометра при сдаче смены / завершении рейса:
 * Для всех автомобилей (Газели, Валдаи, Кантер): обязательно в конце каждой смены.
 */
export function checkOdometerRequirement(
  asset:
    | {
        short_name?: string | null;
        reg_number?: string | null;
        asset_type_code?: string | null;
      }
    | null
    | undefined,
): OdometerCheckResult {
  if (!asset) {
    return { required: false, reason: null, message: '' };
  }

  const reg = (asset.reg_number || '').toUpperCase().trim();
  const name = (asset.short_name || '').toLowerCase().trim();
  if (reg === 'БЕЗ АВТО' || name.includes('без авто') || name.includes('прр')) {
    return {
      required: false,
      reason: null,
      message: 'Для рейсов без авто ввод одометра не требуется.',
    };
  }

  return {
    required: true,
    reason: 'shift_end',
    message: 'Обязателен ввод одометра в конце смены. Без одометра смену сдать нельзя.',
  };
}

/**
 * Максимально допустимый прирост одометра за один рейс/смену:
 * - Все Газели: максимум +1 000 км
 * - Валдаи и другие грузовики: максимум +5 000 км
 */
export function getMaxOdometerDelta(
  asset:
    | {
        short_name?: string | null;
        reg_number?: string | null;
        asset_type_code?: string | null;
        asset_type?: { code?: string | null } | null;
      }
    | null
    | undefined,
): number {
  if (isGazelleAsset(asset)) {
    return 1000;
  }
  return 5000;
}

export type OdometerValidationResult = {
  valid: boolean;
  error?: string;
  delta?: number;
  maxDelta?: number;
};

/**
 * Валидация показаний одометра при завершении рейса.
 * Защищает от случайных опечаток (например, лишний ноль) и нереального пробега:
 * 1. Конечный одометр не может быть меньше начального.
 * 2. Для Газелей: прирост пробега от предыдущего не более 1 000 км.
 * 3. Для Валдаев и грузовиков: прирост пробега от предыдущего не более 5 000 км.
 * 4. Абсолютный предел: одометр не может превышать 999 999 км.
 */
export function validateTripOdometer(
  asset:
    | {
        short_name?: string | null;
        reg_number?: string | null;
        asset_type_code?: string | null;
        asset_type?: { code?: string | null } | null;
      }
    | null
    | undefined,
  startOdo: number | null | undefined,
  endOdo: number | null | undefined,
): OdometerValidationResult {
  const reg = (asset?.reg_number || '').toUpperCase().trim();
  const name = (asset?.short_name || '').toLowerCase().trim();
  if (reg === 'БЕЗ АВТО' || name.includes('без авто') || name.includes('прр')) {
    return { valid: true };
  }

  if (endOdo == null || isNaN(Number(endOdo)) || Number(endOdo) <= 0) {
    return { valid: true };
  }

  const end = Number(endOdo);
  const start = startOdo != null && !isNaN(Number(startOdo)) ? Number(startOdo) : 0;

  if (end > 999999) {
    return {
      valid: false,
      error: `Недопустимое значение одометра (${end.toLocaleString('ru-RU')} км). Пробег не может быть более 999 999 км! Проверьте, нет ли лишнего нуля.`,
      delta: start > 0 ? end - start : undefined,
    };
  }

  if (start > 0 && end < start) {
    return {
      valid: false,
      error: `Конечный одометр (${end.toLocaleString('ru-RU')} км) не может быть меньше начального (${start.toLocaleString('ru-RU')} км).`,
      delta: end - start,
    };
  }

  if (start > 0) {
    const isGazelle = isGazelleAsset(asset);
    const maxDelta = isGazelle ? 1000 : 5000;
    const vehicleTypeTitle = isGazelle ? 'Газелей' : 'Валдаев';
    const delta = end - start;

    if (delta > maxDelta) {
      return {
        valid: false,
        error: `Пробег за рейс (+${delta.toLocaleString('ru-RU')} км) превышает лимит ${maxDelta.toLocaleString('ru-RU')} км для ${vehicleTypeTitle}! Предыдущий пробег: ${start.toLocaleString('ru-RU')} км. Проверьте цифры.`,
        delta,
        maxDelta,
      };
    }

    return { valid: true, delta, maxDelta };
  }

  return { valid: true };
}

/**
 * Извлекает даты начала и окончания заказ-наряда:
 * 1. Из прямых полей started_at / completed_at если они заданы
 * 2. Из служебного тега [ORDER_DATES:{"started_at":"...","completed_at":"..."}] в заметках
 * 3. Fallback: started_at -> created_at, completed_at -> approved_at || (status === 'completed' ? updated_at : null)
 */
export function extractOrderDates(order: {
  started_at?: string | null;
  completed_at?: string | null;
  mechanic_note?: string | null;
  admin_note?: string | null;
  created_at?: string | null;
  approved_at?: string | null;
  updated_at?: string | null;
  status?: string | null;
  lifecycle_status?: string | null;
}): { started_at: string | null; completed_at: string | null } {
  let startedAt = order.started_at || null;
  let completedAt = order.completed_at || null;

  if (!startedAt || !completedAt) {
    const rawNotes = `${order.mechanic_note || ''} ${order.admin_note || ''}`;
    const match = rawNotes.match(/\[ORDER_DATES:(.*?)\]/);
    if (match && match[1]) {
      try {
        const parsed = JSON.parse(match[1]);
        if (!startedAt && parsed.started_at) startedAt = parsed.started_at;
        if (!completedAt && parsed.completed_at) completedAt = parsed.completed_at;
      } catch {}
    }
  }

  if (!startedAt && order.created_at) {
    startedAt = order.created_at;
  }
  if (!completedAt) {
    if (order.approved_at) {
      completedAt = order.approved_at;
    } else if (order.status === 'completed' || order.lifecycle_status === 'approved') {
      completedAt = order.updated_at || order.created_at || null;
    }
  }

  return { started_at: startedAt, completed_at: completedAt };
}

/**
 * Очищает заметку от служебных тегов дат заказ-наряда
 */
export function cleanOrderNotes(note: string | null | undefined): string {
  if (!note) return '';
  return note.replace(/\[ORDER_DATES:.*?\]/g, '').trim();
}

/**
 * Упаковывает тег дат в текст заметки, сохраняя существующие даты, если они не переданы явно
 */
export function formatOrderDatesNote(
  existingNote: string | null | undefined,
  dates: { started_at?: string | null; completed_at?: string | null },
): string {
  let existingStarted: string | null = null;
  let existingCompleted: string | null = null;
  if (existingNote) {
    const match = existingNote.match(/\[ORDER_DATES:(.*?)\]/);
    if (match && match[1]) {
      try {
        const parsed = JSON.parse(match[1]);
        existingStarted = parsed.started_at || null;
        existingCompleted = parsed.completed_at || null;
      } catch {}
    }
  }

  const finalStarted = dates.started_at !== undefined ? dates.started_at : existingStarted;
  const finalCompleted = dates.completed_at !== undefined ? dates.completed_at : existingCompleted;

  const clean = (existingNote || '').replace(/\[ORDER_DATES:.*?\]/g, '').trim();
  const tag = `[ORDER_DATES:${JSON.stringify({
    started_at: finalStarted || null,
    completed_at: finalCompleted || null,
  })}]`;
  return clean ? `${clean}\n${tag}` : tag;
}

/**
 * Определяет эффективную финансовую дату заказ-наряда (для отчетов и фильтров по периодам)
 * Приоритет:
 * 1. Дата доходной транзакции (фактическое поступление денег)
 * 2. Дата завершения наряда (completed_at)
 * 3. Дата утверждения / обновления (approved_at / updated_at)
 * 4. Дата создания наряда (created_at)
 */
export function getOrderEffectiveDate(order: {
  created_at: string;
  completed_at?: string | null;
  payment_received?: boolean;
  admin_note?: string | null;
  mechanic_note?: string | null;
  updated_at?: string | null;
  approved_at?: string | null;
  transactions?: Array<{
    direction: string;
    transaction_date?: string | null;
    created_at?: string | null;
  }>;
}): string {
  const incomeTx = (order.transactions || []).find((t) => t.direction === 'income');
  if (incomeTx?.transaction_date) return incomeTx.transaction_date;
  if (incomeTx?.created_at) return incomeTx.created_at;

  if (order.completed_at) return order.completed_at;

  const dates = extractOrderDates(order);
  if (dates.completed_at) return dates.completed_at;

  if (order.approved_at) return order.approved_at;
  return order.created_at;
}

// ─── Контроль емкости баков и аудит топлива ──────────────────────────────────

export const DEFAULT_FUEL_TANK_CAPACITIES: Record<string, number> = {
  gazelle: 50,
  valday: 150,
  valday_tipper_446: 80,
  canter: 100,
};

/**
 * Возвращает паспортный объём бака автомобиля в литрах:
 * - Газели: 50 л
 * - Валдай (кроме самосвала 446): 150 л
 * - Валдай-самосвал 446: 80 л
 * - Кантер: 100 л
 */
export function getVehicleTankCapacity(
  assetInfo?: {
    short_name?: string | null;
    reg_number?: string | null;
    notes?: string | null;
    docs?: { fuel_tank_capacity?: number | string | null } | null;
  } | null,
): number {
  if (assetInfo?.docs?.fuel_tank_capacity) {
    const val = Number(assetInfo.docs.fuel_tank_capacity);
    if (!isNaN(val) && val > 0) return val;
  }
  if (assetInfo?.notes) {
    const match = assetInfo.notes.match(/\[DOCS_DATA:(\{.*?\})\]/);
    if (match && match[1]) {
      try {
        const parsed = JSON.parse(match[1]);
        if (parsed.fuel_tank_capacity) {
          const val = Number(parsed.fuel_tank_capacity);
          if (!isNaN(val) && val > 0) return val;
        }
      } catch {}
    }
  }

  const reg = (assetInfo?.reg_number || '').toUpperCase();
  const name = (assetInfo?.short_name || '').toLowerCase();

  if (reg.includes('446')) return 80;
  if (reg.includes('661') || name.includes('кантер') || name.includes('canter')) return 100;
  if (
    name.includes('валдай') ||
    reg.includes('188') ||
    reg.includes('096') ||
    reg.includes('883')
  ) {
    return 150;
  }
  return 50;
}

/**
 * Получает текущий откалиброванный остаток топлива в автомобиле
 */
export function getVehicleCurrentFuel(
  assetInfo?: {
    notes?: string | null;
    docs?: {
      fuel_current_liters?: number | string | null;
      fuel_last_calibrated_at?: string | null;
    } | null;
  } | null,
): { currentLiters: number; lastCalibratedAt: string | null } {
  if (
    assetInfo?.docs?.fuel_current_liters !== undefined &&
    assetInfo?.docs?.fuel_current_liters !== null
  ) {
    const liters = Number(assetInfo.docs.fuel_current_liters);
    return {
      currentLiters: isNaN(liters) ? 0 : liters,
      lastCalibratedAt: assetInfo.docs.fuel_last_calibrated_at || null,
    };
  }
  if (assetInfo?.notes) {
    const match = assetInfo.notes.match(/\[DOCS_DATA:(\{.*?\})\]/);
    if (match && match[1]) {
      try {
        const parsed = JSON.parse(match[1]);
        if (parsed.fuel_current_liters !== undefined && parsed.fuel_current_liters !== null) {
          const liters = Number(parsed.fuel_current_liters);
          return {
            currentLiters: isNaN(liters) ? 0 : liters,
            lastCalibratedAt: parsed.fuel_last_calibrated_at || null,
          };
        }
      } catch {}
    }
  }
  return { currentLiters: 0, lastCalibratedAt: null };
}

/**
 * Извлекает литры топлива из записи расхода рейса (по описанию или сумме)
 */
export function extractFuelLitersFromExpense(exp: {
  amount: string | number;
  payment_method?: string | null;
  description?: string | null;
}): number {
  const desc = (exp.description || '').toLowerCase();
  const amt = typeof exp.amount === 'number' ? exp.amount : parseFloat(exp.amount || '0') || 0;

  // 1. Попытка распарсить "XX л" или "XX.X л" из описания
  const match = desc.match(/(\d+(?:[.,]\d+)?)\s*(?:л|литр)/);
  if (match && match[1]) {
    const parsed = parseFloat(match[1].replace(',', '.'));
    if (!isNaN(parsed) && parsed > 0) return Math.round(parsed * 10) / 10;
  }

  // 2. Если заправка из кубика (тариф 60 ₽/л)
  if (exp.payment_method === 'cube' || desc.includes('кубик') || desc.includes('база')) {
    return Math.round((amt / CUBE_FUEL_PRICE_PER_LITER) * 10) / 10;
  }

  // 3. Если заправка по ТК или наличным (актуальный тариф ДТ 82 ₽/л)
  if (exp.payment_method === 'fuel_card' || exp.payment_method === 'cash') {
    return Math.round((amt / DIESEL_FUEL_PRICE_PER_LITER) * 10) / 10;
  }

  return 0;
}

/**
 * Расчет количества дней суточных водителя:
 * 1. Если общий пробег рейса меньше 100 км — суточных НЕТ (0 дн / 0 ₽).
 * 2. Ночные / вечерние погрузки с отстоем/ночевкой на базе в Салде не считаются в суточные (водитель ночует дома).
 *    Время ночного отстоя на базе вычитается из дорожного времени.
 * 3. Суточные начисляются за фактические дни в междугороднем рейсе (на каждые 24 часа чистой дороги вне базы).
 */
export function calculateTripPerDiemDays(
  distanceKm: number,
  startedAt?: string | null,
  endedAt?: string | null,
  hadSaldaOvernight: boolean = false,
): number {
  if (distanceKm < 100) {
    return 0; // До 100 км суточных нет
  }

  if (!startedAt || !endedAt) {
    return 1;
  }

  const dStart = new Date(startedAt);
  const dEnd = new Date(endedAt);
  const totalHours = Math.max(1, (dEnd.getTime() - dStart.getTime()) / (1000 * 3600));

  // Если была ночная/вечерняя погрузка с отстоем в Салде:
  // водитель спал дома на базе, вычитаем время ночевки (~10-12 часов)
  const roadHours = hadSaldaOvernight ? Math.max(1, totalHours - 10) : totalHours;

  return Math.max(1, Math.ceil(roadHours / 24));
}

/**
 * Расчет зарплаты водителя за рейс с округлением в меньшую сторону до сотен рублей
 * (например, 7 070 ₽ округляется до 7 000 ₽)
 * Правило: при пробеге < 100 км суточные всегда 0 ₽.
 */
export function calculateDriverTripPay(distanceKm: number, daysCount?: number): number {
  const kmPay = distanceKm * DRIVER_RATE_PER_KM;
  const effectiveDays = distanceKm < 100 ? 0 : daysCount !== undefined ? daysCount : 1;
  const perDiemPay = effectiveDays * DRIVER_PER_DIEM_PER_DAY;
  const rawTotal = kmPay + perDiemPay;
  return Math.floor(rawTotal / 100) * 100;
}

/**
 * Расчет расхода топлива по нормативу (по умолчанию Валдай: 18 л / 100 км по 82 ₽/л)
 * с округлением суммы до сотен рублей (например, 8 963 ₽ округляется до 9 000 ₽)
 */
export function calculateTripFuelNorm(
  distanceKm: number,
  ratePer100Km: number = VALDAI_FUEL_RATE_PER_100KM,
  pricePerLiter: number = DIESEL_FUEL_PRICE_PER_LITER,
) {
  const km = Math.max(0, distanceKm);
  const liters = Number(((km * ratePer100Km) / 100).toFixed(1));
  const rawCost = liters * pricePerLiter;
  const amount = Math.round(rawCost / 100) * 100;
  return { km, ratePer100Km, liters, amount, pricePerLiter };
}

export interface TripWialonAudit {
  hasDiscrepancy: boolean;
  isAudited: boolean;
  diffKm: number;
  enteredKm: number;
  wialonKm: number;
  odoStart: number;
  odoEnd: number;
  normLiters: number;
  normCost: number;
  driverPay: number;
  badgeText: string;
  shortBadgeText: string;
}

/**
 * Аудит пробега и расхода топлива по данным телеметрии Wialon.
 * Сверяет одометр рейса с фактической телеметрией Wialon.
 * При расхождении > 5 км возвращает флаг hasDiscrepancy и компактный 1-строчный бейдж.
 */
export function auditTripWialon(trip: {
  odometer_start?: number | null;
  odometer_end?: number | null;
  admin_note?: string | null;
  driver_note?: string | null;
  asset?: {
    short_name?: string | null;
    reg_number?: string | null;
    asset_type?: { code?: string | null } | null;
  } | null;
}): TripWialonAudit {
  const odoStart = trip.odometer_start || 0;
  const odoEnd = trip.odometer_end || 0;
  const enteredKm = odoEnd > odoStart ? odoEnd - odoStart : 0;

  const note = `${trip.admin_note || ''} ${trip.driver_note || ''}`;
  const match = note.match(/\[WIALON_AUDIT:(\{.*?\})\]/);

  if (match && match[1]) {
    try {
      const data = JSON.parse(match[1]);
      const wialonKm = Number(data.wialon_km || data.distance_km || 0);
      const start = Number(data.odo_start || odoStart);
      const end = Number(data.odo_end || odoEnd);
      const diffKm = Math.abs(enteredKm - wialonKm);
      const rate = Number(data.fuel_rate || VALDAI_FUEL_RATE_PER_100KM);
      const price = Number(data.fuel_price || DIESEL_FUEL_PRICE_PER_LITER);
      const normLiters = Number(
        data.norm_liters || Math.round(((wialonKm * rate) / 100) * 10) / 10,
      );
      const normCost = Number(data.norm_cost || Math.round((normLiters * price) / 100) * 100);
      const driverPay = Number(
        data.driver_pay || Math.floor((wialonKm * DRIVER_RATE_PER_KM + 1000) / 100) * 100,
      );

      const hasDiscrepancy = diffKm > 5;
      const sign = enteredKm > wialonKm ? '+' : '-';
      const badgeText = hasDiscrepancy
        ? `⚠️ Одометр: введено ${enteredKm} км, Wialon ${wialonKm} км (${sign}${diffKm} км)`
        : `📡 Wialon: ${wialonKm} км (${normLiters} л @ ${price}₽ = ${normCost} ₽)`;

      return {
        hasDiscrepancy,
        isAudited: true,
        diffKm,
        enteredKm,
        wialonKm,
        odoStart: start,
        odoEnd: end,
        normLiters,
        normCost,
        driverPay,
        badgeText,
        shortBadgeText: hasDiscrepancy ? `⚠️ ${sign}${diffKm} км` : `📡 ${wialonKm} км`,
      };
    } catch {}
  }

  const defaultNorm = calculateTripFuelNorm(enteredKm);
  const defaultPay = calculateDriverTripPay(enteredKm);
  return {
    hasDiscrepancy: false,
    isAudited: false,
    diffKm: 0,
    enteredKm,
    wialonKm: enteredKm,
    odoStart,
    odoEnd,
    normLiters: defaultNorm.liters,
    normCost: defaultNorm.amount,
    driverPay: defaultPay,
    badgeText: '',
    shortBadgeText: '',
  };
}

export interface FuelAuditResult {
  hasDiscrepancy: boolean;
  type?: 'overflow' | 'dry_tank' | 'tank_limit_exceeded';
  badgeText?: string;
  shortBadgeText?: string;
  badgeClass?: string;
  isCalibrated: boolean;
  lastCalibratedAt?: string | null;
  tankCapacity: number;
  currentTankLiters: number;
  totalFuelAddedLiters: number;
  fuelConsumedLiters: number;
  estimatedRemainingLiters: number;
  mileageKm: number;
  ratePer100Km: number;
}

/**
 * Проверяет рейс на расхождение топлива:
 * 1. Заправка за рейс превышает физическую емкость бака
 * 2. Заправка + остаток в баке превышают емкость бака (только если бак калибровался)
 * 3. Расход по пробегу превышает всё топливо в машине (сухой бак, только если бак калибровался)
 *
 * Возвращает компактный 1-строчный бейдж для пульта Администраторов (Dense 1-Line).
 */
export function auditTripFuel(trip: {
  odometer_start?: number | null;
  odometer_end?: number | null;
  asset?: {
    short_name?: string | null;
    reg_number?: string | null;
    notes?: string | null;
    asset_type?: { code?: string | null } | null;
    docs?: {
      fuel_tank_capacity?: number | string | null;
      fuel_current_liters?: number | string | null;
      fuel_last_calibrated_at?: string | null;
    } | null;
  } | null;
  trip_expenses?: Array<{
    amount: string | number;
    payment_method?: string | null;
    description?: string | null;
    category?: { name?: string | null } | null;
  }> | null;
}): FuelAuditResult {
  const tankCapacity = getVehicleTankCapacity(trip.asset);
  const currentFuelInfo = getVehicleCurrentFuel(trip.asset);
  const currentTankLiters = currentFuelInfo.currentLiters;
  // Машина считается откалиброванной только если администратор явно зафиксировал остаток > 0 и дату калибровки
  const isCalibrated = Boolean(currentFuelInfo.lastCalibratedAt && currentTankLiters > 0);

  const expenses = Array.isArray(trip.trip_expenses) ? trip.trip_expenses : [];
  let totalFuelAddedLiters = 0;

  for (const exp of expenses) {
    const catName = (exp.category?.name || '').toLowerCase();
    const pm = exp.payment_method || '';
    const desc = (exp.description || '').toLowerCase();

    // Считаем только заправки топлива
    if (
      pm === 'cube' ||
      pm === 'fuel_card' ||
      catName.includes('топлив') ||
      catName.includes('гсм') ||
      desc.includes('заправка') ||
      desc.includes('кубик') ||
      desc.includes('дт') ||
      desc.includes('дизел')
    ) {
      totalFuelAddedLiters += extractFuelLitersFromExpense(exp);
    }
  }

  totalFuelAddedLiters = Math.round(totalFuelAddedLiters * 10) / 10;

  const odoStart = trip.odometer_start || 0;
  const odoEnd = trip.odometer_end || 0;
  const mileageKm = odoEnd > odoStart ? odoEnd - odoStart : 0;

  const ratePer100Km = getVehicleFuelRate(trip.asset?.asset_type?.code, trip.asset);
  const fuelConsumedLiters = Math.round(((mileageKm * ratePer100Km) / 100) * 10) / 10;

  const estimatedRemainingLiters =
    Math.round((currentTankLiters + totalFuelAddedLiters - fuelConsumedLiters) * 10) / 10;

  // 1. Физический перелив: заправлено больше, чем емкость бака
  if (totalFuelAddedLiters > tankCapacity * 1.05) {
    const diff = Math.round(totalFuelAddedLiters - tankCapacity);
    return {
      hasDiscrepancy: true,
      type: 'tank_limit_exceeded',
      badgeText: `⚠️ Перелив бака: +${diff} л (заправлено ${totalFuelAddedLiters} л при баке ${tankCapacity} л)`,
      shortBadgeText: '⚠️',
      badgeClass: 'bg-rose-600 text-white border-rose-700',
      isCalibrated,
      lastCalibratedAt: currentFuelInfo.lastCalibratedAt,
      tankCapacity,
      currentTankLiters,
      totalFuelAddedLiters,
      fuelConsumedLiters,
      estimatedRemainingLiters,
      mileageKm,
      ratePer100Km,
    };
  }

  // 2. Перелив с учетом начального остатка: остаток + заправка > емкость бака (+ погрешность 5 л)
  // Срабатывает только если машина была откалибрована администратором
  if (isCalibrated && currentTankLiters + totalFuelAddedLiters > tankCapacity + 5) {
    const diff = Math.round(currentTankLiters + totalFuelAddedLiters - tankCapacity);
    return {
      hasDiscrepancy: true,
      type: 'overflow',
      badgeText: `⚠️ Перелив с остатком: +${diff} л (в баке ${currentTankLiters} л + заправка ${totalFuelAddedLiters} л > бака ${tankCapacity} л)`,
      shortBadgeText: '⚠️',
      badgeClass: 'bg-rose-600 text-white border-rose-700',
      isCalibrated,
      lastCalibratedAt: currentFuelInfo.lastCalibratedAt,
      tankCapacity,
      currentTankLiters,
      totalFuelAddedLiters,
      fuelConsumedLiters,
      estimatedRemainingLiters,
      mileageKm,
      ratePer100Km,
    };
  }

  // 3. Сухой бак: потрачено больше, чем было в баке с учетом заправки
  // ВНИМАНИЕ: Срабатывает ТОЛЬКО если автомобиль был явно откалиброван администратором.
  // Если машина еще не калибровалась — проверка сухого бака не производится, чтобы избежать ложных алертов.
  if (isCalibrated && currentTankLiters + totalFuelAddedLiters - fuelConsumedLiters < -8) {
    const diff = Math.round(
      Math.abs(currentTankLiters + totalFuelAddedLiters - fuelConsumedLiters),
    );
    return {
      hasDiscrepancy: true,
      type: 'dry_tank',
      badgeText: `⚠️ Нехватка топлива: -${diff} л (пробег ${mileageKm} км съел больше, чем было)`,
      shortBadgeText: '⚠️',
      badgeClass: 'bg-rose-600 text-white border-rose-700',
      isCalibrated,
      lastCalibratedAt: currentFuelInfo.lastCalibratedAt,
      tankCapacity,
      currentTankLiters,
      totalFuelAddedLiters,
      fuelConsumedLiters,
      estimatedRemainingLiters,
      mileageKm,
      ratePer100Km,
    };
  }

  return {
    hasDiscrepancy: false,
    isCalibrated,
    lastCalibratedAt: currentFuelInfo.lastCalibratedAt,
    tankCapacity,
    currentTankLiters,
    totalFuelAddedLiters,
    fuelConsumedLiters,
    estimatedRemainingLiters,
    mileageKm,
    ratePer100Km,
  };
}

/**
 * Стандартный перечень категорий/узлов автомобиля для автосервиса и гаража.
 * Используется для классификации ручных работ и последующего формирования прайс-листа.
 */
export const GARAGE_WORK_CATEGORIES = [
  'Подвеска и ходовая',
  'Тормозная система',
  'Электрика',
  'Двигатель и навесное',
  'Трансмиссия и сцепление',
  'Рулевое управление',
  'Выхлопная система',
  'Топливная система',
  'Охлаждение и отопление',
  'ТО и регламент',
  'Кузов и кабина',
  'Шиномонтаж и колёса',
  'Диагностика',
  'Прочее / Слесарные работы',
] as const;

export type GarageWorkCategory = (typeof GARAGE_WORK_CATEGORIES)[number];

/** Стандартные действия (глаголы) для «Правила 3-х слов» */
export const GARAGE_WORK_ACTIONS = [
  'Замена',
  'Снятие и установка',
  'Ремонт',
  'Диагностика',
  'Регулировка',
  'Прочистка / Промывка',
  'Прокачка',
  'Протяжка',
  'Смазка / Шприцевание',
  'Сварочные работы',
  'Изготовление',
  'Дефектовка',
  'ТО / Обслуживание',
] as const;

export type GarageWorkAction = (typeof GARAGE_WORK_ACTIONS)[number];

/** Стандартные стороны / положения детали */
export const GARAGE_WORK_POSITIONS = [
  { value: '', label: '— Без стороны (общее)' },
  { value: 'передняя ось', label: 'Передняя ось (обе стороны)' },
  { value: 'передний левый', label: 'Передний левый' },
  { value: 'передний правый', label: 'Передний правый' },
  { value: 'задняя ось', label: 'Задняя ось (обе стороны)' },
  { value: 'задний левый', label: 'Задний левый' },
  { value: 'задний правый', label: 'Задний правый' },
  { value: 'обе стороны', label: 'Обе стороны' },
  { value: 'верхний', label: 'Верхний' },
  { value: 'нижний', label: 'Нижний' },
  { value: 'внутренний', label: 'Внутренний' },
  { value: 'внешний', label: 'Внешний' },
  { value: 'средний', label: 'Средний / промежуточный' },
] as const;

/** Популярные узлы и детали для подсказок автодополнения (из архива СТО) */
export const POPULAR_GARAGE_COMPONENTS = [
  'тормозные колодки',
  'масло двигателя',
  'подвесной подшипник',
  'амортизаторы',
  'втулки стабилизатора',
  'стойки стабилизатора',
  'крестовины карданного вала',
  'тормозной цилиндр',
  'сальник ступицы',
  'сальник редуктора',
  'шкворни',
  'глушитель',
  'хомуты глушителя',
  'радиатор печки',
  'шланги охлаждения / печки',
  'стартер',
  'генератор',
  'короткая тяга',
  'рулевая рейка',
  'рулевой наконечник',
  'шпильки ступицы',
  'рессоры',
  'стремянки рессор',
  'сайлентблоки',
  'вилка сцепления',
  'цилиндр сцепления',
  'датчик ABS',
  'воздушный фильтр',
  'топливный фильтр',
  'масляный фильтр',
  'колёса / шины',
  'подушки кабины / кузова',
  'трос ручника',
  'электропроводка',
] as const;

/** Собирает итоговое наименование работы по формуле «Действие + Деталь + Сторона» */
export function buildStandardWorkName(
  action: string,
  component: string,
  position?: string,
): string {
  const act = action.trim();
  const comp = component.trim();
  const pos = position?.trim();
  if (!act && !comp) return '';
  if (!act) return pos ? `${comp} (${pos})` : comp;
  if (!comp) return act;
  return pos ? `${act} ${comp} (${pos})` : `${act} ${comp}`;
}

export interface TripRouteLeg {
  n: number;
  from: string;
  to: string;
  route: string;
  dep: string;
  dur: string;
  arr: string;
  date: string;
  km: number;
  startOdo?: number;
  endOdo?: number;
}

export interface ParsedTripRouteSheet {
  isAutoDeparture: boolean;
  hasRouteSheet: boolean;
  legs: TripRouteLeg[];
  totalKm: number;
  startOdo?: number;
  endOdo?: number;
  routeSummary: string;
  cleanNote: string;
}

/**
 * Парсер маршрутного листа из заметки рейса (driver_note).
 * Извлекает структурированные плечи/рейсы [ROUTE_LEGS:...],
 * признак автовыезда и формирует ультра-компактный вид по стандартам AGENTS.md.
 */
export function parseTripRouteSheet(note: string | null | undefined): ParsedTripRouteSheet {
  const raw = String(note || '').trim();
  const isAutoDeparture =
    raw.includes('Автомашина выехала без заявки') ||
    raw.includes('⚡ Автовыезд') ||
    raw.includes('[АВТОВЫЕЗД]') ||
    raw.includes('Авто-старт по геозоне Wialon');

  let legs: TripRouteLeg[] = [];
  let totalKm = 0;
  let startOdo: number | undefined;
  let endOdo: number | undefined;
  let routeSummary = '';

  const legsMatch = raw.match(/\[ROUTE_LEGS:(\[.*?\])\]/s) || raw.match(/\[ROUTE_LEGS:(.+?)\]\]/s);
  if (legsMatch && legsMatch[1]) {
    try {
      legs = JSON.parse(legsMatch[1]);
      if (Array.isArray(legs) && legs.length > 0) {
        totalKm = legs.reduce((sum, l) => sum + (Number(l.km) || 0), 0);
        startOdo = legs[0]?.startOdo;
        endOdo = legs[legs.length - 1]?.endOdo;

        const locs: string[] = [];
        for (const l of legs) {
          if (!locs.includes(l.from)) locs.push(l.from);
          if (!locs.includes(l.to)) locs.push(l.to);
        }
        routeSummary = locs.join(' ➔ ');
      }
    } catch {}
  }

  // Очистка заметки от технического JSON и старых многословных предупреждений
  let cleanNote = raw
    .replace(/\[ROUTE_LEGS:\[.*?\]\]/s, '')
    .replace(/\[ROUTE_LEGS:.*?\]\]/s, '')
    .replace(/\[ROUTE_LEGS:.*?\]/s, '')
    .replace(
      /⚠️\s*Внимание:\s*Автомашина выехала без заявки по геозоне Wialon! Поля заявки пустые, требуется заполнение\.?/gi,
      '',
    )
    .replace(/\[CARRYOVER:.*?\]/g, '')
    .replace(/\[CASH_NOT_COLLECTED.*?\]/g, '')
    .replace(/\[НЕ СДАНО В КАССУ.*?\]/g, '')
    .replace(/\[ПЕРЕНОС НАЛИЧНЫХ.*?\]/g, '')
    .replace(/\[WIALON_STATE:.*?\]/g, '')
    .replace(/\[WIALON_AUDIT:.*?\]/g, '')
    .replace(/\[Шайтанка.*?\]/g, '')
    .replace(/\[.*?➔.*?\]/g, '')
    .replace(/⚡\s*Автовыезд/g, '')
    .replace(/\[АВТОВЫЕЗД\]/g, '')
    .trim();

  // Удаляем дублирующиеся пробелы и переносы
  cleanNote = cleanNote.replace(/\n{2,}/g, '\n').trim();

  return {
    isAutoDeparture,
    hasRouteSheet: legs.length > 0,
    legs,
    totalKm,
    startOdo,
    endOdo,
    routeSummary,
    cleanNote,
  };
}

/**
 * Формирует строку заметки с вложенным JSON маршрутного листа [ROUTE_LEGS:...]
 */
export function encodeTripRouteSheet(
  legs: TripRouteLeg[],
  existingNote?: string | null,
  isAuto = true,
): string {
  const prevClean = String(existingNote || '')
    .replace(/\[ROUTE_LEGS:\[.*?\]\]/s, '')
    .replace(
      /⚠️\s*Внимание:\s*Автомашина выехала без заявки по геозоне Wialon! Поля заявки пустые, требуется заполнение\.?/gi,
      '',
    )
    .replace(/\[Шайтанка.*?\]/g, '')
    .replace(/\[.*?➔.*?\]/g, '')
    .replace(/⚡\s*Автовыезд/g, '')
    .replace(/\[АВТОВЫЕЗД\]/g, '')
    .trim();

  const autoPrefix = isAuto ? '⚡ Автовыезд' : '';
  const legsPayload = `[ROUTE_LEGS:${JSON.stringify(legs)}]`;

  const parts: string[] = [];
  if (autoPrefix && !prevClean.includes(autoPrefix)) {
    parts.push(autoPrefix);
  }
  if (prevClean) {
    parts.push(prevClean);
  }
  parts.push(legsPayload);

  return parts.join('\n').trim();
}

/**
 * Проверяет, является ли комментарий/замечание водителя к заказу содержательным.
 * Отсеивает технические авто-заглушки Wialon/системы (например, 'Керн Геостройиндустрия', 'Заявка ...').
 */
export function isMeaningfulDriverComment(comment: string | null | undefined): boolean {
  if (!comment) return false;
  const trimmed = comment.trim();
  if (!trimmed) return false;

  const lower = trimmed.toLowerCase();
  if (lower.startsWith('керн геостройиндустрия')) return false;
  if (lower.startsWith('заявка ооо "геостройиндустрия"')) return false;
  if (lower.startsWith('заявка ооо «геостройиндустрия»')) return false;
  if (/^заявка\s+.*?:\s+.*?\(.*?км\)$/i.test(trimmed)) return false;

  return true;
}

export * from './env';
export * from './session';
export * from './pin';
export * from './rateLimit';
export * from './cron';
export * from './logger';
export * from './postgrest';
export * from './apiHandler';
export * from './crypto';
export * from './modules';
export * from './orgSettings';
export * from './tripCalc';
export * from './passDocumentsSchemas';
export * from './shuttleSchemas';
export * from './shuttleCalc';
export * from './prepaymentSchemas';
export * from './quickOrderSchemas';
