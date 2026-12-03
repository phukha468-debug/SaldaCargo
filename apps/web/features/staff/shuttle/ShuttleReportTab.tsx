'use client';

import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Money } from '@saldacargo/ui';
import {
  formatIsoDateShortRu,
  type CounterpartyOption,
  type ShuttleReportResponse,
  type ShuttleRouteDto,
} from './types';

interface ShuttleReportTabProps {
  driverId: string;
  driverName: string;
  initialFrom: string;
  initialTo: string;
  routes: ShuttleRouteDto[];
  counterparties: CounterpartyOption[];
  onBilled: () => void;
}

export const ShuttleReportTab: React.FC<ShuttleReportTabProps> = ({
  driverId,
  driverName,
  initialFrom,
  initialTo,
  routes,
  counterparties,
  onBilled,
}) => {
  const [dateFrom, setDateFrom] = useState(initialFrom);
  const [dateTo, setDateTo] = useState(initialTo);
  const [routeFilter, setRouteFilter] = useState('');
  const [billingFilter, setBillingFilter] = useState<'all' | 'external_only' | 'unbilled_only'>(
    'external_only',
  );
  const [copyFeedback, setCopyFeedback] = useState('');
  const [billCounterpartyId, setBillCounterpartyId] = useState(() => {
    const firstExternal = routes.find((r) => !r.is_internal && r.counterparty_id);
    return firstExternal?.counterparty_id ?? counterparties[0]?.id ?? '';
  });
  const [billingBusy, setBillingBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [actionError, setActionError] = useState('');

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

    const dow = (now.getDay() + 6) % 7; // Пн = 0
    const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - dow);
    if (preset === 'prev_week') {
      monday.setDate(monday.getDate() - 7);
    }
    const sunday = new Date(monday);
    sunday.setDate(monday.getDate() + 6);
    setDateFrom(toIso(monday));
    setDateTo(toIso(sunday));
  };

  const handleCopyText = async () => {
    if (!report?.formatted_report_text) return;
    await navigator.clipboard.writeText(report.formatted_report_text);
    setCopyFeedback('✓ Расшифровка скопирована');
    setTimeout(() => setCopyFeedback(''), 3000);
  };

  const handlePrint = () => {
    window.print();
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
        total_amount?: string;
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

  return (
    <div className="space-y-3 text-xs">
      {/* Панель фильтров периода (1 компактная полоса) */}
      <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-bold text-slate-700">Период:</span>
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="px-2 py-1 rounded-lg bg-white border border-slate-300 font-mono font-bold"
          />
          <span>—</span>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="px-2 py-1 rounded-lg bg-white border border-slate-300 font-mono font-bold"
          />
          <button
            type="button"
            onClick={() => applyPreset('this_week')}
            className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 font-semibold cursor-pointer"
          >
            Эта неделя
          </button>
          <button
            type="button"
            onClick={() => applyPreset('prev_week')}
            className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 font-semibold cursor-pointer"
          >
            Прошлая неделя
          </button>
          <button
            type="button"
            onClick={() => applyPreset('month')}
            className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 font-semibold cursor-pointer"
          >
            Месяц
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <select
            value={routeFilter}
            onChange={(e) => setRouteFilter(e.target.value)}
            className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 font-semibold"
          >
            <option value="">Все маршруты</option>
            {routes.map((r) => (
              <option key={r.id} value={r.id}>
                {r.origin_name} ↔ {r.destination_name}
              </option>
            ))}
          </select>

          <select
            value={billingFilter}
            onChange={(e) =>
              setBillingFilter(e.target.value as 'all' | 'external_only' | 'unbilled_only')
            }
            className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 font-semibold"
          >
            <option value="external_only">Для счёта заказчику</option>
            <option value="unbilled_only">Только невыставленные</option>
            <option value="all">Все рейсы водителя (вкл. внутренние)</option>
          </select>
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

      {/* Панель выставления счёта в Дебиторку (1 строка) */}
      {report && report.unbilled_runs_count > 0 && (
        <div className="bg-sky-50 border border-sky-200 rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2">
          <div className="font-bold text-sky-950">
            К выставлению счёта: {report.unbilled_runs_count} рейс(ов) на сумму{' '}
            <Money amount={report.unbilled_client_amount} />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={billCounterpartyId}
              onChange={(e) => setBillCounterpartyId(e.target.value)}
              className="px-2.5 py-1 rounded-lg bg-white border border-sky-300 font-semibold"
            >
              <option value="">— Выберите заказчика —</option>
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

      {/* Готовая текстовая расшифровка для счёта / акта */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
          <span className="font-bold text-slate-800">
            📝 Готовая расшифровка маршрутов и адресов ({driverName}):
          </span>
          <div className="flex items-center gap-2">
            {copyFeedback && <span className="text-emerald-600 font-bold">{copyFeedback}</span>}
            <button
              type="button"
              onClick={handleCopyText}
              disabled={!report || report.items.length === 0}
              className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold cursor-pointer disabled:opacity-40"
            >
              📋 Скопировать текст для счёта
            </button>
            <button
              type="button"
              onClick={handlePrint}
              disabled={!report || report.items.length === 0}
              className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold cursor-pointer disabled:opacity-40"
            >
              🖨️ Печать
            </button>
          </div>
        </div>

        {loading ? (
          <div className="py-4 text-center text-slate-400">Формирование отчёта...</div>
        ) : !report || report.items.length === 0 ? (
          <div className="py-4 text-center text-slate-400">
            За выбранный период перевозок по заданному фильтру не найдено.
          </div>
        ) : (
          <pre className="whitespace-pre-wrap font-sans text-xs text-slate-800 bg-slate-50 border border-slate-200 rounded-lg p-3 leading-relaxed">
            {report.formatted_report_text}
          </pre>
        )}
      </div>

      {/* Компактная таблица реестра */}
      {report && report.items.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-100 border-b border-slate-200 text-slate-500">
                <th className="py-2 px-3 font-bold whitespace-nowrap">Дата</th>
                <th className="py-2 px-3 font-bold">Маршрут и адреса точек</th>
                <th className="py-2 px-3 font-bold text-center whitespace-nowrap">Точек</th>
                <th className="py-2 px-3 font-bold text-right whitespace-nowrap">К счёту</th>
                <th className="py-2 px-3 font-bold text-right whitespace-nowrap">Водителю</th>
                <th className="py-2 px-3 font-bold text-right whitespace-nowrap">Статус</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {report.items.map((item) => (
                <tr key={item.id} className="hover:bg-slate-50/70">
                  <td className="py-2 px-3 font-mono whitespace-nowrap align-top">
                    {formatIsoDateShortRu(item.work_date)}
                  </td>
                  <td className="py-2 px-3 font-semibold text-slate-800">
                    {item.formatted_line}
                    {item.notes ? (
                      <span className="text-slate-400 font-normal"> · {item.notes}</span>
                    ) : null}
                  </td>
                  <td className="py-2 px-3 text-center font-mono align-top">
                    {item.stops_count > 0 ? item.stops_count : '—'}
                  </td>
                  <td className="py-2 px-3 text-right font-mono font-bold whitespace-nowrap align-top">
                    {item.is_internal ? (
                      <span className="text-slate-400">Внутр.</span>
                    ) : (
                      <Money amount={item.client_amount} />
                    )}
                  </td>
                  <td className="py-2 px-3 text-right font-mono font-bold text-emerald-700 whitespace-nowrap align-top">
                    <Money amount={item.driver_amount} />
                  </td>
                  <td className="py-2 px-3 text-right whitespace-nowrap align-top">
                    {item.is_internal ? (
                      <span className="text-slate-500">Собств. расход</span>
                    ) : item.invoice_status === 'billed' || item.invoice_status === 'paid' ? (
                      <span className="text-emerald-700 font-bold">✓ Выставлен</span>
                    ) : (
                      <span className="text-amber-700 font-semibold">К счёту</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="bg-slate-50 border-t-2 border-slate-200 font-black">
              <tr>
                <td colSpan={2} className="py-2.5 px-3">
                  ИТОГО ({report.total_runs} рейсов):
                </td>
                <td className="py-2.5 px-3 text-center font-mono">{report.total_stops}</td>
                <td className="py-2.5 px-3 text-right font-mono">
                  <Money amount={report.total_client_amount} />
                </td>
                <td className="py-2.5 px-3 text-right font-mono text-emerald-700">
                  <Money amount={report.total_driver_amount} />
                </td>
                <td className="py-2.5 px-3" />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
};
