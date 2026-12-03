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
  const [selectedStops, setSelectedStops] = useState<string[]>(editingLog?.stops ?? suggestedStops);
  const [manualDriverAmount, setManualDriverAmount] = useState(
    editingLog ? editingLog.driver_amount : '',
  );
  const [useManualPay, setUseManualPay] = useState(false);
  const [notes, setNotes] = useState(editingLog?.notes ?? '');
  const [newStopAddress, setNewStopAddress] = useState('');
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

  const toggleStop = (address: string) => {
    setSelectedStops((prev) =>
      prev.includes(address) ? prev.filter((item) => item !== address) : [...prev, address],
    );
  };

  const handleReverseStops = () => {
    setSelectedStops((prev) => [...prev].reverse());
  };

  const handleAddQuickStop = async () => {
    const clean = newStopAddress.trim();
    if (!clean || !selectedRoute) return;
    setAddingStop(true);
    setError('');
    try {
      const res = await fetch('/api/staff/shuttle/stops', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ route_id: selectedRoute.id, address: clean }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Ошибка добавления адреса');
      if (!selectedStops.includes(clean)) {
        setSelectedStops((prev) => [...prev, clean]);
      }
      setNewStopAddress('');
      onStopsUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка добавления точки');
    } finally {
      setAddingStop(false);
    }
  };

  const calculated = useMemo(() => {
    if (!selectedRoute) {
      return { tariffAmount: '0.00', clientAmount: '0.00', driverAmount: '0.00' };
    }
    return calculateShuttleAmounts({
      basePrice: editingLog ? editingLog.base_price_snapshot : selectedRoute.base_price,
      perStopPrice: editingLog ? editingLog.per_stop_snapshot : selectedRoute.per_stop_price,
      hasStops: selectedRoute.has_stops,
      stopsCount: selectedStops.length,
      isInternal: selectedRoute.is_internal,
      driverAmountOverride: useManualPay && manualDriverAmount ? manualDriverAmount : null,
    });
  }, [selectedRoute, editingLog, selectedStops.length, useManualPay, manualDriverAmount]);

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

  // Все доступные чипы: постоянные точки маршрута + исторические точки редактируемого рейса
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

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-3 bg-slate-900/60 backdrop-blur-xs">
      <form
        onSubmit={handleSubmit}
        className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-lg w-full p-4 space-y-3 text-xs"
      >
        <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
          <h4 className="text-sm font-black text-slate-900">
            {editingLog
              ? '✏️ Редактировать рейс развозки'
              : isExtra
                ? '⚡ Добавить доп. рейс по запросу клиента'
                : '🚌 Добавить рейс в табель'}
          </h4>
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

        {selectedRoute?.has_stops && (
          <div>
            <label className="block font-bold text-slate-700 mb-1">Направление движения:</label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setDirectionType('to_destination')}
                className={`py-2 px-2.5 rounded-xl border font-bold text-center cursor-pointer transition-colors ${
                  directionType === 'to_destination'
                    ? 'bg-teal-600 text-white border-teal-600'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                ↑ {selectedRoute.origin_name} → {selectedRoute.destination_name}
              </button>
              <button
                type="button"
                onClick={() => setDirectionType('from_destination')}
                className={`py-2 px-2.5 rounded-xl border font-bold text-center cursor-pointer transition-colors ${
                  directionType === 'from_destination'
                    ? 'bg-teal-600 text-white border-teal-600'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                ↓ {selectedRoute.destination_name} → {selectedRoute.origin_name}
              </button>
            </div>
          </div>
        )}

        <label className="flex items-center gap-2 font-bold text-amber-800 bg-amber-50/70 border border-amber-200 rounded-xl px-3 py-2 cursor-pointer">
          <input
            type="checkbox"
            checked={isExtra}
            onChange={(e) => setIsExtra(e.target.checked)}
            className="accent-amber-600"
          />
          <span>⚡ Внеплановый / Доп. рейс по срочному запросу клиента</span>
        </label>

        {selectedRoute?.has_stops && (
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-slate-800">
                Нажмите адреса по порядку объезда ({selectedStops.length} выбрано):
              </span>
              <div className="flex items-center gap-2">
                {selectedStops.length > 1 && (
                  <button
                    type="button"
                    onClick={handleReverseStops}
                    className="text-teal-700 hover:underline font-bold cursor-pointer"
                  >
                    ⇄ Развернуть порядок
                  </button>
                )}
                {selectedStops.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedStops([])}
                    className="text-slate-400 hover:text-rose-600 font-semibold cursor-pointer"
                  >
                    Сбросить
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {availableAddresses.length === 0 ? (
                <span className="text-slate-400 italic">
                  Добавьте первый адрес точки в поле ниже ↓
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
                      className={`px-2.5 py-1.5 rounded-lg border font-semibold flex items-center gap-1.5 cursor-pointer transition-all ${
                        active
                          ? 'bg-teal-600 text-white border-teal-600 shadow-2xs'
                          : 'bg-white text-slate-700 border-slate-200 hover:border-teal-300'
                      }`}
                    >
                      {active && (
                        <span className="px-1.5 rounded bg-white text-teal-900 font-mono font-black">
                          {idx + 1}
                        </span>
                      )}
                      <span>{addr}</span>
                    </button>
                  );
                })
              )}
            </div>

            <div className="flex items-center gap-1.5 pt-1">
              <input
                type="text"
                value={newStopAddress}
                onChange={(e) => setNewStopAddress(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleAddQuickStop();
                  }
                }}
                placeholder="+ Новый адрес в постоянный справочник..."
                className="flex-1 px-2.5 py-1.5 rounded-lg bg-white border border-slate-300"
              />
              <button
                type="button"
                disabled={addingStop}
                onClick={handleAddQuickStop}
                className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 font-bold cursor-pointer"
              >
                + В справочник
              </button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Комментарий (опционально)..."
            className="px-2.5 py-1.5 rounded-lg border border-slate-300"
          />

          <div className="flex items-center justify-end gap-2">
            <label className="flex items-center gap-1.5 text-slate-600 cursor-pointer">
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

        {/* Живое превью строки для отчёта */}
        <div className="bg-slate-100 border border-slate-200 rounded-xl p-2.5 space-y-1">
          <div className="text-slate-500 font-semibold">Строка в отчёт заказчику:</div>
          <div className="font-bold text-slate-800 leading-snug">
            {formatIsoDateShortRu(workDate)} {previewLine}
          </div>
        </div>

        <div className="flex items-center justify-between pt-2 border-t border-slate-200">
          <div>
            <span className="text-slate-500">Начисление водителю (100%): </span>
            <span className="text-base font-black text-emerald-700">
              <Money amount={calculated.driverAmount} />
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-2 rounded-xl border border-slate-200 text-slate-600 font-bold cursor-pointer"
            >
              Отмена
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-black disabled:opacity-50 cursor-pointer"
            >
              {saving ? 'Сохранение...' : 'Сохранить в табель'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
