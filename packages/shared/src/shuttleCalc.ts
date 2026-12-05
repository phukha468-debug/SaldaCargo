import type { ShuttleDirection } from './shuttleSchemas';

/**
 * Переводит денежную строку или число в целочисленные копейки без потерь точности float.
 */
export function parseMoneyToKopeks(value: string | number | null | undefined): number {
  if (value === null || value === undefined || value === '') return 0;
  const normalized = typeof value === 'number' ? value.toFixed(2) : String(value).trim();
  const match = normalized.match(/^(-?\d+)(?:\.(\d{1,2}))?$/);
  const wholeGroup = match?.[1];
  if (!wholeGroup) {
    const fallback = Number(normalized);
    if (!Number.isFinite(fallback)) return 0;
    return Math.round(fallback * 100);
  }
  const sign = wholeGroup.startsWith('-') ? -1 : 1;
  const whole = Math.abs(parseInt(wholeGroup, 10));
  const fracRaw = (match?.[2] ?? '').padEnd(2, '0');
  const frac = parseInt(fracRaw, 10);
  return sign * (whole * 100 + frac);
}

/**
 * Форматирует целочисленные копейки в строгий формат DECIMAL(12,2) ("2500.00").
 */
export function formatKopeksToMoney(kopeks: number): string {
  const safe = Math.round(kopeks);
  const sign = safe < 0 ? '-' : '';
  const abs = Math.abs(safe);
  const rub = Math.floor(abs / 100);
  const kop = String(abs % 100).padStart(2, '0');
  return `${sign}${rub}.${kop}`;
}

/**
 * Суммирует массив денежных строк строго в копейках и возвращает строку DECIMAL(12,2).
 */
export function sumMoneyStrings(values: Array<string | number | null | undefined>): string {
  let totalKopeks = 0;
  for (const v of values) {
    totalKopeks += parseMoneyToKopeks(v);
  }
  return formatKopeksToMoney(totalKopeks);
}

export interface CalculateShuttleAmountsInput {
  basePrice: string | number;
  perStopPrice: string | number;
  hasStops: boolean;
  stopsCount: number;
  includedStopsCount?: number;
  isInternal: boolean;
  driverAmountOverride?: string | null;
}

export interface CalculatedShuttleAmounts {
  tariffAmount: string;
  clientAmount: string;
  driverAmount: string;
  billableStopsCount: number;
}

/**
 * Рассчитывает стоимость рейса развозки:
 * - Платные адреса = max(0, stops_count - included_stops_count)
 * - Тариф рейса = base_price + (has_stops ? billable_stops_count * per_stop_price : 0)
 * - clientAmount = 0.00 для внутренних маршрутов собственной организации, иначе 100% тарифа
 * - driverAmount = ручной ввод администратора (если передан), иначе 100% тарифа
 */
export function calculateShuttleAmounts(
  input: CalculateShuttleAmountsInput,
): CalculatedShuttleAmounts {
  const baseKopeks = Math.max(0, parseMoneyToKopeks(input.basePrice));
  const perStopKopeks = input.hasStops ? Math.max(0, parseMoneyToKopeks(input.perStopPrice)) : 0;
  const safeStopsCount = input.hasStops ? Math.max(0, Math.trunc(input.stopsCount)) : 0;
  const safeIncludedStops = input.hasStops
    ? Math.max(0, Math.trunc(input.includedStopsCount ?? 0))
    : 0;
  const billableStopsCount = Math.max(0, safeStopsCount - safeIncludedStops);

  const tariffKopeks = baseKopeks + billableStopsCount * perStopKopeks;
  const tariffAmount = formatKopeksToMoney(tariffKopeks);

  const clientAmount = input.isInternal ? '0.00' : tariffAmount;

  const hasOverride =
    input.driverAmountOverride !== undefined &&
    input.driverAmountOverride !== null &&
    input.driverAmountOverride.trim() !== '';

  const driverAmount = hasOverride
    ? formatKopeksToMoney(Math.max(0, parseMoneyToKopeks(input.driverAmountOverride)))
    : tariffAmount;

  return {
    tariffAmount,
    clientAmount,
    driverAmount,
    billableStopsCount,
  };
}

export interface FormatShuttleRouteLineInput {
  originName: string;
  destinationName: string;
  directionType: ShuttleDirection;
  hasStops: boolean;
  stops: string[];
  isExtra: boolean;
}

/**
 * Формирует официальную строку маршрута и упорядоченных адресных точек для отчёта/счёта.
 */
export function formatShuttleRouteLine(input: FormatShuttleRouteLineInput): string {
  const origin = input.originName.trim();
  const destination = input.destinationName.trim();
  const cleanStops = input.hasStops
    ? input.stops.map((s) => s.trim()).filter((s) => s.length > 0)
    : [];

  const addressesBlock =
    cleanStops.length > 0
      ? ` (${cleanStops.map((addr, idx) => `${idx + 1}: ${addr}`).join(', ')})`
      : '';

  const extraSuffix = input.isExtra ? ' [Доп. рейс]' : '';

  if (input.directionType === 'from_destination') {
    return `${destination} — ${origin}${addressesBlock}${extraSuffix}`;
  }

  return `${origin}${addressesBlock} — ${destination}${extraSuffix}`;
}

export function formatIsoDateRu(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}.${parts[1]}.${parts[0]}`;
}

export function formatMoneyDisplayRu(moneyStr: string): string {
  const kopeks = parseMoneyToKopeks(moneyStr);
  const rub = kopeks / 100;
  const hasKopecks = kopeks % 100 !== 0;
  const formatted = rub
    .toLocaleString('ru-RU', {
      minimumFractionDigits: hasKopecks ? 2 : 0,
      maximumFractionDigits: 2,
    })
    .replace(/\u00A0/g, ' ');
  return `${formatted} ₽`;
}

export interface ShuttleReportLineItem {
  workDate: string;
  formattedLine: string;
  amount: string;
  notes?: string | null;
}

/**
 * Генерирует готовый многострочный текст расшифровки перевозок за период для счёта / акта.
 */
export function buildFormattedShuttleReportText(items: ShuttleReportLineItem[]): string {
  if (items.length === 0) return '';

  const sorted = [...items].sort((a, b) => a.workDate.localeCompare(b.workDate));
  const lines: string[] = [];
  let prevDate = '';

  for (const item of sorted) {
    const dateRu = formatIsoDateRu(item.workDate);
    const prefix = item.workDate !== prevDate ? `${dateRu} ` : '           ';
    prevDate = item.workDate;
    const compactLine = item.formattedLine.replace(/Адрес\s+(\d+:)/g, '$1');
    const notePart = item.notes?.trim() ? ` (${item.notes.trim()})` : '';
    lines.push(`${prefix}${compactLine}${notePart}`);
  }

  const totalMoney = sumMoneyStrings(sorted.map((i) => i.amount));
  lines.push(`ИТОГО: ${formatMoneyDisplayRu(totalMoney)}`);
  return lines.join('\n');
}
