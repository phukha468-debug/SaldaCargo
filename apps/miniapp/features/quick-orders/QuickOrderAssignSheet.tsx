'use client';

import { useState } from 'react';
import type { QuickOrderBootstrapData, QuickOrderRecord } from '@saldacargo/domain-service';
import { Money } from '@saldacargo/ui';

interface QuickOrderAssignSheetProps {
  order: QuickOrderRecord;
  bootstrap: QuickOrderBootstrapData;
  onClose: () => void;
  onUpdated: () => void;
}

function isoToDateInput(iso: string | null): string {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function QuickOrderAssignSheet({
  order,
  bootstrap,
  onClose,
  onUpdated,
}: QuickOrderAssignSheetProps) {
  const [driverId, setDriverId] = useState(order.assigned_driver_id ?? '');
  const [vehicleId, setVehicleId] = useState(order.assigned_vehicle_id ?? '');
  const [manualVehicleOpen, setManualVehicleOpen] = useState(false);
  const [price, setPrice] = useState(() =>
    Number(order.price_without_vat) > 0 ? String(Math.round(Number(order.price_without_vat))) : '',
  );
  const [plannedDate, setPlannedDate] = useState(() => isoToDateInput(order.planned_loading_at));
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const handleDriverChange = (nextDriverId: string) => {
    setDriverId(nextDriverId);
    setManualVehicleOpen(false);
    if (!nextDriverId) {
      setVehicleId('');
      return;
    }
    const drv = bootstrap.drivers.find((d) => d.id === nextDriverId);
    if (drv?.current_asset_id && bootstrap.vehicles.some((v) => v.id === drv.current_asset_id)) {
      setVehicleId(drv.current_asset_id);
    } else {
      setManualVehicleOpen(true);
    }
  };

  const runPatch = async (payload: Record<string, unknown>) => {
    setError('');
    setSaving(true);
    try {
      const res = await fetch(`/api/admin/quick-orders/${order.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(json.error || 'Ошибка сохранения');
        setSaving(false);
        return;
      }
      onUpdated();
    } catch {
      setError('Ошибка сети');
      setSaving(false);
    }
  };

  const handleSaveAssign = () => {
    void runPatch({
      action: 'assign',
      assigned_driver_id: driverId || null,
      assigned_vehicle_id: vehicleId || null,
      planned_loading_at: plannedDate || null,
      price_without_vat: price.trim() || '0.00',
    });
  };

  const handleStartNow = () => {
    void runPatch({ action: 'start_now' });
  };

  const handleCancelOrder = () => {
    if (cancelReason.trim().length < 2) {
      setError('Укажите причину отмены');
      return;
    }
    void runPatch({ action: 'cancel', cancelled_reason: cancelReason.trim() });
  };

  const routeText =
    [order.loading_city, order.unloading_city].filter(Boolean).join(' → ') || 'Маршрут не указан';
  const selectedVehicle = bootstrap.vehicles.find((v) => v.id === vehicleId) ?? null;

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col justify-end bg-black/50 backdrop-blur-2xs"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="bg-white rounded-t-3xl shadow-2xl max-h-[86svh] flex flex-col max-w-lg w-full mx-auto">
        <div className="px-4 py-3 border-b border-zinc-100 flex items-center justify-between">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-xs font-mono font-black bg-zinc-100 text-zinc-700 px-2 py-0.5 rounded-md">
                №{order.base_doc_number || order.order_number}
              </span>
              <h3 className="font-black text-sm text-zinc-900 truncate">{order.client_short}</h3>
              {Number(order.price_without_vat) > 0 && (
                <Money
                  amount={order.price_without_vat}
                  className="text-xs font-black text-orange-600 shrink-0"
                />
              )}
            </div>
            <p className="text-[11px] font-semibold text-zinc-500 truncate mt-0.5">
              {routeText}
              {order.cargo_name ? ` · ${order.cargo_name}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 flex items-center justify-center rounded-xl bg-zinc-100 text-zinc-500 font-bold shrink-0"
          >
            ✕
          </button>
        </div>

        <div className="overflow-y-auto p-4 space-y-3">
          {order.notes && (
            <div className="text-xs font-semibold text-zinc-700 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
              💬 {order.notes}
            </div>
          )}

          {/* Водитель + автоподставленная машина */}
          <div className="bg-zinc-50 border border-zinc-200 rounded-2xl p-3 space-y-2.5">
            <select
              value={driverId}
              onChange={(e) => handleDriverChange(e.target.value)}
              className="w-full bg-white border border-zinc-200 rounded-xl px-3.5 py-3.5 text-sm font-black text-zinc-900"
            >
              <option value="">👤 Без водителя (в лист ожидания)</option>
              {bootstrap.drivers.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.active_trip_number ? '🚛 ' : '🟢 '}
                  {d.name}
                </option>
              ))}
            </select>

            {driverId && !manualVehicleOpen && selectedVehicle && (
              <div className="flex items-center justify-between gap-2 px-1">
                <span className="text-sm font-bold text-zinc-700 truncate">
                  Авто: {selectedVehicle.has_gps ? '📡 ' : ''}
                  {selectedVehicle.short_name} · {selectedVehicle.reg_number}
                </span>
                <button
                  type="button"
                  onClick={() => setManualVehicleOpen(true)}
                  className="text-sm font-black text-orange-600 shrink-0"
                >
                  сменить
                </button>
              </div>
            )}

            {driverId && (manualVehicleOpen || !selectedVehicle) && (
              <select
                value={vehicleId}
                onChange={(e) => {
                  setVehicleId(e.target.value);
                  setManualVehicleOpen(false);
                }}
                className="w-full bg-white border border-zinc-200 rounded-xl px-3.5 py-3.5 text-sm font-black text-zinc-900"
              >
                <option value="">🚚 Выберите автомобиль</option>
                {bootstrap.vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.has_gps ? '📡 ' : ''}
                    {v.short_name} · {v.reg_number}
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* Крупные блоки: Сумма + Дата погрузки */}
          <div className="grid grid-cols-2 gap-2">
            <div className="relative">
              <input
                type="text"
                inputMode="decimal"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                placeholder="Сумма"
                className="w-full bg-zinc-50 border border-zinc-200 rounded-2xl pl-3.5 pr-8 py-3.5 text-lg font-black font-mono text-zinc-900"
              />
              <span className="absolute right-3.5 top-3.5 text-base font-black text-zinc-400">
                ₽
              </span>
            </div>
            <input
              type="date"
              value={plannedDate}
              onChange={(e) => setPlannedDate(e.target.value)}
              className="w-full bg-zinc-50 border border-zinc-200 rounded-2xl px-3 py-3.5 text-sm font-black text-zinc-900"
            />
          </div>

          {error && (
            <p className="text-xs font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
              {error}
            </p>
          )}

          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              disabled={saving}
              onClick={handleSaveAssign}
              className="flex-1 bg-zinc-900 hover:bg-zinc-800 disabled:opacity-50 text-white font-black py-4 rounded-2xl text-sm uppercase tracking-wider"
            >
              {saving ? 'Сохранение...' : 'Сохранить'}
            </button>

            {order.status === 'assigned' && !order.active_trip_id && (
              <button
                type="button"
                disabled={saving}
                onClick={handleStartNow}
                className="bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-black px-4 py-4 rounded-2xl text-sm uppercase tracking-wider shrink-0"
              >
                ▶ В рейс
              </button>
            )}
          </div>

          {!cancelOpen ? (
            <button
              type="button"
              onClick={() => setCancelOpen(true)}
              className="w-full py-1.5 text-[11px] font-bold text-zinc-400 hover:text-rose-600 transition-colors"
            >
              Отменить заявку...
            </button>
          ) : (
            <div className="flex items-center gap-1.5 pt-1 border-t border-zinc-100">
              <input
                type="text"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="Причина отмены..."
                className="flex-1 bg-rose-50/50 border border-rose-200 rounded-xl px-2.5 py-2 text-xs font-semibold"
              />
              <button
                type="button"
                disabled={saving}
                onClick={handleCancelOrder}
                className="bg-rose-600 text-white font-black px-3 py-2 rounded-xl text-xs shrink-0"
              >
                Отменить
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
