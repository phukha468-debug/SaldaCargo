export const DEFAULT_INVOICE_CITIES = ['В.Салда', 'Екатеринбург', 'Тюмень', 'Челябинск'] as const;

export const LAST_INVOICE_NUMBER_STORAGE_KEY = 'salda_last_invoice_number';
export const LAST_TN_NUMBER_STORAGE_KEY = 'salda_last_tn_number';

export interface InvoiceTemplateParts {
  routeFrom: string;
  routeTo: string;
  tn: string;
  vehicle: string;
  driver: string;
  contract: string;
}

const SETTLEMENT_PREFIX_RE = /^(?:г\.|г\s+|пос\.|п\.|пгт\.|с\.|дер\.|д\.|ст\.|рп\.)\s*/i;
const CITY_PREFIX_ONLY_RE = /^г\.?\s+/i;
const ARROW_SPLIT_RE = /\s*(?:→|➔|->)\s*/;

/**
 * Добавляет префикс «г.» перед названием города, если не указан другой префикс населённого пункта.
 * Корректно обрабатывает составные сегменты со стрелками («Тюмень ➔ Сугат»).
 */
export function formatCityWithPrefix(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';

  const formatSingle = (segment: string): string => {
    const clean = segment.trim();
    if (!clean) return '';
    if (/^г\s+/i.test(clean)) {
      return `г. ${clean.replace(/^г\s+/i, '').trim()}`;
    }
    if (/^г\.(?!\s)/i.test(clean)) {
      return `г. ${clean.slice(2).trim()}`;
    }
    if (SETTLEMENT_PREFIX_RE.test(clean)) {
      return clean;
    }
    return `г. ${clean}`;
  };

  if (ARROW_SPLIT_RE.test(trimmed)) {
    return trimmed.split(ARROW_SPLIT_RE).map(formatSingle).filter(Boolean).join(' ➔ ');
  }

  return formatSingle(trimmed);
}

/**
 * Убирает префикс «г.» для отображения чистого названия города в поле ввода.
 * Иные префиксы (пос., с., дер. и т.д.) сохраняет.
 */
export function stripLeadingCityPrefix(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';

  const stripSingle = (segment: string): string => {
    const clean = segment.trim();
    if (!clean) return '';
    if (CITY_PREFIX_ONLY_RE.test(clean)) {
      return clean.replace(CITY_PREFIX_ONLY_RE, '').trim();
    }
    if (/^г\./i.test(clean)) {
      return clean.slice(2).trim();
    }
    return clean;
  };

  if (ARROW_SPLIT_RE.test(trimmed)) {
    return trimmed.split(ARROW_SPLIT_RE).map(stripSingle).filter(Boolean).join(' ➔ ');
  }

  return stripSingle(trimmed);
}

export function splitRouteEndpoints(raw: string): { from: string; to: string } {
  const clean = raw.trim();
  if (!clean) return { from: '', to: '' };

  // 1. Разделитель « - » (пробел-дефис-пробел) — безопасно для городов с дефисом («Каменск-Уральский»)
  const spacedDashIdx = clean.lastIndexOf(' - ');
  if (spacedDashIdx > 0 && spacedDashIdx < clean.length - 3) {
    return {
      from: stripLeadingCityPrefix(clean.slice(0, spacedDashIdx)),
      to: stripLeadingCityPrefix(clean.slice(spacedDashIdx + 3)),
    };
  }

  // 2. Разделитель «-» непосредственно перед префиксом населённого пункта («г. В.Салда-г. Екатеринбург»)
  const prefixDashMatch = clean.match(
    /^(.+?)\s*-\s*((?:г\.|пос\.|п\.|пгт\.|с\.|дер\.|д\.|ст\.|рп\.).+)$/i,
  );
  if (prefixDashMatch?.[1]?.trim() && prefixDashMatch?.[2]?.trim()) {
    return {
      from: stripLeadingCityPrefix(prefixDashMatch[1]),
      to: stripLeadingCityPrefix(prefixDashMatch[2]),
    };
  }

  // 3. Стрелки (→, ➔, ->)
  const arrowParts = clean
    .split(ARROW_SPLIT_RE)
    .map((s) => s.trim())
    .filter(Boolean);
  if (arrowParts.length >= 2) {
    return {
      from: stripLeadingCityPrefix(arrowParts[0] || ''),
      to: stripLeadingCityPrefix(arrowParts[arrowParts.length - 1] || ''),
    };
  }

  // 4. Обычный дефис (если нет стрелок и пробельного дефиса)
  const dashIdx = clean.indexOf('-');
  if (dashIdx > 0 && dashIdx < clean.length - 1) {
    return {
      from: stripLeadingCityPrefix(clean.slice(0, dashIdx)),
      to: stripLeadingCityPrefix(clean.slice(dashIdx + 1)),
    };
  }

  return { from: stripLeadingCityPrefix(clean), to: '' };
}

