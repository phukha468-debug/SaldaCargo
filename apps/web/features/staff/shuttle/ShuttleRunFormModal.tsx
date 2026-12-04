'use client';

import React, { useMemo, useState } from 'react';
import {
  calculateShuttleAmounts,
  formatShuttleRouteLine,
  type ShuttleDirection,
} from '@saldacargo/shared';
import { Money } from '@saldacargo/ui';
import { formatIsoDateShortRu, type ShuttleLogDto, type ShuttleRouteDto } from './types';

interface ShuttleRunFormModalProps {
  driverId: string;
  routes: ShuttleRouteDto[];
  organizationName: string;
  initialDate: string;
  initialRouteId?: string;
  initialDirection?: ShuttleDirection;
  initialIsExtra?: boolean;
  suggestedStops?: string[];
  editingLog?: ShuttleLogDto | null;
  onClose: () => void;
  onSaved: () => void;
  onStopsUpdated: () => void;
}

export const ShuttleRunFormModal: React.FC<ShuttleRunFormModalProps> = ({
  driverId,
  routes,
  organizationName,
  initialDate,
  initialRouteId,
  initialDirection = 'to_destination',
  initialIsExtra = false,
  suggestedStops = [],
  editingLog = null,
  onClose,
  onSaved,
  onStopsUpdated,
}) => {
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [workDate, setWorkDate] = useState(editingLog?.work_date ?? initialDate);
  const [routeId, setRouteId] = useState(
    editingLog?.route_id ?? initialRouteId ?? routes[0]?.id ?? '',
  );
  const selectedRoute = useMemo(
    () => routes.find((r) => r.id === routeId) ?? routes[0] ?? null,
    [routes, routeId],
  );

  const [directionType, setDirectionType] = useState<ShuttleDirection>(
    editingLog?.direction_type ??
      (selectedRoute && !selectedRoute.has_stops ? 'single' : initialDirection),
  );
  const [isExtra, setIsExtra] = useState(editingLog?.is_extra ?? initialIsExtra);
  const [selectedStops, setSelectedStops] = useState<string[]>(() => {
    if (editingLog) return [...editingLog.stops];
    if (suggestedStops.length > 0) return [...suggestedStops];
    return [];
  });
  const [manualDriverAmount, setManualDriverAmount] = useState(
    editingLog ? editingLog.driver_amount : '',
  );
  const [useManualPay, setUseManualPay] = useState(false);
  const [notes, setNotes] = useState(editingLog?.notes ?? '');
  const [newStopAddress, setNewStopAddress] = useState('');
  const [saveNewStopToDir, setSaveNewStopToDir] = useState(true);
  const [addingStop, setAddingStop] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const handleRouteChange = (nextRouteId: string) => {
    setRouteId(nextRouteId);
    const nextRoute = routes.find((r) => r.id === nextRouteId);
    if (nextRoute && !nextRoute.has_stops) {
      setDirectionType('single');
      setSelectedStops([]);
    } else if (directionType === 'single') {
      setDirectionType('to_destination');
    }
  };

  // КНОПКА РЕВЕРС: переворачивает направление маршрута И разворачивает адреса в обратном порядке!
  const handleReverseRouteAndStops = () => {
    if (!selectedRoute?.has_stops) return;
    setDirectionType((prev) =>
      prev === 'from_destination' ? 'to_destination' : 'from_destination',
    );
    setSelectedStops((prev) => [...prev].reverse());
  };

  const toggleStop = (address: string) => {
    setSelectedStops((prev) =>
      prev.includes(address) ? prev.filter((item) => item !== address) : [...prev, address],
    );
  };

  const removeSelectedStopAt = (index: number) => {
    setSelectedStops((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleAddStopFromInput = async () => {
    const clean = newStopAddress.trim();
    if (!clean || !selectedRoute) return;
    setAddingStop(true);
    setError('');
    try {
      if (saveNewStopToDir) {
        const res = await fetch('/api/staff/shuttle/stops', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ route_id: selectedRoute.id, address: clean }),
        });
        const data = (await res.json()) as { error?: string };
        if (!res.ok) throw new Error(data.error || 'Ошибка добавления адреса в справочник');
        onStopsUpdated();
      }
      if (!selectedStops.includes(clean)) {
        setSelectedStops((prev) => [...prev, clean]);
      }
      setNewStopAddress('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка добавления точки');
    } finally {
      setAddingStop(false);
    }
  };

  const includedStopsCount = selectedRoute?.has_stops
    ? editingLog
      ? editingLog.included_stops_snapshot
      : selectedRoute.included_stops_count
    : 0;

  const calculated = useMemo(() => {
    if (!selectedRoute) {
      return {
        tariffAmount: '0.00',
        clientAmount: '0.00',
        driverAmount: '0.00',
        billableStopsCount: 0,
      };
    }
    return calculateShuttleAmounts({
      basePrice: editingLog ? editingLog.base_price_snapshot : selectedRoute.base_price,
      perStopPrice: editingLog ? editingLog.per_stop_snapshot : selectedRoute.per_stop_price,
      hasStops: selectedRoute.has_stops,
      stopsCount: selectedStops.length,
      includedStopsCount,
      isInternal: selectedRoute.is_internal,
      driverAmountOverride: useManualPay && manualDriverAmount ? manualDriverAmount : null,
    });
  }, [
    selectedRoute,
    editingLog,
    selectedStops.length,
    includedStopsCount,
    useManualPay,
    manualDriverAmount,
  ]);

  const previewLine = useMemo(() => {
    if (!selectedRoute) return '';
    return formatShuttleRouteLine({
      originName: selectedRoute.origin_name,
      destinationName: selectedRoute.destination_name,
      directionType: selectedRoute.has_stops ? directionType : 'single',
      hasStops: selectedRoute.has_stops,
      stops: selectedStops,
      isExtra,
    });
  }, [selectedRoute, directionType, selectedStops, isExtra]);

  const availableAddresses = useMemo(() => {
    const fromRoute = selectedRoute?.stops.map((s) => s.address) ?? [];
    const combined = new Set([...fromRoute, ...selectedStops]);
    return Array.from(combined);
  }, [selectedRoute, selectedStops]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRoute) return;
    setSaving(true);
    setError('');

    try {
      const url = editingLog
        ? `/api/staff/shuttle/logs/${editingLog.id}`
        : '/api/staff/shuttle/logs';
      const method = editingLog ? 'PATCH' : 'POST';

      const payload = editingLog
        ? {
            work_date: workDate,
            direction_type: selectedRoute.has_stops ? directionType : 'single',
            is_extra: isExtra,
            stops: selectedRoute.has_stops ? selectedStops : [],
            driver_amount_override: useManualPay && manualDriverAmount ? manualDriverAmount : null,
            notes: notes.trim() || null,
          }
        : {
            driver_id: driverId,
            route_id: selectedRoute.id,
            work_date: workDate,
            direction_type: selectedRoute.has_stops ? directionType : 'single',
            is_extra: isExtra,
            stops: selectedRoute.has_stops ? selectedStops : [],
            driver_amount_override: useManualPay && manualDriverAmount ? manualDriverAmount : null,
            notes: notes.trim() || null,
            idempotency_key: idempotencyKey,
          };

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Ошибка сохранения рейса');

      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка сохранения рейса');
    } finally {
      setSaving(false);
    }
  };

  const currentDirectionLabel = selectedRoute
    ? !selectedRoute.has_stops
      ? `${selectedRoute.origin_name} ↔ ${selectedRoute.destination_name}`
      : directionType === 'from_destination'
        ? `${selectedRoute.destination_name} → ${selectedRoute.origin_name}`
        : `${selectedRoute.origin_name} → ${selectedRoute.destination_name}`
    : '';

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-3 bg-slate-900/60 backdrop-blur-xs">
      <form
        onSubmit={handleSubmit}
        className="bg-white rounded-2xl shadow-2xl border-2 border-slate-300 max-w-xl w-full p-4 space-y-3 text-xs max-h-[92vh] overflow-y-auto"
      >
        <div className="flex items-center justify-between border-b border-slate-200 pb-2">
          <div className="flex items-center gap-2 min-w-0">
            <h4 className="text-sm font-black text-slate-900 truncate">
              {editingLog
                ? '✏️ Редактировать рейс'
                : isExtra
                  ? '⚡ Доп. рейс по запросу'
                  : '🚌 Добавить рейс в день'}
            </h4>
            {selectedRoute &&
              (selectedRoute.is_internal ? (
                <span className="px-2 py-0.5 rounded-md bg-amber-400 text-slate-950 font-black shrink-0">
                  🏠 {organizationName}
                </span>
              ) : (
                <span className="px-2 py-0.5 rounded-md bg-sky-600 text-white font-black shrink-0">
                  🏢 {selectedRoute.counterparty_name || 'Заказчик'}
                </span>
              ))}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700 font-bold cursor-pointer"
          >
            ✕
          </button>
        </div>

        {error && (
          <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-bold">
            ⚠️ {error}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div>
            <label className="block font-bold text-slate-700 mb-1">Дата рейса:</label>
            <input
              type="date"
              value={workDate}
              onChange={(e) => setWorkDate(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono font-bold"
            />
          </div>

          <div>
            <label className="block font-bold text-slate-700 mb-1">Маршрут:</label>
            <select
              disabled={Boolean(editingLog)}
              value={selectedRoute?.id ?? ''}
              onChange={(e) => handleRouteChange(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-bold disabled:bg-slate-100"
            >
              {routes.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.origin_name} ↔ {r.destination_name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Блок направления + КНОПКА РЕВЕРСА МАРШРУТА И АДРЕСОВ */}
        {selectedRoute?.has_stops && (
          <div className="bg-sky-50/70 border-2 border-sky-200 rounded-xl p-2.5 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-slate-500 font-semibold">Текущее направление:</div>
              <div className="text-sm font-black text-slate-900">{currentDirectionLabel}</div>
            </div>

            <button
              type="button"
              onClick={handleReverseRouteAndStops}
              className="px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 active:bg-sky-800 text-white font-black flex items-center gap-1.5 shadow-2xs cursor-pointer transition"
              title="Поменять направление на обратное и развернуть порядок выбранных адресов"
            >
              <span>⇄</span>
              <span>Реверс (обратный маршрут + разворот адресов)</span>
            </button>
          </div>
        )}

        <label className="flex items-center gap-2 font-bold text-amber-900 bg-amber-50 border border-amber-200 rounded-xl px-3 py-1.5 cursor-pointer">
          <input
            type="checkbox"
            checked={isExtra}
            onChange={(e) => setIsExtra(e.target.checked)}
            className="accent-amber-600"
          />
          <span>⚡ Внеплановый / Доп. рейс по срочному запросу клиента</span>
        </label>

        {/* Выбор, добавление и удаление адресных точек */}
        {selectedRoute?.has_stops && (
          <div className="bg-slate-50 border-2 border-slate-200 rounded-xl p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-black text-slate-800">
                1. Справочник точек (нажмите, чтобы добавить/убрать):
              </span>
              {selectedStops.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedStops([])}
                  className="text-rose-600 hover:underline font-bold cursor-pointer"
                >
                  Очистить выбранные
                </button>
              )}
            </div>

            <div className="flex flex-wrap gap-1.5">
              {availableAddresses.length === 0 ? (
                <span className="text-slate-400 italic">
                  В справочнике пока нет адресов — добавьте ниже ↓
                </span>
              ) : (
                availableAddresses.map((addr) => {
                  const idx = selectedStops.indexOf(addr);
                  const active = idx >= 0;
                  return (
                    <button
                      key={addr}
                      type="button"
                      onClick={() => toggleStop(addr)}
                      className={`px-2.5 py-1.5 rounded-lg border font-bold flex items-center gap-1.5 cursor-pointer transition-all ${
                        active
                          ? 'bg-sky-600 text-white border-sky-700 shadow-2xs'
                          : 'bg-white text-slate-700 border-slate-300 hover:border-sky-400'
                      }`}
                    >
                      {active && (
                        <span className="px-1.5 rounded bg-white text-sky-900 font-mono font-black">
                          {idx + 1}
                        </span>
                      )}
                      <span>{addr}</span>
                    </button>
                  );
                })
              )}
            </div>

            {/* Выбранный порядок следования с кнопкой удаления ✕ на каждой точке */}
            {selectedStops.length > 0 && (
              <div className="pt-2 border-t border-slate-200 space-y-1.5">
                <div className="font-bold text-slate-600">
                  2. Порядок объезда в этом рейсе ({selectedStops.length} точ.):
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {selectedStops.map((st, idx) => (
                    <span
                      key={`${st}-${idx}`}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-sky-300 font-semibold text-slate-900"
                    >
                      <strong className="font-mono text-sky-700">Адрес {idx + 1}:</strong>
                      <span>{st}</span>
                      <button
                        type="button"
                        onClick={() => removeSelectedStopAt(idx)}
                        title="Убрать эту точку из рейса"
                        className="text-slate-400 hover:text-rose-600 font-black cursor-pointer ml-0.5"
                      >
                        ✕
                      </button>
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Добавление нового адреса прямо из окна рейса */}
            <div className="pt-2 border-t border-slate-200 flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={newStopAddress}
                onChange={(e) => setNewStopAddress(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleAddStopFromInput();
                  }
                }}
                placeholder="+ Вписать новый адрес точки..."
                className="flex-1 min-w-[180px] px-2.5 py-1.5 rounded-lg bg-white border border-slate-300"
              />
              <label className="flex items-center gap-1 text-slate-600 font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={saveNewStopToDir}
                  onChange={(e) => setSaveNewStopToDir(e.target.checked)}
                  className="accent-sky-600"
                />
                <span>сохранить в постоянные</span>
              </label>
              <button
                type="button"
                disabled={addingStop}
                onClick={handleAddStopFromInput}
                className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 font-black cursor-pointer"
              >
                + Добавить адрес
              </button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Примечание (опционально)..."
            className="px-2.5 py-1.5 rounded-lg border border-slate-300"
          />

          <div className="flex items-center justify-end gap-2">
            <label className="flex items-center gap-1.5 text-slate-600 font-semibold cursor-pointer">
              <input
                type="checkbox"
                checked={useManualPay}
                onChange={(e) => {
                  setUseManualPay(e.target.checked);
                  if (e.target.checked && !manualDriverAmount) {
                    setManualDriverAmount(calculated.tariffAmount);
                  }
                }}
                className="accent-teal-600"
              />
              <span>Ручная сумма ЗП:</span>
            </label>
            {useManualPay && (
              <input
                type="number"
                min="0"
                step="50"
                value={manualDriverAmount}
                onChange={(e) => setManualDriverAmount(e.target.value)}
                className="w-24 px-2 py-1 rounded-lg border border-slate-300 font-mono font-bold text-right"
              />
            )}
          </div>
        </div>

        {/* Живое превью строки для счёта */}
        <div className="bg-slate-100 border border-slate-200 rounded-xl p-2.5 space-y-0.5">
          <div className="text-slate-500 font-semibold">Итоговая строка для отчёта / счёта:</div>
          <div className="font-bold text-slate-900 leading-snug">
            {formatIsoDateShortRu(workDate)} {previewLine}
          </div>
        </div>

        <div className="flex items-center justify-between pt-2 border-t border-slate-200">
          <div>
            <span className="text-slate-500">Сумма рейса (100% водителю): </span>
            <span className="text-base font-black text-emerald-700">
              <Money amount={calculated.driverAmount} />
            </span>
            {selectedRoute?.has_stops && includedStopsCount > 0 && (
              <span className="ml-2 text-xs text-slate-500 font-semibold">
                ({includedStopsCount === 1 ? '1-й адрес в базе' : `${includedStopsCount} в базе`},
                платных: {calculated.billableStopsCount})
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-2 rounded-xl border border-slate-300 text-slate-600 font-bold cursor-pointer"
            >
              Отмена
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-black disabled:opacity-50 cursor-pointer"
            >
              {saving ? 'Сохранение...' : 'Сохранить рейс'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
