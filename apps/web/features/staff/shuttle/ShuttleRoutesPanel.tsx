'use client';

import React, { useState } from 'react';
import { Money } from '@saldacargo/ui';
import type { CounterpartyOption, ShuttleRouteDto } from './types';

interface ShuttleRoutesPanelProps {
  routes: ShuttleRouteDto[];
  counterparties: CounterpartyOption[];
  onRefresh: () => void;
}

export const ShuttleRoutesPanel: React.FC<ShuttleRoutesPanelProps> = ({
  routes,
  counterparties,
  onRefresh,
}) => {
  const [showCreateForm, setShowCreateForm] = useState(routes.length === 0);
  const [originName, setOriginName] = useState('');
  const [destinationName, setDestinationName] = useState('');
  const [isInternal, setIsInternal] = useState(false);
  const [counterpartyId, setCounterpartyId] = useState('');
  const [basePrice, setBasePrice] = useState('2000');
  const [hasStops, setHasStops] = useState(true);
  const [perStopPrice, setPerStopPrice] = useState('250');
  const [initialStopsText, setInitialStopsText] = useState('');
  const [savingRoute, setSavingRoute] = useState(false);
  const [newStopInputs, setNewStopInputs] = useState<Record<string, string>>({});
  const [busyStopKey, setBusyStopKey] = useState<string | null>(null);
  const [error, setError] = useState('');

  const handleCreateRoute = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const cleanOrigin = originName.trim();
    const cleanDest = destinationName.trim();
    if (!cleanOrigin || !cleanDest) {
      setError('Укажите пункт отправления и пункт назначения');
      return;
    }

    setSavingRoute(true);
    try {
      const initialStops = hasStops
        ? initialStopsText
            .split(/[,\n;]+/)
            .map((s) => s.trim())
            .filter(Boolean)
        : [];

      const res = await fetch('/api/staff/shuttle/routes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: `${cleanOrigin} — ${cleanDest}`,
          origin_name: cleanOrigin,
          destination_name: cleanDest,
          is_internal: isInternal,
          counterparty_id: isInternal || !counterpartyId ? null : counterpartyId,
          base_price: basePrice || '0',
          per_stop_price: hasStops ? perStopPrice || '0' : '0',
          has_stops: hasStops,
          initial_stops: initialStops,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Ошибка сохранения маршрута');
      }

      setOriginName('');
      setDestinationName('');
      setInitialStopsText('');
      setShowCreateForm(false);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка создания маршрута');
    } finally {
      setSavingRoute(false);
    }
  };

  const handleAddStop = async (routeId: string) => {
    const address = (newStopInputs[routeId] ?? '').trim();
    if (!address) return;
    setBusyStopKey(routeId);
    setError('');
    try {
      const res = await fetch('/api/staff/shuttle/stops', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ route_id: routeId, address }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Ошибка добавления точки');
      setNewStopInputs((prev) => ({ ...prev, [routeId]: '' }));
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка добавления адреса');
    } finally {
      setBusyStopKey(null);
    }
  };

  const handleDeleteStop = async (stopId: string) => {
    setBusyStopKey(stopId);
    setError('');
    try {
      const res = await fetch(`/api/staff/shuttle/stops/${stopId}`, {
        method: 'DELETE',
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Ошибка удаления точки');
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка удаления адреса');
    } finally {
      setBusyStopKey(null);
    }
  };

  const handleArchiveRoute = async (routeId: string) => {
    setError('');
    try {
      const res = await fetch(`/api/staff/shuttle/routes/${routeId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_active: false }),
      });
      if (!res.ok) throw new Error('Не удалось скрыть маршрут');
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка обновления маршрута');
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-bold text-slate-700">
          Справочник маршрутов и постоянных адресных точек ({routes.length})
        </span>
        <button
          type="button"
          onClick={() => setShowCreateForm((v) => !v)}
          className="px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold transition-colors cursor-pointer"
        >
          {showCreateForm ? 'Скрыть форму' : '+ Новый маршрут'}
        </button>
      </div>

      {error && (
        <div className="px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold">
          ⚠️ {error}
        </div>
      )}

      {showCreateForm && (
        <form
          onSubmit={handleCreateRoute}
          className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-3 text-xs"
        >
          <div className="font-bold text-slate-800">Создание маршрута развозки</div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block font-semibold text-slate-600 mb-1">
                Пункт отправления (сбор точек):
              </label>
              <input
                type="text"
                value={originName}
                onChange={(e) => setOriginName(e.target.value)}
                placeholder="Город / база отправления"
                className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 font-semibold"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">
                Пункт назначения (объект):
              </label>
              <input
                type="text"
                value={destinationName}
                onChange={(e) => setDestinationName(e.target.value)}
                placeholder="Объект / населённый пункт"
                className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 font-semibold"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end">
            <div>
              <label className="block font-semibold text-slate-600 mb-1">
                Базовая ставка за рейс (₽):
              </label>
              <input
                type="number"
                min="0"
                step="50"
                value={basePrice}
                onChange={(e) => setBasePrice(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 font-mono font-bold"
              />
            </div>

            <div>
              <label className="flex items-center gap-2 font-semibold text-slate-700 py-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={hasStops}
                  onChange={(e) => setHasStops(e.target.checked)}
                  className="accent-teal-600"
                />
                <span>Учитывать точки с адресами</span>
              </label>
            </div>

            {hasStops && (
              <div>
                <label className="block font-semibold text-slate-600 mb-1">
                  Доплата за 1 точку (₽):
                </label>
                <input
                  type="number"
                  min="0"
                  step="50"
                  value={perStopPrice}
                  onChange={(e) => setPerStopPrice(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 font-mono font-bold"
                />
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-center pt-1">
            <label className="flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={isInternal}
                onChange={(e) => setIsInternal(e.target.checked)}
                className="accent-teal-600"
              />
              <span>Оплачивает собственная компания (без внешнего счёта)</span>
            </label>

            {!isInternal && (
              <div>
                <select
                  value={counterpartyId}
                  onChange={(e) => setCounterpartyId(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 font-semibold"
                >
                  <option value="">— Контрагент-заказчик (опционально) —</option>
                  {counterparties.map((cp) => (
                    <option key={cp.id} value={cp.id}>
                      {cp.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {hasStops && (
            <div>
              <label className="block font-semibold text-slate-600 mb-1">
                Стартовый список постоянных адресов (через запятую, можно дополнять позже):
              </label>
              <input
                type="text"
                value={initialStopsText}
                onChange={(e) => setInitialStopsText(e.target.value)}
                placeholder="Например: Улица 1, Улица 2, Улица 3"
                className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-slate-300"
              />
            </div>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCreateForm(false)}
              className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-600 font-semibold cursor-pointer"
            >
              Отмена
            </button>
            <button
              type="submit"
              disabled={savingRoute}
              className="px-4 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white font-bold disabled:opacity-50 cursor-pointer"
            >
              {savingRoute ? 'Сохранение...' : 'Сохранить маршрут'}
            </button>
          </div>
        </form>
      )}

      {/* Список маршрутов и управление точками */}
      <div className="space-y-2.5">
        {routes.map((route) => (
          <div
            key={route.id}
            className="bg-white border border-slate-200 rounded-xl p-3 space-y-2 text-xs"
          >
            {/* Строка 1: Название, тариф, плательщик, архивация */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <span className="font-black text-slate-900 text-sm">
                  🚌 {route.origin_name} ↔ {route.destination_name}
                </span>
                {route.is_internal ? (
                  <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-bold">
                    Собственная компания
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded-full bg-sky-50 text-sky-800 border border-sky-200 font-bold">
                    Заказчик: {route.counterparty_name || 'Внешний клиент'}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-3 ml-auto">
                <span className="font-mono font-bold text-slate-800">
                  База <Money amount={route.base_price} />
                  {route.has_stops ? (
                    <>
                      {' '}
                      + <Money amount={route.per_stop_price} /> / точка
                    </>
                  ) : (
                    ' (без точек)'
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => handleArchiveRoute(route.id)}
                  className="text-slate-400 hover:text-rose-600 font-semibold cursor-pointer"
                  title="Скрыть маршрут в архив"
                >
                  Архив
                </button>
              </div>
            </div>

            {/* Строка 2: Постоянные адресные точки маршрута (добавление и удаление) */}
            {route.has_stops && (
              <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center gap-1.5">
                {route.stops.length === 0 ? (
                  <span className="text-slate-400 italic">
                    Постоянные точки ещё не добавлены — введите адрес справа →
                  </span>
                ) : (
                  route.stops.map((st) => (
                    <span
                      key={st.id}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200 font-semibold text-slate-800"
                    >
                      <span>📍 {st.address}</span>
                      <button
                        type="button"
                        disabled={busyStopKey === st.id}
                        onClick={() => handleDeleteStop(st.id)}
                        title="Удалить точку из справочника"
                        className="text-slate-400 hover:text-rose-600 font-black cursor-pointer disabled:opacity-40"
                      >
                        ✕
                      </button>
                    </span>
                  ))
                )}

                <div className="flex items-center gap-1.5 ml-auto w-full sm:w-auto mt-1 sm:mt-0">
                  <input
                    type="text"
                    value={newStopInputs[route.id] ?? ''}
                    onChange={(e) =>
                      setNewStopInputs((prev) => ({ ...prev, [route.id]: e.target.value }))
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleAddStop(route.id);
                      }
                    }}
                    placeholder="Новый адрес точки..."
                    className="flex-1 sm:w-48 px-2.5 py-1 rounded-lg border border-slate-300 bg-white"
                  />
                  <button
                    type="button"
                    disabled={busyStopKey === route.id}
                    onClick={() => handleAddStop(route.id)}
                    className="px-2.5 py-1 rounded-lg bg-teal-50 hover:bg-teal-100 text-teal-800 border border-teal-300 font-bold shrink-0 cursor-pointer disabled:opacity-50"
                  >
                    + Добавить точку
                  </button>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};