export function formatInvoiceDescriptionFromParts(parts: InvoiceTemplateParts): string {
  const from = formatCityWithPrefix(parts.routeFrom);
  const to = formatCityWithPrefix(parts.routeTo);
  const route = from && to ? `${from} - ${to}` : from || to || '___';
  const tn = parts.tn.trim() || '___';
  const vehicle = parts.vehicle.trim() || '___';
  const driver = parts.driver.trim() || '___';
  const contract = parts.contract.trim();
  const base = `Транспортные услуги по маршруту ${route}. ТН №${tn}, а/м ${vehicle}, вод. ${driver}.`;
  return contract ? `${base} Договор №${contract}` : `${base} Договор №___`;
}

export function parseInvoiceDescriptionToParts(
  text: string,
  fallback: InvoiceTemplateParts,
): InvoiceTemplateParts {
  const clean = text.trim();
  if (!clean) return fallback;

  const routeMatch = clean.match(/по маршруту\s+(.+?)(?:\.\s*ТН|\s+ТН)(?=[\s№]|$)/i);
  // Якорь перед «ТН» не даёт регулярке сработать на «тн» внутри слова «Транспортные»
  const tnMatch = clean.match(/(?:^|[\s.,;])ТН\s*№?\s*(.+?)(?:,\s*а[\\/]м|\s+а[\\/]м)/i);
  const vehicleMatch = clean.match(/а[\\/]м\s+(.+?)(?:,\s*вод\.|\s+вод\.)/i);
  const driverMatch = clean.match(/вод\.\s*([^.,]+?)(?:\.|\s+Договор|$)/i);
  const contractMatch = clean.match(/Договор\s*№?\s*([^\s.,]+)/i);

  const parsedRoute = routeMatch?.[1]?.trim() ? splitRouteEndpoints(routeMatch[1].trim()) : null;

  return {
    routeFrom: parsedRoute?.from || fallback.routeFrom,
    routeTo: parsedRoute?.to || fallback.routeTo,
    tn: tnMatch?.[1]?.trim() || fallback.tn,
    vehicle: vehicleMatch?.[1]?.trim() || fallback.vehicle,
    driver: driverMatch?.[1]?.trim() || fallback.driver,
    contract: contractMatch?.[1]?.trim() || fallback.contract,
  };
}

/**
 * Извлекает максимальный числовой номер из строки (поддерживает «181», «272, 273, 274», «ТрН-26/1664», «181/2026»).
 */
export function extractMaxNumericPart(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const tokens = trimmed
    .split(/[,;]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  let maxNum: number | null = null;

  for (const token of tokens) {
    // Формат «123/2026» или «123\2026» — берём число до года
    const yearSuffixMatch = token.match(/^.*?(\d+)[/\\]20\d{2}$/);
    const candidateStr = yearSuffixMatch ? yearSuffixMatch[1] : token.match(/(\d+)(?!.*\d)/)?.[1];

    if (!candidateStr) continue;
    const parsed = Number.parseInt(candidateStr, 10);
    if (Number.isFinite(parsed) && parsed > 0) {
      maxNum = maxNum === null ? parsed : Math.max(maxNum, parsed);
    }
  }

  return maxNum;
}

/**
 * Вычисляет следующий порядковый номер на основе всех существующих значений из БД и сохранённого последнего номера.
 */
export function computeNextSequentialNumber(
  existingValues: Array<string | null | undefined>,
  storedLast?: string | null,
): string {
  let maxNum: number | null = extractMaxNumericPart(storedLast);

  for (const val of existingValues) {
    const num = extractMaxNumericPart(val);
    if (num !== null) {
      maxNum = maxNum === null ? num : Math.max(maxNum, num);
    }
  }

  return maxNum !== null ? String(maxNum + 1) : '1';
}

export function readStoredNumber(storageKey: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(storageKey);
  } catch {
    return null;
  }
}

export function saveMaxStoredNumber(storageKey: string, value: string | null | undefined): void {
  if (typeof window === 'undefined') return;
  const incomingMax = extractMaxNumericPart(value);
  if (incomingMax === null) return;
  try {
    const existingMax = extractMaxNumericPart(window.localStorage.getItem(storageKey));
    const nextMax = existingMax !== null ? Math.max(existingMax, incomingMax) : incomingMax;
    window.localStorage.setItem(storageKey, String(nextMax));
  } catch {
    // ignore storage errors
  }
}
