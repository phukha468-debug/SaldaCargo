'use client';

import React, { Fragment, useState } from 'react';
import { Money } from '@saldacargo/ui';
import type { CounterpartyOption, ShuttleRouteDto } from './types';

interface ShuttleRoutesPanelProps {
  routes: ShuttleRouteDto[];
  counterparties: CounterpartyOption[];
  organizationName: string;
  onRefresh: () => void;
}

export const ShuttleRoutesPanel: React.FC<ShuttleRoutesPanelProps> = ({
  routes,
  counterparties,
  organizationName,
  onRefresh,
}) => {
  const [showForm, setShowForm] = useState(routes.length === 0);
  const [editingRouteId, setEditingRouteId] = useState<string | null>(null);
  const [originName, setOriginName] = useState('');
  const [destinationName, setDestinationName] = useState('');
  const [isInternal, setIsInternal] = useState(false);
  const [counterpartyId, setCounterpartyId] = useState('');
  const [basePrice, setBasePrice] = useState('2000');
  const [hasStops, setHasStops] = useState(true);
  const [perStopPrice, setPerStopPrice] = useState('300');
  const [includedStopsCount, setIncludedStopsCount] = useState('1');
  const [initialStopsText, setInitialStopsText] = useState('');
  const [savingRoute, setSavingRoute] = useState(false);

  const [expandedRouteIds, setExpandedRouteIds] = useState<Set<string>>(
    () => new Set(routes.filter((r) => r.has_stops).map((r) => r.id)),
  );
  const [newStopInputs, setNewStopInputs] = useState<Record<string, string>>({});
  const [busyStopKey, setBusyStopKey] = useState<string | null>(null);
  const [error, setError] = useState('');

  const openCreateForm = () => {
    setEditingRouteId(null);
    setOriginName('');
    setDestinationName('');
    setIsInternal(false);
    setCounterpartyId('');
    setBasePrice('2000');
    setHasStops(true);
    setPerStopPrice('300');
    setIncludedStopsCount('1');
    setInitialStopsText('');
    setShowForm(true);
  };

  const openEditForm = (route: ShuttleRouteDto) => {
    setEditingRouteId(route.id);
    setOriginName(route.origin_name);
    setDestinationName(route.destination_name);
    setIsInternal(route.is_internal);
    setCounterpartyId(route.counterparty_id ?? '');
    setBasePrice(String(parseFloat(route.base_price)));
    setHasStops(route.has_stops);
    setPerStopPrice(String(parseFloat(route.per_stop_price)));
    setIncludedStopsCount(String(route.included_stops_count ?? 1));
    setInitialStopsText('');
    setShowForm(true);
  };

  const toggleExpandRoute = (routeId: string) => {
    setExpandedRouteIds((prev) => {
      const next = new Set(prev);
      if (next.has(routeId)) next.delete(routeId);
      else next.add(routeId);
      return next;
    });
  };

  const handleSaveRoute = async (e: React.FormEvent) => {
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
      if (editingRouteId) {
        const res = await fetch(`/api/staff/shuttle/routes/${editingRouteId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: `${cleanOrigin} — ${cleanDest}`,
            origin_name: cleanOrigin,
            destination_name: cleanDest,
            is_internal: isInternal,
            counterparty_id: isInternal || !counterpartyId ? null : counterpartyId,
            base_price: basePrice || '0',
            per_stop_price: hasStops ? perStopPrice || '0' : '0',
            included_stops_count: hasStops
              ? Math.max(0, parseInt(includedStopsCount || '0', 10))
              : 0,
            has_stops: hasStops,
          }),
        });
        const data = (await res.json()) as { error?: string };
        if (!res.ok) throw new Error(data.error || 'Ошибка обновления маршрута');
      } else {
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
            included_stops_count: hasStops
              ? Math.max(0, parseInt(includedStopsCount || '0', 10))
              : 0,
            has_stops: hasStops,
            initial_stops: initialStops,
          }),
        });
        const data = (await res.json()) as { error?: string; route?: { id: string } };
        if (!res.ok) throw new Error(data.error || 'Ошибка создания маршрута');
        if (data.route?.id && hasStops) {
          setExpandedRouteIds((prev) => new Set(prev).add(data.route!.id));
        }
      }

      setShowForm(false);
      setEditingRouteId(null);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка сохранения маршрута');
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
      setError(err instanceof Error ? err.message : 'Ошибка архивации маршрута');
    }
  };

  return (
    <div className="space-y-3 text-xs">
      {/* Компактная шапка справочника */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="font-black text-slate-900 text-sm">
            📍 Маршруты развозки и справочник постоянных адресов ({routes.length})
          </span>
          <span className="text-slate-500 ml-2">
            Добавляйте и удаляйте точки маршрута или меняйте контрагента
          </span>
        </div>
        <button
          type="button"
          onClick={() => (showForm ? setShowForm(false) : openCreateForm())}
          className="px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white font-black transition-colors cursor-pointer"
        >
          {showForm ? 'Скрыть форму' : '+ Новый маршрут'}
        </button>
      </div>

      {error && (
        <div className="px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-bold">
          ⚠️ {error}
        </div>
      )}

      {/* Компактная форма создания / редактирования маршрута */}
      {showForm && (
        <form
          onSubmit={handleSaveRoute}
          className="bg-slate-50 border-2 border-slate-300 rounded-xl p-3 space-y-2.5"
        >
          <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
            <span className="font-black text-slate-900">
              {editingRouteId ? '✏️ Редактирование маршрута' : '+ Создание маршрута развозки'}
            </span>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="text-slate-400 hover:text-slate-700 font-bold cursor-pointer"
            >
              ✕
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
            <div>
              <label className="block font-bold text-slate-600 mb-0.5">Откуда:</label>
              <input
                type="text"
                value={originName}
                onChange={(e) => setOriginName(e.target.value)}
                placeholder="Город / база"
                className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 font-bold"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-600 mb-0.5">Куда:</label>
              <input
                type="text"
                value={destinationName}
                onChange={(e) => setDestinationName(e.target.value)}
                placeholder="Объект назначения"
                className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 font-bold"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-600 mb-0.5">База за рейс (₽):</label>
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
              <label className="flex items-center gap-1.5 font-bold text-slate-600 mb-0.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={hasStops}
                  onChange={(e) => setHasStops(e.target.checked)}
                  className="accent-teal-600"
                />
                <span>Доп. точка (₽):</span>
              </label>
              <input
                type="number"
                min="0"
                step="50"
                disabled={!hasStops}
                value={hasStops ? perStopPrice : '0'}
                onChange={(e) => setPerStopPrice(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 font-mono font-bold disabled:bg-slate-100 disabled:text-slate-400"
              />
            </div>
            <div>
              <label
                className="block font-bold text-slate-600 mb-0.5"
                title="Сколько первых вписанных адресов входит в базовый тариф бесплатно"
              >
                В базе адресов:
              </label>
              <input
                type="number"
                min="0"
                max="50"
                step="1"
                disabled={!hasStops}
                value={hasStops ? includedStopsCount : '0'}
                onChange={(e) => setIncludedStopsCount(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 font-mono font-bold disabled:bg-slate-100 disabled:text-slate-400"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-1.5 font-bold text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isInternal}
                  onChange={(e) => setIsInternal(e.target.checked)}
                  className="accent-amber-500"
                />
                <span>🏠 Оплачивает наша компания ({organizationName})</span>
              </label>

              {!isInternal && (
                <select
                  value={counterpartyId}
                  onChange={(e) => setCounterpartyId(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 font-bold min-w-[230px]"
                >
                  <option value="">— Выберите контрагента-заказчика —</option>
                  {counterparties.map((cp) => (
                    <option key={cp.id} value={cp.id}>
                      {cp.name}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="flex items-center gap-2 ml-auto">
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-semibold cursor-pointer"
              >
                Отмена
              </button>
              <button
                type="submit"
                disabled={savingRoute}
                className="px-3.5 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white font-black disabled:opacity-50 cursor-pointer"
              >
                {savingRoute ? 'Сохранение...' : 'Сохранить'}
              </button>
            </div>
          </div>

          {!editingRouteId && hasStops && (
            <div>
              <input
                type="text"
                value={initialStopsText}
                onChange={(e) => setInitialStopsText(e.target.value)}
                placeholder="Стартовые адреса через запятую (опционально)..."
                className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-slate-300"
              />
            </div>
          )}
        </form>
      )}

      {/* Таблица маршрутов и выплывающих точек */}
      <div className="border-2 border-slate-300 rounded-xl overflow-hidden bg-white">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="bg-slate-100 text-slate-600 text-left font-black border-b-2 border-slate-300">
                <th className="px-2.5 py-2 w-[36px] text-center border-r border-slate-200">#</th>
                <th className="px-3 py-2 border-r border-slate-200">
                  Маршрут (Туда / ⇄ Обратно) и точки
                </th>
                <th className="px-3 py-2 w-[220px] border-r border-slate-200">
                  Контрагент (Кто платит)
                </th>
                <th className="px-3 py-2 w-[180px] border-r border-slate-200">Тарифная формула</th>
                <th className="px-2.5 py-2 w-[96px] text-center">Действ.</th>
              </tr>
            </thead>
            <tbody>
              {routes.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-slate-400">
                    Маршрутов пока нет — нажмите «+ Новый маршрут» выше.
                  </td>
                </tr>
              ) : (
                routes.map((route, idx) => {
                  const isExp = route.has_stops && expandedRouteIds.has(route.id);

                  return (
                    <Fragment key={route.id}>
                      <tr
                        className={`border-b border-slate-200 hover:bg-slate-50 transition border-l-4 ${
                          route.is_internal ? 'border-l-amber-500' : 'border-l-sky-600'
                        }`}
                      >
                        <td className="px-2.5 py-2.5 text-center font-mono font-bold text-slate-400 border-r border-slate-200">
                          {idx + 1}
                        </td>

                        <td className="px-3 py-2.5 border-r border-slate-200">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-black text-slate-900 text-sm">
                              {route.origin_name} ↔ {route.destination_name}
                            </span>
                            {route.has_stops ? (
                              <button
                                type="button"
                                onClick={() => toggleExpandRoute(route.id)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-sky-50 hover:bg-sky-100 text-sky-900 border border-sky-300 font-bold cursor-pointer"
                              >
                                <span>{isExp ? '▲' : '▼'}</span>
                                <span>Точки маршрута ({route.stops.length})</span>
                              </button>
                            ) : (
                              <span className="text-slate-400">(без точек)</span>
                            )}
                          </div>
                        </td>

                        <td className="px-3 py-2.5 whitespace-nowrap border-r border-slate-200">
                          {route.is_internal ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-400 text-slate-950 font-black">
                              🏠 {organizationName} (Своя)
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-sky-600 text-white font-black">
                              🏢 {route.counterparty_name || 'Заказчик не выбран'}
                            </span>
                          )}
                        </td>

                        <td className="px-3 py-2.5 font-mono font-bold text-slate-800 whitespace-nowrap border-r border-slate-200">
                          <Money amount={route.base_price} />
                          {route.has_stops ? (
                            <>
                              {' '}
                              + <Money amount={route.per_stop_price} /> / точ.
                              {route.included_stops_count > 0 && (
                                <span className="ml-1 font-sans text-xs font-semibold text-teal-700">
                                  (
                                  {route.included_stops_count === 1
                                    ? '1-й беспл.'
                                    : `${route.included_stops_count} беспл.`}
                                  )
                                </span>
                              )}
                            </>
                          ) : (
                            ' (фикс)'
                          )}
                        </td>

                        <td className="px-2.5 py-2.5 text-center whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEditForm(route)}
                              title="Изменить маршрут / контрагента / тариф"
                              className="px-2 py-0.5 rounded border border-slate-300 hover:bg-slate-100 text-slate-700 font-bold cursor-pointer"
                            >
                              ✏️
                            </button>
                            <button
                              type="button"
                              onClick={() => handleArchiveRoute(route.id)}
                              title="Убрать маршрут в архив"
                              className="px-2 py-0.5 rounded border border-slate-200 hover:border-rose-300 text-slate-400 hover:text-rose-600 font-bold cursor-pointer"
                            >
                              ✕
                            </button>
                          </div>
                        </td>
                      </tr>

                      {isExp && (
                        <tr className="bg-slate-50 border-b-2 border-slate-300">
                          <td className="px-2.5 py-2.5 text-center text-slate-400 border-r border-slate-200">
                            ↳
                          </td>
                          <td colSpan={4} className="px-3 py-2.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {route.stops.length === 0 ? (
                                <span className="text-slate-400 italic">
                                  Постоянные адреса ещё не добавлены →
                                </span>
                              ) : (
                                route.stops.map((st, sIdx) => (
                                  <span
                                    key={st.id}
                                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-slate-300 font-semibold text-slate-800"
                                  >
                                    <strong className="font-mono text-sky-700">{sIdx + 1}.</strong>
                                    <span>📍 {st.address}</span>
                                    <button
                                      type="button"
                                      disabled={busyStopKey === st.id}
                                      onClick={() => handleDeleteStop(st.id)}
                                      title="Удалить точку из справочника"
                                      className="text-slate-400 hover:text-rose-600 font-black cursor-pointer ml-0.5 disabled:opacity-40"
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
                                    setNewStopInputs((prev) => ({
                                      ...prev,
                                      [route.id]: e.target.value,
                                    }))
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      void handleAddStop(route.id);
                                    }
                                  }}
                                  placeholder="Новый адрес точки..."
                                  className="flex-1 sm:w-52 px-2.5 py-1 rounded-lg bg-white border border-slate-300"
                                />
                                <button
                                  type="button"
                                  disabled={busyStopKey === route.id}
                                  onClick={() => handleAddStop(route.id)}
                                  className="px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-700 text-white font-bold shrink-0 cursor-pointer disabled:opacity-50"
                                >
                                  + Добавить точку
                                </button>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
