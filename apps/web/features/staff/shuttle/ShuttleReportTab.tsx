'use client';

import React, { Fragment, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { sumMoneyStrings } from '@saldacargo/shared';
import { Money } from '@saldacargo/ui';
import {
  formatIsoDateShortRu,
  formatLogDirectionTitle,
  type CounterpartyOption,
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

export const ShuttleReportTab: React.FC<ShuttleReportTabProps> = ({
  driverId,
  driverName,
  organizationName,
  initialFrom,
  initialTo,
  routes,
  counterparties,
  onBilled,
}) => {
  const [dateFrom, setDateFrom] = useState(initialFrom);
  const [dateTo, setDateTo] = useState(initialTo);
  const [routeFilter, setRouteFilter] = useState('');
  const [billingFilter, setBillingFilter] = useState<
    'external_only' | 'all' | 'internal_only' | 'unbilled_only'
  >('external_only');
  const [showActText, setShowActText] = useState(false);
  const [expandedRowIds, setExpandedRowIds] = useState<Set<string>>(new Set());
  const [copyFeedback, setCopyFeedback] = useState('');
  const [billCounterpartyId, setBillCounterpartyId] = useState(() => {
    const firstExternal = routes.find((r) => !r.is_internal && r.counterparty_id);
    return firstExternal?.counterparty_id ?? counterparties[0]?.id ?? '';
  });
  const [billingBusy, setBillingBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [actionError, setActionError] = useState('');

  const routeMap = useMemo(() => {
    const m = new Map<string, ShuttleRouteDto>();
    for (const r of routes) m.set(r.id, r);
    return m;
  }, [routes]);

  const {
    data: report = null,
    isLoading: loading,
    error: queryError,
    refetch: refetchReport,
  } = useQuery<ShuttleReportResponse>({
    queryKey: ['shuttle-report', driverId, dateFrom, dateTo, routeFilter, billingFilter],
    queryFn: async () => {
      const params = new URLSearchParams({
        date_from: dateFrom,
        date_to: dateTo,
        driver_id: driverId,
        billing_filter: billingFilter,
      });
      if (routeFilter) params.set('route_id', routeFilter);

      const res = await fetch(`/api/staff/shuttle/report?${params.toString()}`);
      const data = (await res.json()) as ShuttleReportResponse & { error?: string };
      if (!res.ok) throw new Error(data.error || 'Ошибка формирования отчёта');
      return data;
    },
  });

  const error = actionError || (queryError instanceof Error ? queryError.message : '');

  const applyPreset = (preset: 'this_week' | 'prev_week' | 'month') => {
    const now = new Date();
    const toIso = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

    if (preset === 'month') {
      const start = new Date(now.getFullYear(), now.getMonth(), 1);
      const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
      setDateFrom(toIso(start));
      setDateTo(toIso(end));
      return;
    }

    const dow = (now.getDay() + 6) % 7;
    const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - dow);
    if (preset === 'prev_week') {
      monday.setDate(monday.getDate() - 7);
    }
    const sunday = new Date(monday);
    sunday.setDate(monday.getDate() + 6);
    setDateFrom(toIso(monday));
    setDateTo(toIso(sunday));
  };

  const toggleRowExpand = (id: string) => {
    setExpandedRowIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const items = useMemo(() => report?.items ?? [], [report]);
  const rowsWithStops = useMemo(() => items.filter((i) => i.stops_count > 0), [items]);
  const allStopsExpanded =
    rowsWithStops.length > 0 && rowsWithStops.every((i) => expandedRowIds.has(i.id));

  const toggleExpandAll = () => {
    if (allStopsExpanded) {
      setExpandedRowIds(new Set());
    } else {
      setExpandedRowIds(new Set(rowsWithStops.map((i) => i.id)));
    }
  };

  const handleCopyText = async () => {
    if (!report?.formatted_report_text) return;
    await navigator.clipboard.writeText(report.formatted_report_text);
    setCopyFeedback('✓ Скопировано');
    setTimeout(() => setCopyFeedback(''), 3000);
  };

  const handleBillToReceivables = async () => {
    if (!report) return;
    const unbilledIds = report.items
      .filter((i) => !i.is_internal && i.invoice_status === 'unbilled')
      .map((i) => i.id);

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
      const todayIso = new Date().toISOString().slice(0, 10);
      const res = await fetch('/api/staff/shuttle/report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          log_ids: unbilledIds,
          counterparty_id: billCounterpartyId,
          invoice_date: todayIso,
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        counterparty_name?: string;
        billed_runs_count?: number;
      };
      if (!res.ok) throw new Error(data.error || 'Ошибка выставления счёта');

      setStatusMsg(
        `✓ Счёт передан в Дебиторку (${data.counterparty_name ?? 'Заказчик'} · ${data.billed_runs_count} рейсов)`,
      );
      await refetchReport();
      onBilled();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Ошибка выставления счёта');
    } finally {
      setBillingBusy(false);
    }
  };

  const internalTotalAmount = useMemo(
    () => sumMoneyStrings(items.filter((i) => i.is_internal).map((i) => i.driver_amount)),
    [items],
  );

  return (
    <div className="space-y-3 text-xs">
      {/* Компактная панель периода, фильтров и действий */}
      <div className="bg-slate-50 border-2 border-slate-300 rounded-xl p-2.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-black text-slate-800">Период:</span>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="px-2 py-1 rounded-md bg-white border border-slate-300 font-mono font-bold"
            />
            <span>—</span>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="px-2 py-1 rounded-md bg-white border border-slate-300 font-mono font-bold"
            />
            <button
              type="button"
              onClick={() => applyPreset('this_week')}
              className="px-2 py-1 rounded-md bg-white hover:bg-slate-100 border border-slate-300 font-bold cursor-pointer"
            >
              Эта неделя
            </button>
            <button
              type="button"
              onClick={() => applyPreset('prev_week')}
              className="px-2 py-1 rounded-md bg-white hover:bg-slate-100 border border-slate-300 font-bold cursor-pointer"
            >
              Прошлая
            </button>
            <button
              type="button"
              onClick={() => applyPreset('month')}
              className="px-2 py-1 rounded-md bg-white hover:bg-slate-100 border border-slate-300 font-bold cursor-pointer"
            >
              Месяц
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {copyFeedback && <span className="text-emerald-700 font-black">{copyFeedback}</span>}
            <button
              type="button"
              onClick={() => setShowActText((v) => !v)}
              className="px-2.5 py-1 rounded-md bg-white hover:bg-slate-100 border border-slate-300 font-bold cursor-pointer"
            >
              📝 {showActText ? 'Скрыть текст акта' : 'Текст для счёта'}
            </button>
            <button
              type="button"
              disabled={!report || items.length === 0}
              onClick={handleCopyText}
              className="px-2.5 py-1 rounded-md bg-white hover:bg-slate-100 border border-slate-300 font-bold cursor-pointer disabled:opacity-40"
            >
              📋 Копировать
            </button>
            <button
              type="button"
              disabled={!report || items.length === 0}
              onClick={() => window.print()}
              className="px-2.5 py-1 rounded-md bg-white hover:bg-slate-100 border border-slate-300 font-bold cursor-pointer disabled:opacity-40"
            >
              🖨️ Печать
            </button>
          </div>
        </div>

        {/* Вторая компактная строка: фильтр плательщика + маршрут + раскрытие всех адресов */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-200">
          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                { id: 'external_only', label: '🏢 Для счёта Заказчику' },
                { id: 'unbilled_only', label: '🧾 Только невыставленные' },
                { id: 'all', label: '🌐 Все рейсы водителя' },
                { id: 'internal_only', label: `🏠 Только ${organizationName}` },
              ] as const
            ).map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => setBillingFilter(pill.id)}
                className={`px-2.5 py-1 rounded-md font-bold cursor-pointer transition ${
                  billingFilter === pill.id
                    ? 'bg-slate-900 text-white'
                    : 'bg-white border border-slate-300 text-slate-600 hover:text-slate-900'
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            <select
              value={routeFilter}
              onChange={(e) => setRouteFilter(e.target.value)}
              className="px-2 py-1 rounded-md bg-white border border-slate-300 font-bold"
            >
              <option value="">Все маршруты</option>
              {routes.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.origin_name} ↔ {r.destination_name}
                </option>
              ))}
            </select>

            {rowsWithStops.length > 0 && (
              <button
                type="button"
                onClick={toggleExpandAll}
                className="px-2.5 py-1 rounded-md bg-sky-50 hover:bg-sky-100 text-sky-900 border border-sky-300 font-bold cursor-pointer"
              >
                {allStopsExpanded ? '▲ Свернуть адреса' : '▼ Развернуть все адреса'}
              </button>
            )}
          </div>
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

      {/* Полоса выставления счёта в Дебиторку (если есть невыставленные клиентские рейсы) */}
      {report && report.unbilled_runs_count > 0 && (
        <div className="bg-sky-50 border-2 border-sky-300 rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2">
          <div className="font-black text-sky-950">
            🧾 Готово к выставлению счёта: {report.unbilled_runs_count} рейс(ов) на сумму{' '}
            <Money amount={report.unbilled_client_amount} />
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <select
              value={billCounterpartyId}
              onChange={(e) => setBillCounterpartyId(e.target.value)}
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
              className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white font-black cursor-pointer disabled:opacity-50"
            >
              {billingBusy ? 'Выставление...' : '💳 Выставить счёт в Дебиторку'}
            </button>
          </div>
        </div>
      )}

      {/* Сворачиваемый готовый текст для вставки в счёт/акт */}
      {showActText && report && (
        <div className="bg-slate-50 border-2 border-slate-300 rounded-xl p-3 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="font-black text-slate-800">
              📝 Текстовая расшифровка для счёта / акта ({driverName}):
            </span>
            <button
              type="button"
              onClick={() => setShowActText(false)}
              className="text-slate-500 font-bold cursor-pointer"
            >
              Свернуть ▲
            </button>
          </div>
          <pre className="whitespace-pre-wrap font-sans text-xs text-slate-900 bg-white border border-slate-200 rounded-lg p-2.5 leading-relaxed">
            {report.formatted_report_text || 'Нет данных за выбранный период.'}
          </pre>
        </div>
      )}

      {/* Таблица отчёта в едином стиле с Табелем смен */}
      <div className="border-2 border-slate-300 rounded-xl overflow-hidden bg-white">
        {loading ? (
          <div className="py-8 text-center text-slate-400 font-semibold">
            Формирование отчёта...
          </div>
        ) : !report || items.length === 0 ? (
          <div className="py-8 text-center text-slate-400 font-semibold">
            За выбранный период перевозок по заданному фильтру не найдено.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-slate-100 text-slate-600 text-left font-black border-b-2 border-slate-300">
                  <th className="px-2 py-2 w-[36px] text-center border-r border-slate-200">#</th>
                  <th className="px-2.5 py-2 w-[92px] border-r border-slate-200">Дата</th>
                  <th className="px-3 py-2 border-r border-slate-200">Маршрут и адресные точки</th>
                  <th className="px-3 py-2 w-[210px] border-r border-slate-200">
                    Контрагент (Кто платит)
                  </th>
                  <th className="px-2.5 py-2 w-[108px] border-r border-slate-200">Статус</th>
                  <th className="px-3 py-2 w-[112px] text-right">Сумма</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item, idx) => {
                  const hasStops = item.stops_count > 0;
                  const isExp = hasStops && expandedRowIds.has(item.id);
                  const dirTitle = formatLogDirectionTitle(item, routeMap);

                  return (
                    <Fragment key={item.id}>
                      <tr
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

                        <td className="px-3 py-2 border-r border-slate-200">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-black text-slate-900 text-xs sm:text-sm">
                              {dirTitle}
                            </span>
                            {item.is_extra && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-950 font-black">
                                ⚡ Доп. рейс
                              </span>
                            )}
                            {hasStops ? (
                              <button
                                type="button"
                                onClick={() => toggleRowExpand(item.id)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-sky-50 hover:bg-sky-100 text-sky-900 border border-sky-300 font-bold cursor-pointer"
                              >
                                <span>{isExp ? '▲' : '▼'}</span>
                                <span>Адреса ({item.stops_count})</span>
                              </button>
                            ) : (
                              <span className="text-slate-400">(без точек)</span>
                            )}
                            {item.notes && (
                              <span className="text-slate-500 italic">· {item.notes}</span>
                            )}
                          </div>
                        </td>

                        <td className="px-3 py-2 whitespace-nowrap border-r border-slate-200">
                          {item.is_internal ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-400 text-slate-950 font-black">
                              🏠 {organizationName}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-sky-600 text-white font-black">
                              🏢 {item.counterparty_name || 'Внешний заказчик'}
                            </span>
                          )}
                        </td>

                        <td className="px-2.5 py-2 whitespace-nowrap border-r border-slate-200 font-bold">
                          {item.is_internal ? (
                            <span className="text-slate-500">Свой расход</span>
                          ) : item.invoice_status === 'billed' || item.invoice_status === 'paid' ? (
                            <span className="text-emerald-700">✓ В счёте</span>
                          ) : (
                            <span className="text-sky-700">К счёту</span>
                          )}
                        </td>

                        <td className="px-3 py-2 text-right font-mono font-black text-slate-900 text-sm whitespace-nowrap">
                          <Money amount={item.driver_amount} />
                        </td>
                      </tr>

                      {isExp && (
                        <tr className="bg-slate-50 border-b border-slate-200">
                          <td className="px-2 py-2 text-center text-slate-400 border-r border-slate-200">
                            ↳
                          </td>
                          <td colSpan={5} className="px-3 py-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-bold text-slate-500 mr-1">Точки маршрута:</span>
                              {item.stops.map((st, sIdx) => (
                                <span
                                  key={`${item.id}-st-${sIdx}`}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-slate-300 font-semibold text-slate-800"
                                >
                                  <strong className="font-mono text-sky-700">
                                    Адрес {sIdx + 1}:
                                  </strong>
                                  <span>{st}</span>
                                </span>
                              ))}
                              <span className="ml-auto font-mono text-slate-500">
                                База <Money amount={item.base_price_snapshot} /> +{' '}
                                {item.stops_count} × <Money amount={item.per_stop_snapshot} />
                              </span>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
              <tfoot className="bg-slate-100 border-t-2 border-slate-300 font-black">
                <tr>
                  <td colSpan={3} className="px-3 py-2.5 border-r border-slate-200">
                    <div className="flex flex-wrap items-center gap-4">
                      <span>
                        ИТОГО ({report.total_runs} рейсов · {report.total_stops} точек):
                      </span>
                      {parseFloat(report.total_client_amount) > 0 && (
                        <span className="text-sky-700">
                          🏢 Заказчику в счёт: <Money amount={report.total_client_amount} />
                        </span>
                      )}
                      {parseFloat(internalTotalAmount) > 0 && (
                        <span className="text-amber-700">
                          🏠 Расход {organizationName}: <Money amount={internalTotalAmount} />
                        </span>
                      )}
                    </div>
                  </td>
                  <td
                    colSpan={2}
                    className="px-3 py-2.5 text-right uppercase text-slate-500 border-r border-slate-200"
                  >
                    Всего водителю:
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono text-sm text-emerald-700">
                    <Money amount={report.total_driver_amount} />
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
