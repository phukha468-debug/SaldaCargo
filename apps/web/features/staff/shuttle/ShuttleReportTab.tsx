'use client';

import React, { Fragment, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { formatKopeksToMoney, parseMoneyToKopeks, sumMoneyStrings } from '@saldacargo/shared';
import { Money } from '@saldacargo/ui';
import {
  formatIsoDateShortRu,
  formatLogDirectionTitle,
  type CounterpartyOption,
  type ShuttleLogDto,
  type ShuttleReportResponse,
  type ShuttleRouteDto,
} from './types';

interface ShuttleReportTabProps {
  driverId: string;
  driverName: string;
  organizationName: string;
  initialFrom: string;
  initialTo: string;
  routes: ShuttleRouteDto[];
  counterparties: CounterpartyOption[];
  onBilled: () => void;
}

const SHORT_WEEKDAYS = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'] as const;

function toIsoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function getWorkweekRange(offsetWeeks: number): { from: string; to: string } {
  const now = new Date();
  const dow = (now.getDay() + 6) % 7; // Пн = 0 .. Вс = 6
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - dow + offsetWeeks * 7);
  const friday = new Date(monday);
  friday.setDate(monday.getDate() + 4);
  return { from: toIsoDate(monday), to: toIsoDate(friday) };
}

