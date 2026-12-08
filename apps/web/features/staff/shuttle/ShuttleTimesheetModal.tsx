'use client';

import React, { Fragment, useMemo, useState, useSyncExternalStore } from 'react';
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
  formatLogDirectionTitle,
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
  const [dayPayerFilter, setDayPayerFilter] = useState<'all' | 'client' | 'internal'>('all');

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
  const organizationName = bootstrapData?.organization_name || 'Своя компания';
  const error = actionError || (queryError instanceof Error ? queryError.message : '');

  const routeMap = useMemo(() => {
    const m = new Map<string, ShuttleRouteDto>();
    for (const r of routes) m.set(r.id, r);
    return m;
  }, [routes]);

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
  const monthInternalTotal = useMemo(
    () => sumMoneyStrings(monthLogs.filter((l) => l.is_internal).map((l) => l.driver_amount)),
    [monthLogs],
  );

  const selectedDayLogs = useMemo(
    () => logs.filter((l) => l.work_date === selectedDate),
    [logs, selectedDate],
  );

  const visibleDayLogs = useMemo(
    () =>
      selectedDayLogs.filter((l) => {
        if (dayPayerFilter === 'client') return !l.is_internal;
        if (dayPayerFilter === 'internal') return l.is_internal;
        return true;
      }),
    [selectedDayLogs, dayPayerFilter],
  );

  const dayClientCount = selectedDayLogs.filter((l) => !l.is_internal).length;
  const dayInternalCount = selectedDayLogs.filter((l) => l.is_internal).length;

  const dayVisibleClientSum = useMemo(
    () => sumMoneyStrings(visibleDayLogs.filter((l) => !l.is_internal).map((l) => l.client_amount)),
    [visibleDayLogs],
  );
  const dayVisibleInternalSum = useMemo(
    () => sumMoneyStrings(visibleDayLogs.filter((l) => l.is_internal).map((l) => l.driver_amount)),
    [visibleDayLogs],
  );
  const dayVisibleDriverSum = useMemo(
    () => sumMoneyStrings(visibleDayLogs.map((l) => l.driver_amount)),
    [visibleDayLogs],
  );

  const openAddRun = (route: ShuttleRouteDto, direction: ShuttleDirection, isExtra = false) => {
    let suggested: string[] = [];
    if (route.has_stops && direction === 'from_destination') {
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

  // КНОПКА РЕВЕРС ПРЯМО ИЗ СТРОКИ РЕЙСА ДНЯ: открывает обратный маршрут с развёрнутыми адресами!
  const openReverseFromLog = (log: ShuttleLogDto) => {
    const reversedDir: ShuttleDirection =
      log.direction_type === 'from_destination' ? 'to_destination' : 'from_destination';
    setRunModalState({
      open: true,
      routeId: log.route_id,
      direction: reversedDir,
      isExtra: false,
      suggestedStops: [...log.stops].reverse(),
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
          cancelled_reason: 'Удалено администратором в табеле развозки',
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Ошибка удаления рейса');
      await fetchBootstrap();
      onSaved?.();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Ошибка удаления рейса');
    }
  };

  const handleUnbillLog = async (log: ShuttleLogDto) => {
    const confirmed = window.confirm(
      'Отозвать выставленный счёт из Дебиторки и разблокировать все рейсы этого счёта для редактирования/удаления?',
    );
    if (!confirmed) return;
    setActionError('');
    try {
      const res = await fetch(`/api/staff/shuttle/logs/${log.id}/unbill`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reason: 'Отзыв счёта администратором в табеле развозки',
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Ошибка отзыва счёта');
      await fetchBootstrap();
      onSaved?.();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Ошибка отзыва счёта');
    }
  };

  const handleBulkCancel = async (scope: 'day' | 'month') => {
    const targetLogs = scope === 'day' ? selectedDayLogs : monthLogs;
    if (targetLogs.length === 0) return;

    const lastDayOfMonth = new Date(year, month, 0).getDate();
    const dateFrom =
      scope === 'day' ? selectedDate : `${year}-${String(month).padStart(2, '0')}-01`;
    const dateTo =
      scope === 'day'
        ? selectedDate
        : `${year}-${String(month).padStart(2, '0')}-${String(lastDayOfMonth).padStart(2, '0')}`;

    const hasBilled = targetLogs.some((l) => l.invoice_status === 'billed');
    const periodLabel =
      scope === 'day'
        ? `за ${formatIsoDateShortRu(selectedDate)}`
        : `за ${MONTH_NAMES[month - 1]} ${year}`;

    const confirmed = window.confirm(
      `Удалить все рейсы (${targetLogs.length} шт.) ${periodLabel}?${
        hasBilled
          ? '\n\nНеоплаченные счета по этим рейсам будут автоматически отозваны из Дебиторки.'
          : ''
      }\nРейсы с уже выплаченной ЗП или оплаченным счётом останутся нетронутыми.`,
    );
    if (!confirmed) return;

    setActionError('');
    try {
      const res = await fetch('/api/staff/shuttle/logs/bulk-cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          driver_id: user.id,
          date_from: dateFrom,
          date_to: dateTo,
          include_billed: true,
          cancelled_reason:
            scope === 'day'
              ? `Очистка дня ${formatIsoDateShortRu(selectedDate)} администратором`
              : `Очистка месяца ${MONTH_NAMES[month - 1]} ${year} администратором`,
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        cancelled_count?: number;
        skipped_count?: number;
      };
      if (!res.ok) throw new Error(data.error || 'Ошибка очистки рейсов');
      if ((data.skipped_count ?? 0) > 0) {
        setActionError(
          `Удалено рейсов: ${data.cancelled_count ?? 0}. Пропущено (оплачен счёт или выплачена ЗП): ${data.skipped_count}.`,
        );
      }
      await fetchBootstrap();
      onSaved?.();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Ошибка очистки рейсов');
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
    <div className="fixed inset-0 z-50 flex items-center justify-center p-1.5 sm:p-3 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-150">
      <div className="bg-white rounded-2xl shadow-2xl w-[96vw] max-w-[1600px] h-[94vh] flex flex-col overflow-hidden border-2 border-slate-300">
        {/* 1. Компактная шапка модального окна */}
        <div className="bg-slate-900 text-white px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-xl bg-teal-500/20 text-teal-300 flex items-center justify-center text-base shrink-0">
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

        {/* 2. Компактная полоса месяца */}
        <div className="bg-slate-800 text-white px-4 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => shiftMonth(-1)}
              className="px-2.5 py-0.5 rounded-lg bg-slate-700 hover:bg-slate-600 font-bold cursor-pointer"
            >
              ←
            </button>
            <span className="font-black text-sm min-w-[125px] text-center">
              {MONTH_NAMES[month - 1]} {year}
            </span>
            <button
              type="button"
              onClick={() => shiftMonth(1)}
              className="px-2.5 py-0.5 rounded-lg bg-slate-700 hover:bg-slate-600 font-bold cursor-pointer"
            >
              →
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span>
              Рейсов за мес.: <strong>{monthLogs.length}</strong>
            </span>
            <span>
              🏢 К счёту клиенту:{' '}
              <strong className="text-sky-300">
                <Money amount={monthClientTotal} />
              </strong>
            </span>
            {parseFloat(monthInternalTotal) > 0 && (
              <span>
                🏠 {organizationName}:{' '}
                <strong className="text-amber-300">
                  <Money amount={monthInternalTotal} />
                </strong>
              </span>
            )}
            <span>
              Водителю (100%):{' '}
              <strong className="text-emerald-300">
                <Money amount={monthDriverTotal} />
              </strong>
            </span>
            {monthLogs.length > 0 && (
              <button
                type="button"
                onClick={() => handleBulkCancel('month')}
                title="Удалить все рейсы за выбранный месяц (неоплаченные счета будут отозваны)"
                className="px-2 py-0.5 rounded-md bg-rose-500/20 hover:bg-rose-500/35 text-rose-200 border border-rose-400/40 font-bold cursor-pointer transition"
              >
                🗑 Очистить мес.
              </button>
            )}
          </div>
        </div>

        {/* Основной контент */}
        <div className="p-3.5 overflow-y-auto space-y-3.5 flex-1">
          {error && (
            <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold">
              ⚠️ {error}
            </div>
          )}

          {activeTab === 'routes' && (
            <ShuttleRoutesPanel
              routes={routes}
              counterparties={counterparties}
              organizationName={organizationName}
              onRefresh={() => void fetchBootstrap()}
            />
          )}

          {activeTab === 'report' && (
            <ShuttleReportTab
              driverId={user.id}
              driverName={user.name}
              organizationName={organizationName}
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
                <div className="bg-amber-50 border-2 border-amber-300 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-amber-950">
                    Маршруты развозки ещё не созданы — добавьте их во вкладке «Маршруты и точки».
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveTab('routes')}
                    className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold cursor-pointer"
                  >
                    📍 Настроить маршруты →
                  </button>
                </div>
              ) : null}

              {/* 3. КАЛЕНДАРЬ С ЧЁТКИМИ ТОЛСТЫМИ ЛИНИЯМИ ДНЕЙ (2px сетка) */}
              <div className="bg-white border-2 border-slate-400 rounded-xl overflow-hidden">
                <div className="grid grid-cols-7 bg-slate-100 border-b-2 border-slate-400 text-center text-xs font-black text-slate-600 py-1.5 divide-x divide-slate-300">
                  {WEEKDAY_NAMES.map((w, idx) => (
                    <div key={w} className={idx >= 5 ? 'text-rose-600' : ''}>
                      {w}
                    </div>
                  ))}
                </div>

                {loading ? (
                  <div className="p-8 text-center text-slate-400 text-xs font-semibold">
                    Загрузка табеля смен...
                  </div>
                ) : (
                  <div className="grid grid-cols-7 gap-[2px] bg-slate-300">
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
                            'min-h-[58px] p-1.5 cursor-pointer select-none transition-colors flex flex-col justify-between group',
                            isSel
                              ? 'bg-teal-50 ring-2 ring-teal-600 ring-inset'
                              : c.isCurrentMonth
                                ? 'bg-white hover:bg-slate-50'
                                : 'bg-slate-100/90 text-slate-400',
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
                                      ? 'text-rose-600'
                                      : 'text-slate-900',
                              )}
                            >
                              {c.dayNumber}
                              {!c.isCurrentMonth ? `.${c.dateStr.slice(5, 7)}` : ''}
                            </span>

                            {dayLogs.length > 0 ? (
                              <span className="text-xs font-mono font-bold px-1 rounded bg-slate-100 border border-slate-200 text-slate-700">
                                {dayLogs.length}р{dayStops > 0 ? `·${dayStops}т` : ''}
                                {hasExtra ? '⚡' : ''}
                              </span>
                            ) : routes[0] ? (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedDate(c.dateStr);
                                  const first = routes[0];
                                  if (!first) return;
                                  setRunModalState({
                                    open: true,
                                    routeId: first.id,
                                    direction: first.has_stops ? 'to_destination' : 'single',
                                    isExtra: false,
                                    suggestedStops: [],
                                    editingLog: null,
                                  });
                                }}
                                title="Добавить рейс в этот день"
                                className="opacity-0 group-hover:opacity-100 px-1.5 rounded bg-teal-50 text-teal-700 border border-teal-200 text-xs font-black transition cursor-pointer"
                              >
                                +
                              </button>
                            ) : null}
                          </div>

                          {dayLogs.length > 0 ? (
                            <div className="text-xs font-mono font-black text-emerald-700 truncate">
                              <Money amount={dayDriverSum} />
                            </div>
                          ) : (
                            <div className="text-xs text-slate-300">—</div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* 4. НИЖНЯЯ ТАБЛИЧНАЯ ЧАСТЬ ВЫБРАННОГО ДНЯ (МАРШРУТ + ▼ АДРЕСА + ЯРКИЙ КОНТРАГЕНТ + ⇄ РЕВЕРС + УДАЛЕНИЕ) */}
              <div className="border-2 border-slate-300 rounded-xl overflow-hidden bg-white text-xs">
                {/* Компактный тулбар дня в 1 строку */}
                <div className="px-3 py-2 bg-slate-100 border-b-2 border-slate-300 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-black text-slate-900 text-sm mr-1">
                      📅 {formatIsoDateShortRu(selectedDate)}
                    </span>

                    {(
                      [
                        { id: 'all', label: `Все (${selectedDayLogs.length})` },
                        { id: 'client', label: `🏢 Заказчик (${dayClientCount})` },
                        { id: 'internal', label: `🏠 ${organizationName} (${dayInternalCount})` },
                      ] as const
                    ).map((pill) => (
                      <button
                        key={pill.id}
                        type="button"
                        onClick={() => setDayPayerFilter(pill.id)}
                        className={`px-2 py-0.5 rounded-md font-bold cursor-pointer transition ${
                          dayPayerFilter === pill.id
                            ? 'bg-slate-900 text-white'
                            : 'text-slate-600 hover:bg-slate-200/80 hover:text-slate-900'
                        }`}
                      >
                        {pill.label}
                      </button>
                    ))}

                    {selectedDayLogs.length > 0 && (
                      <button
                        type="button"
                        onClick={() => handleBulkCancel('day')}
                        title="Удалить все рейсы за выбранный день (неоплаченные счета будут отозваны)"
                        className="px-2 py-0.5 rounded-md bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-300 font-bold cursor-pointer transition"
                      >
                        🗑 Очистить день
                      </button>
                    )}
                  </div>

                  {/* Компактные кнопки добавления рейсов в выбранный день */}
                  <div className="flex flex-wrap items-center gap-1">
                    {routes.map((route) =>
                      route.has_stops ? (
                        <Fragment key={route.id}>
                          <button
                            type="button"
                            onClick={() => openAddRun(route, 'to_destination', false)}
                            className="px-2.5 py-1 rounded-md bg-sky-600 hover:bg-sky-700 text-white font-bold cursor-pointer"
                          >
                            + {route.origin_name} → {route.destination_name}
                          </button>
                          <button
                            type="button"
                            onClick={() => openAddRun(route, 'from_destination', false)}
                            className="px-2.5 py-1 rounded-md bg-sky-700 hover:bg-sky-800 text-white font-bold cursor-pointer"
                            title="Обратный маршрут (автоматически подставит адреса утреннего рейса в обратном порядке)"
                          >
                            ⇄ {route.destination_name} → {route.origin_name}
                          </button>
                        </Fragment>
                      ) : (
                        <button
                          key={route.id}
                          type="button"
                          onClick={() => handleQuickFixedRun(route)}
                          className="px-2.5 py-1 rounded-md bg-amber-400 hover:bg-amber-500 text-slate-950 font-black cursor-pointer"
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
                        className="px-2.5 py-1 rounded-md bg-amber-100 hover:bg-amber-200 text-amber-950 border border-amber-400 font-black cursor-pointer"
                      >
                        ⚡ + Доп. рейс
                      </button>
                    )}
                  </div>
                </div>

                {/* Таблица рейсов дня */}
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 text-slate-500 text-left font-black border-b border-slate-200">
                        <th className="px-2.5 py-1.5 w-[36px] text-center border-r border-slate-200">
                          #
                        </th>
                        <th className="px-3 py-1.5 border-r border-slate-200">
                          Маршрут и адресные точки
                        </th>
                        <th className="px-3 py-1.5 w-[210px] border-r border-slate-200">
                          Контрагент (Кто платит)
                        </th>
                        <th className="px-3 py-1.5 w-[112px] text-right border-r border-slate-200">
                          Сумма
                        </th>
                        <th className="px-2.5 py-1.5 w-[148px] text-center">Действ.</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visibleDayLogs.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-6 text-center text-slate-400 font-medium">
                            За {formatIsoDateShortRu(selectedDate)} рейсов нет — нажмите кнопку
                            добавления выше.
                          </td>
                        </tr>
                      ) : (
                        visibleDayLogs.map((log, idx) => {
                          const hasStops = log.stops_count > 0;
                          const isExpanded = hasStops && expandedLogIds.has(log.id);
                          const routeObj = routeMap.get(log.route_id);
                          const canReverse = Boolean(routeObj?.has_stops || hasStops);
                          const locked =
                            log.is_payroll_settled ||
                            log.invoice_status === 'billed' ||
                            log.invoice_status === 'paid';
                          const dirTitle = formatLogDirectionTitle(log, routeMap);
                          const payerLabel = log.is_internal
                            ? organizationName
                            : log.counterparty_name ||
                              routeObj?.counterparty_name ||
                              'Заказчик по счёту';

                          return (
                            <Fragment key={log.id}>
                              <tr
                                className={`border-b border-slate-200 hover:bg-slate-50/80 transition border-l-4 ${
                                  log.is_internal ? 'border-l-amber-500' : 'border-l-sky-600'
                                }`}
                              >
                                <td className="px-2.5 py-2 text-center font-mono font-bold text-slate-400 border-r border-slate-200">
                                  {idx + 1}
                                </td>

                                {/* 1. Маршрут + кнопка раскрытия Адресов */}
                                <td className="px-3 py-2 border-r border-slate-200">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-black text-slate-900 text-xs sm:text-sm">
                                      {dirTitle}
                                    </span>
                                    {log.is_extra && (
                                      <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-950 font-black">
                                        ⚡ Доп. рейс
                                      </span>
                                    )}
                                    {hasStops ? (
                                      <button
                                        type="button"
                                        onClick={() => toggleExpandLog(log.id)}
                                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-sky-50 hover:bg-sky-100 text-sky-900 border border-sky-300 font-bold cursor-pointer transition"
                                      >
                                        <span>{isExpanded ? '▲' : '▼'}</span>
                                        <span>Адреса ({log.stops_count})</span>
                                      </button>
                                    ) : (
                                      <span className="text-slate-400">(без точек)</span>
                                    )}
                                    {log.notes && (
                                      <span className="text-slate-500 italic">· {log.notes}</span>
                                    )}
                                  </div>
                                </td>

                                {/* 2. Яркий бейдж Контрагента / Плательщика */}
                                <td className="px-3 py-2 whitespace-nowrap border-r border-slate-200">
                                  {log.is_internal ? (
                                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-400 text-slate-950 font-black">
                                      🏠 {payerLabel}
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-sky-600 text-white font-black">
                                      🏢 {payerLabel}
                                    </span>
                                  )}
                                </td>

                                {/* 3. Сумма */}
                                <td className="px-3 py-2 text-right font-mono font-black text-slate-900 text-sm whitespace-nowrap border-r border-slate-200">
                                  <Money amount={log.driver_amount} />
                                </td>

                                {/* 4. Действия: Реверс + Изменить + Удалить */}
                                <td className="px-2.5 py-2 text-center whitespace-nowrap">
                                  <div className="inline-flex items-center gap-1">
                                    {canReverse && (
                                      <button
                                        type="button"
                                        onClick={() => openReverseFromLog(log)}
                                        title="Создать обратный рейс (реверс маршрута и адресов с возможностью правок)"
                                        className="px-2 py-0.5 rounded bg-sky-50 hover:bg-sky-100 text-sky-800 border border-sky-300 font-black cursor-pointer"
                                      >
                                        ⇄ Реверс
                                      </button>
                                    )}

                                    {log.is_payroll_settled ? (
                                      <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold">
                                        ✓ Выпл.
                                      </span>
                                    ) : log.invoice_status === 'billed' ? (
                                      <button
                                        type="button"
                                        onClick={() => handleUnbillLog(log)}
                                        title="Нажмите, чтобы отозвать неоплаченный счёт из Дебиторки и разблокировать рейсы"
                                        className="px-1.5 py-0.5 rounded bg-sky-100 hover:bg-rose-100 text-sky-800 hover:text-rose-800 border border-sky-300 hover:border-rose-300 font-bold cursor-pointer transition"
                                      >
                                        В счёте ↩
                                      </button>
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
                                          title="Изменить рейс и точки"
                                          className="px-1.5 py-0.5 rounded border border-slate-300 hover:bg-slate-100 text-slate-700 font-bold cursor-pointer"
                                        >
                                          ✏️
                                        </button>
                                        <button
                                          type="button"
                                          disabled={locked}
                                          onClick={() => handleCancelLog(log)}
                                          title="Удалить рейс из табеля дня"
                                          className="px-1.5 py-0.5 rounded border border-slate-200 hover:border-rose-400 text-slate-400 hover:text-rose-600 font-black cursor-pointer"
                                        >
                                          ✕
                                        </button>
                                      </>
                                    )}
                                  </div>
                                </td>
                              </tr>

                              {/* Выплывающая информация по Адресам при нажатии на кнопку раскрытия */}
                              {isExpanded && (
                                <tr className="bg-slate-50 border-b border-slate-200">
                                  <td className="px-2.5 py-2 text-center text-slate-400 border-r border-slate-200">
                                    ↳
                                  </td>
                                  <td colSpan={4} className="px-3 py-2">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="font-bold text-slate-500 mr-1">
                                        Точки маршрута:
                                      </span>
                                      {log.stops.map((st, sIdx) => (
                                        <span
                                          key={`${log.id}-stop-${sIdx}`}
                                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-slate-300 font-semibold text-slate-800"
                                        >
                                          <strong className="font-mono text-sky-700">
                                            Адрес {sIdx + 1}:
                                          </strong>
                                          <span>{st}</span>
                                        </span>
                                      ))}
                                      <span className="ml-auto font-mono text-slate-500">
                                        База <Money amount={log.base_price_snapshot} /> +{' '}
                                        {log.stops_count} × <Money amount={log.per_stop_snapshot} />
                                      </span>
                                    </div>
                                  </td>
                                </tr>
                              )}
                            </Fragment>
                          );
                        })
                      )}
                    </tbody>

                    {visibleDayLogs.length > 0 && (
                      <tfoot className="bg-slate-100 border-t-2 border-slate-300 font-black">
                        <tr>
                          <td colSpan={2} className="px-3 py-2 border-r border-slate-200">
                            <div className="flex flex-wrap items-center gap-4">
                              <span>ИТОГО ЗА ДЕНЬ ({visibleDayLogs.length}):</span>
                              {parseFloat(dayVisibleClientSum) > 0 && (
                                <span className="text-sky-700">
                                  🏢 Заказчику в счёт: <Money amount={dayVisibleClientSum} />
                                </span>
                              )}
                              {parseFloat(dayVisibleInternalSum) > 0 && (
                                <span className="text-amber-700">
                                  🏠 Расход {organizationName}:{' '}
                                  <Money amount={dayVisibleInternalSum} />
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-2 text-right uppercase text-slate-500 border-r border-slate-200">
                            Всего водителю:
                          </td>
                          <td className="px-3 py-2 text-right font-mono text-sm text-emerald-700 border-r border-slate-200">
                            <Money amount={dayVisibleDriverSum} />
                          </td>
                          <td className="px-2.5 py-2" />
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Подвал */}
        <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
          >
            Закрыть
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('report')}
              className="px-3.5 py-1.5 rounded-xl border border-teal-300 bg-white hover:bg-teal-50 text-teal-800 text-xs font-bold cursor-pointer"
            >
              📄 Отчёт и счёт за период
            </button>
            {onOpenPayslip && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenPayslip();
                }}
                className="px-3.5 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-black cursor-pointer"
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
          organizationName={organizationName}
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
