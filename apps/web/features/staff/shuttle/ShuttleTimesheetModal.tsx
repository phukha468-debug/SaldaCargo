'use client';

import React, { useMemo, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { sumMoneyStrings, type ShuttleDirection } from '@saldacargo/shared';
import { Money, cn } from '@saldacargo/ui';
import { MONTH_NAMES } from '@/features/staff/constants';
import type { PayrollUser } from '@/features/staff/types';
import { ShuttleRoutesPanel } from './ShuttleRoutesPanel';
import { ShuttleRunFormModal } from './ShuttleRunFormModal';
import { ShuttleReportTab } from './ShuttleReportTab';
import {
  formatIsoDateShortRu,
  type ShuttleBootstrapResponse,
  type ShuttleLogDto,
  type ShuttleRouteDto,
} from './types';

interface ShuttleTimesheetModalProps {
  user: PayrollUser;
  initialYear: number;
  initialMonth: number; // 1..12
  onClose: () => void;
  onSaved?: () => void;
  onOpenPayslip?: () => void;
}

const WEEKDAY_NAMES = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const emptySubscribe = () => () => {};

export const ShuttleTimesheetModal: React.FC<ShuttleTimesheetModalProps> = ({
  user,
  initialYear,
  initialMonth,
  onClose,
  onSaved,
  onOpenPayslip,
}) => {
  const mounted = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false,
  );

  const [year, setYear] = useState(initialYear);
  const [month, setMonth] = useState(initialMonth);
  const [activeTab, setActiveTab] = useState<'timesheet' | 'report' | 'routes'>('timesheet');

  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const [selectedDate, setSelectedDate] = useState(() => {
    const prefix = `${initialYear}-${String(initialMonth).padStart(2, '0')}`;
    return todayIso.startsWith(prefix) ? todayIso : `${prefix}-01`;
  });

  const [actionError, setActionError] = useState('');
  const [expandedLogIds, setExpandedLogIds] = useState<Set<string>>(new Set());

  const [runModalState, setRunModalState] = useState<{
    open: boolean;
    routeId?: string;
    direction?: ShuttleDirection;
    isExtra?: boolean;
    suggestedStops?: string[];
    editingLog?: ShuttleLogDto | null;
  }>({ open: false });

  // Построение ячеек календаря (включая видимые дни соседних месяцев на границах недели, например 30.11 в сетке декабря)
  const calendarCells = useMemo(() => {
    const daysInMonth = new Date(year, month, 0).getDate();
    const firstDow = (new Date(year, month - 1, 1).getDay() + 6) % 7;
    const cells: Array<{
      dateStr: string;
      dayNumber: number;
      isCurrentMonth: boolean;
      dayOfWeek: number;
    }> = [];

    const prevDays = new Date(year, month - 1, 0).getDate();
    for (let i = firstDow - 1; i >= 0; i--) {
      const d = prevDays - i;
      const pm = month === 1 ? 12 : month - 1;
      const py = month === 1 ? year - 1 : year;
      cells.push({
        dateStr: `${py}-${String(pm).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
        dayNumber: d,
        isCurrentMonth: false,
        dayOfWeek: (firstDow - 1 - i) % 7,
      });
    }

    for (let d = 1; d <= daysInMonth; d++) {
      cells.push({
        dateStr: `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
        dayNumber: d,
        isCurrentMonth: true,
        dayOfWeek: (new Date(year, month - 1, d).getDay() + 6) % 7,
      });
    }

    const rem = (7 - (cells.length % 7)) % 7;
    for (let d = 1; d <= rem; d++) {
      const nm = month === 12 ? 1 : month + 1;
      const ny = month === 12 ? year + 1 : year;
      cells.push({
        dateStr: `${ny}-${String(nm).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
        dayNumber: d,
        isCurrentMonth: false,
        dayOfWeek: cells.length % 7,
      });
    }

    return cells;
  }, [year, month]);

  const gridDateFrom = calendarCells[0]?.dateStr ?? `${year}-${String(month).padStart(2, '0')}-01`;
  const gridDateTo =
    calendarCells[calendarCells.length - 1]?.dateStr ??
    `${year}-${String(month).padStart(2, '0')}-28`;

  const {
    data: bootstrapData,
    isLoading: loading,
    error: queryError,
    refetch: fetchBootstrap,
  } = useQuery<ShuttleBootstrapResponse>({
    queryKey: ['shuttle-bootstrap', user.id, gridDateFrom, gridDateTo],
    queryFn: async () => {
      const params = new URLSearchParams({
        driver_id: user.id,
        date_from: gridDateFrom,
        date_to: gridDateTo,
      });
      const res = await fetch(`/api/staff/shuttle/bootstrap?${params.toString()}`);
      const data = (await res.json()) as ShuttleBootstrapResponse & { error?: string };
      if (!res.ok) throw new Error(data.error || 'Ошибка загрузки табеля развозки');
      return data;
    },
  });

  const routes = useMemo(() => bootstrapData?.routes ?? [], [bootstrapData]);
  const counterparties = useMemo(() => bootstrapData?.counterparties ?? [], [bootstrapData]);
  const logs = useMemo(() => bootstrapData?.logs ?? [], [bootstrapData]);
  const error = actionError || (queryError instanceof Error ? queryError.message : '');

  const shiftMonth = (delta: number) => {
    const next = new Date(year, month - 1 + delta, 1);
    const ny = next.getFullYear();
    const nm = next.getMonth() + 1;
    setYear(ny);
    setMonth(nm);
    setSelectedDate(`${ny}-${String(nm).padStart(2, '0')}-01`);
  };

  const monthPrefix = `${year}-${String(month).padStart(2, '0')}`;
  const monthLogs = useMemo(
    () => logs.filter((l) => l.work_date.startsWith(monthPrefix)),
    [logs, monthPrefix],
  );
  const monthDriverTotal = useMemo(
    () => sumMoneyStrings(monthLogs.map((l) => l.driver_amount)),
    [monthLogs],
  );
  const monthClientTotal = useMemo(
    () => sumMoneyStrings(monthLogs.filter((l) => !l.is_internal).map((l) => l.client_amount)),
    [monthLogs],
  );

  const selectedDayLogs = useMemo(
    () => logs.filter((l) => l.work_date === selectedDate),
    [logs, selectedDate],
  );

  const openAddRun = (route: ShuttleRouteDto, direction: ShuttleDirection, isExtra = false) => {
    let suggested: string[] = [];
    if (route.has_stops && direction === 'from_destination') {
      // Авторазворот утренних адресов для обратного рейса в тот же день
      const sameDayRouteRuns = selectedDayLogs.filter((l) => l.route_id === route.id);
      const lastRun = sameDayRouteRuns[sameDayRouteRuns.length - 1];
      if (lastRun) {
        suggested = [...lastRun.stops].reverse();
      }
    }
    setRunModalState({
      open: true,
      routeId: route.id,
      direction,
      isExtra,
      suggestedStops: suggested,
      editingLog: null,
    });
  };

  const handleQuickFixedRun = async (route: ShuttleRouteDto) => {
    setActionError('');
    try {
      const res = await fetch('/api/staff/shuttle/logs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          driver_id: user.id,
          route_id: route.id,
          work_date: selectedDate,
          direction_type: 'single',
          is_extra: false,
          stops: [],
          idempotency_key: crypto.randomUUID(),
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Ошибка добавления рейса');
      await fetchBootstrap();
      onSaved?.();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Ошибка сохранения рейса');
    }
  };

  const handleCancelLog = async (log: ShuttleLogDto) => {
    setActionError('');
    try {
      const res = await fetch(`/api/staff/shuttle/logs/${log.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cancelled_reason: 'Отменено администратором в табеле развозки',
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Ошибка отмены рейса');
      await fetchBootstrap();
      onSaved?.();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Ошибка отмены рейса');
    }
  };

  const toggleExpandLog = (id: string) => {
    setExpandedLogIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  if (!mounted) return null;

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-150">
      <div className="bg-white rounded-2xl shadow-2xl max-w-4xl w-full max-h-[94vh] flex flex-col overflow-hidden border border-slate-200">
        {/* Шапка модального окна (1 компактная строка) */}
        <div className="bg-slate-900 text-white px-4 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-teal-500/20 text-teal-300 flex items-center justify-center text-lg shrink-0">
              🚌
            </span>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-black truncate">{user.name}</h3>
              <p className="text-xs text-slate-400 truncate">
                Табель маршрутов развозки · 100% начисление водителю
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 ml-auto">
            <button
              type="button"
              onClick={() => setActiveTab('timesheet')}
              className={cn(
                'px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer',
                activeTab === 'timesheet'
                  ? 'bg-teal-500 text-white'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700',
              )}
            >
              📅 Табель смен
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('report')}
              className={cn(
                'px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer',
                activeTab === 'report'
                  ? 'bg-teal-500 text-white'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700',
              )}
            >
              📄 Отчёт и счёт
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('routes')}
              className={cn(
                'px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer',
                activeTab === 'routes'
                  ? 'bg-teal-500 text-white'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700',
              )}
            >
              📍 Маршруты и точки ({routes.length})
            </button>
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
            >
              ✕
            </button>
          </div>
        </div>

        {/* Сводка месяца + навигация (1 компактная полоса) */}
        <div className="bg-slate-800 text-white px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => shiftMonth(-1)}
              className="px-2.5 py-1 rounded-lg bg-slate-700 hover:bg-slate-600 font-bold cursor-pointer"
            >
              ←
            </button>
            <span className="font-black text-sm min-w-[130px] text-center">
              {MONTH_NAMES[month - 1]} {year}
            </span>
            <button
              type="button"
              onClick={() => shiftMonth(1)}
              className="px-2.5 py-1 rounded-lg bg-slate-700 hover:bg-slate-600 font-bold cursor-pointer"
            >
              →
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span>
              Рейсов за мес.: <strong>{monthLogs.length}</strong>
            </span>
            <span>
              К счёту клиенту:{' '}
              <strong className="text-sky-300">
                <Money amount={monthClientTotal} />
              </strong>
            </span>
            <span>
              Водителю (100%):{' '}
              <strong className="text-emerald-300">
                <Money amount={monthDriverTotal} />
              </strong>
            </span>
          </div>
        </div>

        {/* Основной скроллируемый контент */}
        <div className="p-3.5 sm:p-4 overflow-y-auto space-y-3 flex-1">
          {error && (
            <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold">
              ⚠️ {error}
            </div>
          )}

          {activeTab === 'routes' && (
            <ShuttleRoutesPanel
              routes={routes}
              counterparties={counterparties}
              onRefresh={() => void fetchBootstrap()}
            />
          )}

          {activeTab === 'report' && (
            <ShuttleReportTab
              driverId={user.id}
              driverName={user.name}
              initialFrom={gridDateFrom}
              initialTo={gridDateTo}
              routes={routes}
              counterparties={counterparties}
              onBilled={() => {
                void fetchBootstrap();
                onSaved?.();
              }}
            />
          )}

          {activeTab === 'timesheet' && (
            <>
              {!loading && routes.length === 0 ? (
                <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div>
                    <p className="font-bold text-amber-950">
                      Маршруты развозки ещё не настроены для организации
                    </p>
                    <p className="text-amber-800 mt-0.5">
                      Добавьте маршруты и постоянные адресные точки во вкладке «Маршруты и точки».
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('routes')}
                    className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold cursor-pointer"
                  >
                    📍 Настроить маршруты →
                  </button>
                </div>
              ) : null}

              {/* Сетка календаря */}
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="grid grid-cols-7 bg-slate-100 border-b border-slate-200 text-center text-xs font-bold text-slate-500 py-1.5">
                  {WEEKDAY_NAMES.map((w, idx) => (
                    <div key={w} className={idx >= 5 ? 'text-rose-500' : ''}>
                      {w}
                    </div>
                  ))}
                </div>

                {loading ? (
                  <div className="p-8 text-center text-slate-400 text-xs font-semibold">
                    Загрузка табеля смен...
                  </div>
                ) : (
                  <div className="grid grid-cols-7 gap-px bg-slate-200 p-px">
                    {calendarCells.map((c) => {
                      const dayLogs = logs.filter((l) => l.work_date === c.dateStr);
                      const dayDriverSum = sumMoneyStrings(dayLogs.map((l) => l.driver_amount));
                      const dayStops = dayLogs.reduce((s, l) => s + l.stops_count, 0);
                      const hasExtra = dayLogs.some((l) => l.is_extra);
                      const isSel = c.dateStr === selectedDate;

                      return (
                        <div
                          key={c.dateStr}
                          onClick={() => setSelectedDate(c.dateStr)}
                          className={cn(
                            'min-h-[60px] p-1.5 cursor-pointer select-none transition-colors flex flex-col justify-between',
                            isSel
                              ? 'bg-teal-50 ring-2 ring-teal-600 ring-inset'
                              : c.isCurrentMonth
                                ? 'bg-white hover:bg-slate-50'
                                : 'bg-slate-50/80 text-slate-400',
                          )}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span
                              className={cn(
                                'text-xs font-black',
                                c.dateStr === todayIso
                                  ? 'text-teal-700 underline'
                                  : !c.isCurrentMonth
                                    ? 'text-slate-400'
                                    : c.dayOfWeek >= 5
                                      ? 'text-rose-500'
                                      : 'text-slate-800',
                              )}
                            >
                              {c.dayNumber}
                              {!c.isCurrentMonth ? `.${c.dateStr.slice(5, 7)}` : ''}
                            </span>

                            {dayLogs.length > 0 && (
                              <span className="text-xs font-mono font-bold px-1 rounded bg-slate-100 text-slate-700">
                                {dayLogs.length}р{dayStops > 0 ? `·${dayStops}т` : ''}
                                {hasExtra ? '⚡' : ''}
                              </span>
                            )}
                          </div>

                          {dayLogs.length > 0 ? (
                            <div className="text-xs font-mono font-bold text-emerald-700 truncate">
                              <Money amount={dayDriverSum} />
                            </div>
                          ) : (
                            <div className="text-xs text-slate-200">—</div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Панель выбранного дня: быстрые кнопки + строго 1-строчный список рейсов */}
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200">
                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-black text-slate-900 text-sm">
                      📅 {formatIsoDateShortRu(selectedDate)}
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-white border border-slate-200 font-bold text-slate-700">
                      {selectedDayLogs.length} рейс(ов)
                    </span>
                  </div>

                  {/* Кнопки быстрого добавления рейсов по активным маршрутам */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {routes.map((route) =>
                      route.has_stops ? (
                        <React.Fragment key={route.id}>
                          <button
                            type="button"
                            onClick={() => openAddRun(route, 'to_destination', false)}
                            className="px-2.5 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold cursor-pointer"
                          >
                            + {route.origin_name} → {route.destination_name}
                          </button>
                          <button
                            type="button"
                            onClick={() => openAddRun(route, 'from_destination', false)}
                            className="px-2.5 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold cursor-pointer"
                          >
                            + {route.destination_name} → {route.origin_name}
                          </button>
                        </React.Fragment>
                      ) : (
                        <button
                          key={route.id}
                          type="button"
                          onClick={() => handleQuickFixedRun(route)}
                          className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 text-xs font-bold cursor-pointer"
                        >
                          + {route.destination_name} (<Money amount={route.base_price} />)
                        </button>
                      ),
                    )}
                    {routes[0] && (
                      <button
                        type="button"
                        onClick={() => {
                          const firstRoute = routes[0];
                          if (!firstRoute) return;
                          openAddRun(
                            firstRoute,
                            firstRoute.has_stops ? 'to_destination' : 'single',
                            true,
                          );
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-950 border border-amber-300 text-xs font-bold cursor-pointer"
                      >
                        ⚡ + Доп. рейс
                      </button>
                    )}
                  </div>
                </div>

                {/* Список рейсов за выбранный день (Dense 1-Line Layout + спойлер для полного списка адресов) */}
                {selectedDayLogs.length === 0 ? (
                  <div className="py-3 text-xs text-slate-400">
                    За {formatIsoDateShortRu(selectedDate)} рейсов пока нет — используйте кнопки
                    выше.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200/80">
                    {selectedDayLogs.map((log, idx) => {
                      const isExpanded = expandedLogIds.has(log.id);
                      const locked =
                        log.is_payroll_settled ||
                        log.invoice_status === 'billed' ||
                        log.invoice_status === 'paid';

                      return (
                        <div key={log.id} className="py-2 space-y-1.5 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0 flex-1">
                              <span className="font-mono font-bold text-slate-400 shrink-0">
                                #{idx + 1}
                              </span>
                              {log.is_extra && (
                                <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 font-bold shrink-0">
                                  ⚡ Доп
                                </span>
                              )}
                              {log.is_internal && (
                                <span className="px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 font-semibold shrink-0">
                                  Внутр.
                                </span>
                              )}
                              <span className="font-bold text-slate-900 truncate">
                                {log.formatted_line}
                              </span>
                              {log.stops_count > 0 && (
                                <button
                                  type="button"
                                  onClick={() => toggleExpandLog(log.id)}
                                  className="px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-600 font-semibold shrink-0 cursor-pointer"
                                >
                                  📍 {log.stops_count} точ. {isExpanded ? '▲' : '▼'}
                                </button>
                              )}
                            </div>

                            <div className="flex items-center gap-2.5 shrink-0 ml-auto">
                              <span className="font-mono font-black text-emerald-700 text-sm">
                                <Money amount={log.driver_amount} />
                              </span>
                              {log.is_payroll_settled ? (
                                <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold">
                                  ✓ Выплачено
                                </span>
                              ) : log.invoice_status === 'billed' ? (
                                <span className="px-2 py-0.5 rounded bg-sky-100 text-sky-800 font-bold">
                                  В счёте
                                </span>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    disabled={locked}
                                    onClick={() =>
                                      setRunModalState({
                                        open: true,
                                        editingLog: log,
                                      })
                                    }
                                    className="px-2 py-0.5 rounded bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 font-semibold cursor-pointer"
                                  >
                                    ✏️ Изм.
                                  </button>
                                  <button
                                    type="button"
                                    disabled={locked}
                                    onClick={() => handleCancelLog(log)}
                                    title="Отменить рейс и начисление"
                                    className="px-1.5 py-0.5 text-slate-400 hover:text-rose-600 font-bold cursor-pointer"
                                  >
                                    ✕
                                  </button>
                                </>
                              )}
                            </div>
                          </div>

                          {isExpanded && (
                            <div className="px-3 py-2 rounded-lg bg-white border border-slate-200 text-slate-700 leading-relaxed">
                              <strong>Строка в отчёт:</strong> {formatIsoDateShortRu(log.work_date)}{' '}
                              {log.formatted_line}
                              {log.notes ? ` (${log.notes})` : ''}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {/* Подвал */}
        <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
          >
            Закрыть
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('report')}
              className="px-3.5 py-2 rounded-xl border border-teal-300 bg-white hover:bg-teal-50 text-teal-800 text-xs font-bold cursor-pointer"
            >
              📊 Отчёт клиенту за период
            </button>
            {onOpenPayslip && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenPayslip();
                }}
                className="px-3.5 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-black cursor-pointer"
              >
                📄 Расчётный лист водителя
              </button>
            )}
          </div>
        </div>
      </div>

      {runModalState.open && (
        <ShuttleRunFormModal
          driverId={user.id}
          routes={routes}
          initialDate={selectedDate}
          initialRouteId={runModalState.routeId}
          initialDirection={runModalState.direction}
          initialIsExtra={runModalState.isExtra}
          suggestedStops={runModalState.suggestedStops}
          editingLog={runModalState.editingLog}
          onClose={() => setRunModalState({ open: false })}
          onSaved={() => {
            void fetchBootstrap();
            onSaved?.();
          }}
          onStopsUpdated={() => void fetchBootstrap()}
        />
      )}
    </div>,
    document.body,
  );
};