function formatDayMonth(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}.${parts[1]}`;
}

function getShortWeekday(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return '';
  const dt = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  return SHORT_WEEKDAYS[dt.getDay()] ?? '';
}

function buildShortInvoiceDescription(
  routeShortName: string | null,
  fromIso: string,
  toIso: string,
): string {
  const wFrom = getShortWeekday(fromIso);
  const wTo = getShortWeekday(toIso);
  const prefix = routeShortName ? `Развозка (${routeShortName})` : 'Развозка';

  if (fromIso === toIso) {
    return `${prefix} ${formatDayMonth(fromIso)}${wFrom ? ` (${wFrom})` : ''}`;
  }

  const weekdaySpan = wFrom && wTo ? ` (${wFrom}–${wTo})` : '';
  return `${prefix} ${formatDayMonth(fromIso)}–${formatDayMonth(toIso)}${weekdaySpan}`;
}

function getRouteShortTitle(route: ShuttleRouteDto): string {
  return route.destination_name?.trim() || route.name?.trim() || 'Маршрут';
}

function calcLogExtraKopeks(item: ShuttleLogDto): number {
  const perStop = parseMoneyToKopeks(item.per_stop_snapshot);
  const included = Math.max(0, item.included_stops_snapshot);
  const extraCount = Math.max(0, item.stops.length - included);
  return extraCount * perStop;
}

function getLogEffectiveAmount(item: ShuttleLogDto): string {
  return item.is_internal ? item.driver_amount : item.client_amount;
}

export const ShuttleReportTab: React.FC<ShuttleReportTabProps> = ({
  driverId,
  organizationName,
  initialFrom,
  initialTo,
  routes,
  counterparties,
  onBilled,
}) => {
  const defaultWeek = useMemo(() => getWorkweekRange(0), []);
  const [dateFrom, setDateFrom] = useState(defaultWeek.from || initialFrom);
  const [dateTo, setDateTo] = useState(defaultWeek.to || initialTo);

  const [selectedRouteId, setSelectedRouteId] = useState<string>(() => {
    const firstExternal = routes.find((r) => !r.is_internal);
    return firstExternal?.id ?? routes[0]?.id ?? '';
  });

  const [onlyUnbilled, setOnlyUnbilled] = useState(false);
  const [viewMode, setViewMode] = useState<'compact' | 'excel'>('compact');

  const [billCounterpartyOverrides, setBillCounterpartyOverrides] = useState<
    Record<string, string>
  >({});
  const [invoiceDescOverride, setInvoiceDescOverride] = useState<string | null>(null);
  const [billingBusy, setBillingBusy] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [actionError, setActionError] = useState('');

  const routeMap = useMemo(() => {
    const m = new Map<string, ShuttleRouteDto>();
    for (const r of routes) m.set(r.id, r);
    return m;
  }, [routes]);

  const effectiveRouteId = useMemo(() => {
    if (selectedRouteId && routeMap.has(selectedRouteId)) return selectedRouteId;
    const firstExternal = routes.find((r) => !r.is_internal);
    return firstExternal?.id ?? routes[0]?.id ?? '';
  }, [selectedRouteId, routeMap, routes]);

  const activeRoute = effectiveRouteId ? (routeMap.get(effectiveRouteId) ?? null) : null;

  // Загружаем все рейсы водителя за период один раз, чтобы карточки маршрутов
  // показывали живые суммы и переключение между маршрутами было мгновенным.
  const {
    data: report = null,
    isLoading: loading,
    error: queryError,
    refetch: refetchReport,
  } = useQuery<ShuttleReportResponse>({
    queryKey: ['shuttle-report-all', driverId, dateFrom, dateTo],
    queryFn: async () => {
      const params = new URLSearchParams({
        date_from: dateFrom,
        date_to: dateTo,
        driver_id: driverId,
        billing_filter: 'all',
      });

      const res = await fetch(`/api/staff/shuttle/report?${params.toString()}`);
      const data = (await res.json()) as ShuttleReportResponse & { error?: string };
      if (!res.ok) throw new Error(data.error || 'Ошибка формирования отчёта');
      return data;
    },
  });

  const error = actionError || (queryError instanceof Error ? queryError.message : '');

  const allItems = useMemo(() => report?.items ?? [], [report]);

  // Статистика по каждому маршруту для верхних карточек-кнопок
  const routeStatsMap = useMemo(() => {
    const map = new Map<
      string,
      { count: number; totalAmount: string; unbilledCount: number; unbilledAmount: string }
    >();
    for (const r of routes) {
      const rItems = allItems.filter((i) => i.route_id === r.id);
      const unbilled = rItems.filter((i) => !i.is_internal && i.invoice_status === 'unbilled');
      map.set(r.id, {
        count: rItems.length,
        totalAmount: sumMoneyStrings(rItems.map((i) => getLogEffectiveAmount(i))),
        unbilledCount: unbilled.length,
        unbilledAmount: sumMoneyStrings(unbilled.map((i) => i.client_amount)),
      });
    }
    return map;
  }, [routes, allItems]);

  const visibleItems = useMemo(() => {
    return allItems.filter((item) => {
      if (effectiveRouteId && item.route_id !== effectiveRouteId) return false;
      if (onlyUnbilled && (item.is_internal || item.invoice_status !== 'unbilled')) return false;
      return true;
    });
  }, [allItems, effectiveRouteId, onlyUnbilled]);

  const unbilledItems = useMemo(
    () =>
      allItems.filter(
        (item) =>
          (!effectiveRouteId || item.route_id === effectiveRouteId) &&
          !item.is_internal &&
          item.invoice_status === 'unbilled',
      ),
    [allItems, effectiveRouteId],
  );

  const unbilledTotalAmount = useMemo(
    () => sumMoneyStrings(unbilledItems.map((i) => i.client_amount)),
    [unbilledItems],
  );

  const totals = useMemo(() => {
    const baseKopeks = visibleItems.reduce(
      (acc, i) => acc + parseMoneyToKopeks(i.base_price_snapshot),
      0,
    );
    const extraKopeks = visibleItems.reduce((acc, i) => acc + calcLogExtraKopeks(i), 0);
    const extraStopsCount = visibleItems.reduce((acc, i) => {
      const included = Math.max(0, i.included_stops_snapshot);
      return acc + Math.max(0, i.stops.length - included);
    }, 0);
    const grandTotal = sumMoneyStrings(visibleItems.map((i) => getLogEffectiveAmount(i)));
    return {
      count: visibleItems.length,
      baseAmount: formatKopeksToMoney(baseKopeks),
      extraAmount: formatKopeksToMoney(extraKopeks),
      extraStopsCount,
      grandTotal,
    };
  }, [visibleItems]);

  const billCounterpartyId = useMemo(() => {
    const override = billCounterpartyOverrides[effectiveRouteId];
    if (override !== undefined) return override;
    if (activeRoute?.counterparty_id) return activeRoute.counterparty_id;
    return counterparties[0]?.id ?? '';
  }, [billCounterpartyOverrides, effectiveRouteId, activeRoute, counterparties]);

  const autoInvoiceDescription = useMemo(() => {
    const targetDates = unbilledItems.map((i) => i.work_date).sort();
    const minD = targetDates[0] ?? dateFrom;
    const maxD = targetDates[targetDates.length - 1] ?? dateTo;
    const shortTitle = activeRoute ? getRouteShortTitle(activeRoute) : null;
    return buildShortInvoiceDescription(shortTitle, minD, maxD);
  }, [unbilledItems, dateFrom, dateTo, activeRoute]);

  const effectiveInvoiceDescription = invoiceDescOverride ?? autoInvoiceDescription;

  const applyPreset = (preset: 'this_workweek' | 'prev_workweek' | 'month') => {
    setInvoiceDescOverride(null);
    if (preset === 'month') {
      const now = new Date();
      const start = new Date(now.getFullYear(), now.getMonth(), 1);
      const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
      setDateFrom(toIsoDate(start));
      setDateTo(toIsoDate(end));
      return;
    }

    const range = getWorkweekRange(preset === 'prev_workweek' ? -1 : 0);
    setDateFrom(range.from);
    setDateTo(range.to);
  };

  const handleSelectRoute = (routeId: string) => {
    setSelectedRouteId(routeId);
    setOnlyUnbilled(false);
    setInvoiceDescOverride(null);
    setActionError('');
    setStatusMsg('');
  };

  const handleDownloadExcel = async () => {
    if (visibleItems.length === 0) return;
    setExportBusy(true);
    setActionError('');
    try {
      const params = new URLSearchParams({
        date_from: dateFrom,
        date_to: dateTo,
        driver_id: driverId,
        billing_filter: onlyUnbilled ? 'unbilled_only' : 'all',
      });
      if (effectiveRouteId) params.set('route_id', effectiveRouteId);

      const res = await fetch(`/api/staff/shuttle/report/export?${params.toString()}`);
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errData.error || 'Не удалось сформировать Excel-файл');
      }

      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const routeTag = activeRoute ? getRouteShortTitle(activeRoute) : 'Развозка';
      a.download = `Отчёт_${routeTag}_${formatIsoDateShortRu(dateFrom)}-${formatIsoDateShortRu(dateTo)}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Ошибка выгрузки Excel');
    } finally {
      setExportBusy(false);
    }
  };

  const handleBillToReceivables = async () => {
    const unbilledIds = unbilledItems.map((i) => i.id);
    if (unbilledIds.length === 0) {
      setActionError('В выбранном периоде нет невыставленных клиентских рейсов');
      return;
    }
    if (!billCounterpartyId) {
      setActionError('Выберите контрагента-заказчика для выставления счёта');
      return;
    }

    setBillingBusy(true);
    setActionError('');
    setStatusMsg('');
    try {
      const todayIso = toIsoDate(new Date());
      const res = await fetch('/api/staff/shuttle/report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          log_ids: unbilledIds,
          counterparty_id: billCounterpartyId,
          invoice_date: todayIso,
          description_override: effectiveInvoiceDescription.trim() || undefined,
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        counterparty_name?: string;
        billed_runs_count?: number;
      };
      if (!res.ok) throw new Error(data.error || 'Ошибка выставления счёта');

      setStatusMsg(
        `✓ Счёт передан в Дебиторку (${data.counterparty_name ?? 'Заказчик'} · ${data.billed_runs_count} рейсов · ${effectiveInvoiceDescription})`,
      );
      setInvoiceDescOverride(null);
      await refetchReport();
      onBilled();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Ошибка выставления счёта');
    } finally {
      setBillingBusy(false);
    }
  };

  const routeGridClass =
    routes.length <= 2
      ? 'grid-cols-1 md:grid-cols-2'
      : routes.length === 3
        ? 'grid-cols-1 md:grid-cols-3'
        : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4';

  return (
    <div className="space-y-3 text-xs">
      {/* 1. Динамические карточки-кнопки маршрутов организации */}
      {routes.length > 0 && (
        <div className={`grid ${routeGridClass} gap-2.5`}>
          {routes.map((rt) => {
            const isSelected = rt.id === effectiveRouteId;
            const stat = routeStatsMap.get(rt.id) ?? {
              count: 0,
              totalAmount: '0.00',
              unbilledCount: 0,
              unbilledAmount: '0.00',
            };
            const perStopKopeks = parseMoneyToKopeks(rt.per_stop_price);
            const payerLabel = rt.is_internal
              ? `${organizationName} (свой расход)`
              : rt.counterparty_name || 'Внешний заказчик';

            return (
              <button
                key={rt.id}
                type="button"
                onClick={() => handleSelectRoute(rt.id)}
                className={`text-left px-3.5 py-2.5 rounded-xl border-2 transition cursor-pointer flex items-center justify-between gap-3 ${
                  isSelected
                    ? 'bg-white border-teal-600 shadow-sm ring-2 ring-teal-500/15'
                    : 'bg-slate-50/80 border-slate-200 hover:border-slate-300 hover:bg-white'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className={`w-9 h-9 rounded-xl flex items-center justify-center text-base shrink-0 ${
                      rt.is_internal ? 'bg-amber-100 text-amber-800' : 'bg-sky-100 text-sky-800'
                    }`}
                  >
                    {rt.is_internal ? '🏠' : '🚌'}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-black text-sm text-slate-900 truncate">
                        {getRouteShortTitle(rt)}
                      </span>
                      {isSelected && (
                        <span className="px-1.5 py-0.5 rounded bg-teal-100 text-teal-800 text-[10px] font-black uppercase">
                          Выбран
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-500 truncate">
                      {payerLabel} · База <Money amount={rt.base_price} />
                      {perStopKopeks > 0 && (
                        <>
                          {' '}
                          + <Money amount={rt.per_stop_price} />
                          /адрес
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="text-right shrink-0">
                  <div className="font-mono font-black text-base text-slate-900">
                    <Money amount={stat.totalAmount} />
                  </div>
                  <div className="text-[11px] text-slate-500 font-semibold">
                    {stat.count} рейс(ов)
                    {stat.unbilledCount > 0 && (
                      <>
                        {' · '}
                        <span className="text-sky-700 font-black">
                          {stat.unbilledCount} к счёту
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* 2. Компактная 1-строчная панель периода (Пн–Пт), вида таблицы и выгрузки Excel */}
      <div className="bg-slate-50 border-2 border-slate-300 rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-black text-slate-700">Период:</span>
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => {
              setDateFrom(e.target.value);
              setInvoiceDescOverride(null);
            }}
            className="px-2 py-1 rounded-md bg-white border border-slate-300 font-mono font-bold"
          />
          <span className="text-slate-400">—</span>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => {
              setDateTo(e.target.value);
              setInvoiceDescOverride(null);
            }}
            className="px-2 py-1 rounded-md bg-white border border-slate-300 font-mono font-bold"
          />
          <button
            type="button"
            onClick={() => applyPreset('this_workweek')}
            className="px-2.5 py-1 rounded-md bg-white hover:bg-slate-100 border border-slate-300 font-bold cursor-pointer"
          >
            Эта нед. (Пн–Пт)
          </button>
          <button
            type="button"
            onClick={() => applyPreset('prev_workweek')}
            className="px-2.5 py-1 rounded-md bg-white hover:bg-slate-100 border border-slate-300 font-bold cursor-pointer"
          >
            Прошлая (Пн–Пт)
          </button>
          <button
            type="button"
            onClick={() => applyPreset('month')}
            className="px-2.5 py-1 rounded-md bg-white hover:bg-slate-100 border border-slate-300 font-bold cursor-pointer"
          >
            Месяц
          </button>

          {activeRoute && !activeRoute.is_internal && (
            <label className="ml-1.5 inline-flex items-center gap-1.5 font-bold text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={onlyUnbilled}
                onChange={(e) => setOnlyUnbilled(e.target.checked)}
                className="rounded accent-teal-600"
              />
              <span>Только к счёту</span>
            </label>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-300 overflow-hidden bg-white">
            <button
              type="button"
              onClick={() => setViewMode('compact')}
              className={`px-2.5 py-1 font-bold cursor-pointer transition ${
                viewMode === 'compact'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              1-строчный
            </button>
            <button
              type="button"
              onClick={() => setViewMode('excel')}
              className={`px-2.5 py-1 font-bold cursor-pointer transition ${
                viewMode === 'excel'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              Вид Excel
            </button>
          </div>

          <button
            type="button"
            disabled={exportBusy || visibleItems.length === 0}
            onClick={handleDownloadExcel}
            className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-black cursor-pointer disabled:opacity-40 transition"
          >
            {exportBusy ? 'Формирование...' : '📥 Скачать Excel (.xlsx)'}
          </button>
        </div>
      </div>

      {error && (
        <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-bold">
          ⚠️ {error}
        </div>
      )}
      {statusMsg && (
        <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold">
          {statusMsg}
        </div>
      )}

      {/* 3. Компактная 1-строчная полоса выставления счёта в Дебиторку (с коротким указанием дней) */}
      {activeRoute && !activeRoute.is_internal && unbilledItems.length > 0 && (
        <div className="bg-sky-50 border-2 border-sky-300 rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2">
          <div className="font-black text-sky-950 whitespace-nowrap">
            🧾 К счёту: {unbilledItems.length} рейс(ов) · <Money amount={unbilledTotalAmount} />
          </div>

          <div className="flex flex-wrap items-center gap-1.5 flex-1 justify-end min-w-[260px]">
            <input
              type="text"
              value={effectiveInvoiceDescription}
              onChange={(e) => setInvoiceDescOverride(e.target.value)}
              placeholder="Дни для счёта (напр. 30.11–04.12 Пн–Пт)"
              title="Короткое описание периода для счёта в Дебиторке"
              className="px-2.5 py-1 rounded-lg bg-white border border-sky-300 font-semibold text-slate-800 min-w-[220px] max-w-[320px] flex-1"
            />
            <select
              value={billCounterpartyId}
              onChange={(e) =>
                setBillCounterpartyOverrides((prev) => ({
                  ...prev,
                  [effectiveRouteId]: e.target.value,
                }))
              }
              className="px-2.5 py-1 rounded-lg bg-white border border-sky-300 font-bold"
            >
              <option value="">— Контрагент-заказчик —</option>
              {counterparties.map((cp) => (
                <option key={cp.id} value={cp.id}>
                  {cp.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={billingBusy}
              onClick={handleBillToReceivables}
              className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white font-black cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              {billingBusy ? 'Выставление...' : '💳 В Дебиторку'}
            </button>
          </div>
        </div>
      )}

      {/* 4. Таблица отчёта (1-строчный реестр или Вид Excel 1-в-1) */}
      <div className="border-2 border-slate-300 rounded-xl overflow-hidden bg-white">
        {loading ? (
          <div className="py-10 text-center text-slate-400 font-semibold">
            Формирование отчёта...
          </div>
        ) : visibleItems.length === 0 ? (
          <div className="py-10 text-center text-slate-400 font-semibold">
            За выбранный период рейсов по маршруту не найдено.
          </div>
        ) : viewMode === 'compact' ? (
          /* РЕЖИМ 1: Плотный 1-строчный реестр */
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-slate-100 text-slate-600 text-left font-black border-b-2 border-slate-300">
                  <th className="px-2 py-2 w-[38px] text-center border-r border-slate-200">#</th>
                  <th className="px-2.5 py-2 w-[92px] border-r border-slate-200">Дата</th>
                  <th className="px-3 py-2 w-[195px] border-r border-slate-200">Направление</th>
                  <th className="px-3 py-2 border-r border-slate-200">
                    Адреса посадки / высадки (1-й в базе)
                  </th>
                  <th className="px-3 py-2 w-[190px] border-r border-slate-200">Примечание</th>
                  <th className="px-2.5 py-2 w-[98px] border-r border-slate-200">Статус</th>
                  <th className="px-3 py-2 w-[108px] text-center">ИТОГО</th>
                </tr>
              </thead>
              <tbody>
                {visibleItems.map((item, idx) => {
                  const dirTitle = formatLogDirectionTitle(item, routeMap);
                  const included = Math.max(0, item.included_stops_snapshot);
                  const perStopKopeks = parseMoneyToKopeks(item.per_stop_snapshot);
                  const perStopRub = Math.round(perStopKopeks / 100);

                  return (
                    <tr
                      key={item.id}
                      className={`border-b border-slate-200 hover:bg-slate-50 transition border-l-4 ${
                        item.is_internal ? 'border-l-amber-500' : 'border-l-sky-600'
                      }`}
                    >
                      <td className="px-2 py-2 text-center font-mono font-bold text-slate-400 border-r border-slate-200">
                        {idx + 1}
                      </td>
                      <td className="px-2.5 py-2 font-mono font-bold text-slate-800 whitespace-nowrap border-r border-slate-200">
                        {formatIsoDateShortRu(item.work_date)}
                      </td>
                      <td className="px-3 py-2 font-black text-slate-900 whitespace-nowrap border-r border-slate-200">
                        <span>{dirTitle}</span>
                        {item.is_extra && (
                          <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-950 text-[11px] font-black">
                            ⚡ Доп
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 border-r border-slate-200">
                        {item.stops.length > 0 ? (
                          <div className="flex flex-wrap items-center gap-1">
                            {item.stops.map((st, sIdx) => {
                              const isIncluded = sIdx < included;
                              return (
                                <span
                                  key={`${item.id}-s-${sIdx}`}
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-[11px] font-semibold text-slate-800"
                                >
                                  {isIncluded ? (
                                    <span className="text-slate-400 font-bold">База:</span>
                                  ) : (
                                    <span className="text-sky-700 font-black">+{perStopRub}</span>
                                  )}
                                  <span>{st}</span>
                                </span>
                              );
                            })}
                          </div>
                        ) : (
                          <span className="text-slate-400">Без доп. адресов</span>
                        )}
                      </td>
                      <td
                        className="px-3 py-2 text-slate-600 border-r border-slate-200 max-w-[200px] truncate"
                        title={item.notes || ''}
                      >
                        {item.notes || '—'}
                      </td>
                      <td className="px-2.5 py-2 whitespace-nowrap border-r border-slate-200 font-bold">
                        {item.is_internal ? (
                          <span className="text-amber-700">Свой</span>
                        ) : item.invoice_status === 'billed' || item.invoice_status === 'paid' ? (
                          <span className="text-emerald-700">✓ В счёте</span>
                        ) : (
                          <span className="text-sky-700">● К счёту</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-center align-middle font-mono font-black text-slate-900 text-sm whitespace-nowrap">
                        <Money amount={getLogEffectiveAmount(item)} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot className="bg-slate-100 border-t-2 border-slate-300 font-black">
                <tr>
                  <td colSpan={5} className="px-3 py-2.5 border-r border-slate-200">
                    ИТОГО за период ({totals.count} рейсов): база{' '}
                    <Money amount={totals.baseAmount} />
                    {totals.extraStopsCount > 0 && (
                      <>
                        {' '}
                        + доп. адреса ({totals.extraStopsCount}){' '}
                        <Money amount={totals.extraAmount} />
                      </>
                    )}
                  </td>
                  <td className="px-2.5 py-2.5 text-right uppercase text-slate-500 border-r border-slate-200">
                    Итого:
                  </td>
                  <td className="px-3 py-2.5 text-center align-middle font-mono text-sm text-emerald-700 whitespace-nowrap">
                    <Money amount={totals.grandTotal} />
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        ) : (
          /* РЕЖИМ 2: Вид Excel (1-в-1 бланк заказчика, суммы строго по центру ячейки) */
          <div className="overflow-x-auto">
            {activeRoute && (
              <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs">
                <span>
                  <span className="text-slate-500">Маршрут:</span>{' '}
                  <strong className="text-slate-900">
                    {activeRoute.origin_name} — {activeRoute.destination_name}
                  </strong>
                </span>
                <span>
                  <span className="text-slate-500">База:</span>{' '}
                  <strong className="font-mono text-slate-900">
                    <Money amount={activeRoute.base_price} />
                  </strong>
                </span>
                {parseMoneyToKopeks(activeRoute.per_stop_price) > 0 && (
                  <span>
                    <span className="text-slate-500">
                      Доп. адрес ({activeRoute.included_stops_count}-й в базе):
                    </span>{' '}
                    <strong className="font-mono text-slate-900">
                      <Money amount={activeRoute.per_stop_price} />
                    </strong>
                  </span>
                )}
              </div>
            )}

            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-slate-100 text-slate-700 font-black border-b-2 border-slate-300">
                  <th className="px-2 py-2 w-[44px] text-center border-r border-slate-200">
                    № п/п
                  </th>
                  <th className="px-2.5 py-2 w-[108px] text-center border-r border-slate-200">
                    Дата поездки
                  </th>
                  <th className="px-3 py-2 text-left border-r border-slate-200">Адреса посадки</th>
                  <th className="px-3 py-2 text-left border-r border-slate-200">Адреса высадки</th>
                  <th className="px-2.5 py-2 w-[104px] text-center border-r border-slate-200">
                    Стоимость, ₽
                  </th>
                  <th className="px-2.5 py-2 w-[104px] text-center border-r border-slate-200">
                    Сумма, ₽
                  </th>
                  <th className="px-2.5 py-2 w-[112px] text-center border-r border-slate-200">
                    ИТОГО, ₽
                  </th>
                  <th className="px-3 py-2 w-[200px] text-left">Примечание</th>
                </tr>
              </thead>
              <tbody>
                {visibleItems.map((item, idx) => {
                  const rt = routeMap.get(item.route_id);
                  const origin = item.route_origin_name || rt?.origin_name || 'Пункт А';
                  const dest = item.route_destination_name || rt?.destination_name || 'Пункт Б';
                  const stops = item.stops;
                  const rowCount = Math.max(1, stops.length);
                  const isToDest = item.direction_type === 'to_destination';
                  const isSingle = item.direction_type === 'single' || stops.length === 0;
                  const included = Math.max(0, item.included_stops_snapshot);
                  const perStopKopeks = parseMoneyToKopeks(item.per_stop_snapshot);
                  const extraKopeks = calcLogExtraKopeks(item);
                  const extraAmountStr = formatKopeksToMoney(extraKopeks);
                  const effectiveTotal = getLogEffectiveAmount(item);
                  const zebraBg = idx % 2 === 1 ? 'bg-slate-50/50' : 'bg-white';

                  return (
                    <Fragment key={item.id}>
                      {Array.from({ length: rowCount }).map((_, sIdx) => {
                        const isFirst = sIdx === 0;
                        const isLast = sIdx === rowCount - 1;
                        const stopAddr = stops[sIdx] ?? '';
                        const pickup = isSingle
                          ? origin
                          : isToDest
                            ? stopAddr
                            : isFirst
                              ? dest
                              : '';
                        const dropoff = isSingle
                          ? dest
                          : isToDest
                            ? isFirst
                              ? dest
                              : ''
                            : stopAddr;
                        const stopCostKopeks = isSingle ? 0 : sIdx < included ? 0 : perStopKopeks;
                        const stopCostRub = Math.round(stopCostKopeks / 100);
                        const rowBorder = isLast
                          ? 'border-b-2 border-slate-300'
                          : 'border-b border-slate-200/70';

                        return (
                          <tr key={`${item.id}-r-${sIdx}`} className={`${zebraBg} ${rowBorder}`}>
                            {isFirst && (
                              <td
                                rowSpan={rowCount}
                                className="px-2 py-1.5 text-center align-middle font-mono font-bold text-slate-500 border-r border-slate-200"
                              >
                                {idx + 1}
                              </td>
                            )}
                            {isFirst && (
                              <td
                                rowSpan={rowCount}
                                className="px-2.5 py-1.5 text-center align-middle font-mono font-bold text-slate-800 whitespace-nowrap border-r border-slate-200"
                              >
                                <div>{formatIsoDateShortRu(item.work_date)}</div>
                                <div className="mt-0.5 text-[10px] font-sans font-bold">
                                  {item.is_internal ? (
                                    <span className="text-amber-700">Свой</span>
                                  ) : item.invoice_status === 'billed' ||
                                    item.invoice_status === 'paid' ? (
                                    <span className="text-emerald-700">✓ В счёте</span>
                                  ) : (
                                    <span className="text-sky-700">● К счёту</span>
                                  )}
                                </div>
                              </td>
                            )}
                            <td className="px-3 py-1.5 text-slate-900 border-r border-slate-200">
                              {pickup}
                            </td>
                            <td className="px-3 py-1.5 text-slate-900 border-r border-slate-200">
                              {dropoff}
                            </td>
                            <td
                              className={`px-2.5 py-1.5 text-center align-middle font-mono border-r border-slate-200 ${
                                stopCostRub === 0 ? 'text-slate-400' : 'font-bold text-slate-900'
                              }`}
                            >
                              {stopCostRub}
                            </td>
                            {isFirst && (
                              <td
                                rowSpan={rowCount}
                                className="px-2.5 py-1.5 text-center align-middle font-mono font-bold text-slate-800 border-r border-slate-200"
                              >
                                <Money amount={extraAmountStr} />
                              </td>
                            )}
                            {isFirst && (
                              <td
                                rowSpan={rowCount}
                                className="px-2.5 py-1.5 text-center align-middle font-mono font-black text-sm text-slate-900 border-r border-slate-200"
                              >
                                <Money amount={effectiveTotal} />
                              </td>
                            )}
                            {isFirst && (
                              <td
                                rowSpan={rowCount}
                                className="px-3 py-1.5 align-middle text-slate-600"
                              >
                                {item.is_extra && (
                                  <span className="inline-block px-1.5 py-0.5 rounded bg-amber-100 text-amber-950 font-black mr-1">
                                    ⚡ Доп. рейс
                                  </span>
                                )}
                                {item.notes || ''}
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </Fragment>
                  );
                })}
              </tbody>
              <tfoot className="bg-slate-100 border-t-2 border-slate-300 font-black">
                <tr>
                  <td colSpan={4} className="px-3 py-2.5 border-r border-slate-200">
                    ИТОГО за период ({totals.count} рейсов):
                  </td>
                  <td className="px-2.5 py-2.5 text-center align-middle font-mono border-r border-slate-200">
                    <Money amount={totals.extraAmount} />
                  </td>
                  <td className="px-2.5 py-2.5 text-center align-middle font-mono border-r border-slate-200">
                    <Money amount={totals.extraAmount} />
                  </td>
                  <td className="px-2.5 py-2.5 text-center align-middle font-mono text-sm text-emerald-700 border-r border-slate-200">
                    <Money amount={totals.grandTotal} />
                  </td>
                  <td className="px-3 py-2.5 text-slate-500 font-semibold">
                    База <Money amount={totals.baseAmount} />
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
