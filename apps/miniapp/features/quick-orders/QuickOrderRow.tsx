'use client';

import type { QuickOrderRecord } from '@saldacargo/domain-service';
import { Money } from '@saldacargo/ui';

interface QuickOrderRowProps {
  order: QuickOrderRecord;
  onSelect: (order: QuickOrderRecord) => void;
}

function formatShortPlanned(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
  });
}

function shortDriverName(fullName: string | null): string {
  if (!fullName) return '';
  const parts = fullName.trim().split(/\s+/);
  if (parts.length === 1) return parts[0] ?? '';
  const surname = parts[0] ?? '';
  const initial = parts[1]?.[0] ? `${parts[1][0]}.` : '';
  return `${surname} ${initial}`.trim();
}

export function QuickOrderRow({ order, onSelect }: QuickOrderRowProps) {
  const routeText = [order.loading_city, order.unloading_city].filter(Boolean).join(' → ');
  const plannedLabel = formatShortPlanned(order.planned_loading_at);
  const hasPrice = Number(order.price_without_vat) > 0;

  return (
    <button
      type="button"
      onClick={() => onSelect(order)}
      className="w-full bg-white border border-zinc-200/90 hover:border-zinc-300 active:bg-zinc-50 rounded-2xl px-3 py-2.5 text-left transition-all shadow-2xs"
    >
      {/* Строка 1: № · Клиент · Маршрут слева | Ставка и Статус/Водитель справа */}
      <div className="flex items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          <span className="text-[10px] font-mono font-black text-zinc-500 bg-zinc-100 px-1.5 py-0.5 rounded-md shrink-0">
            №{order.base_doc_number || order.order_number}
          </span>
          <span className="text-xs font-black text-zinc-900 truncate">{order.client_short}</span>
          {routeText && (
            <span className="text-[11px] font-semibold text-zinc-500 truncate hidden min-[380px]:inline">
              · {routeText}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {hasPrice && (
            <Money
              amount={order.price_without_vat}
              className="text-xs font-black text-zinc-900 whitespace-nowrap"
            />
          )}

          {order.status === 'waiting_vehicle' && (
            <span className="text-[10px] font-black uppercase tracking-wide bg-orange-600 text-white px-2 py-1 rounded-lg whitespace-nowrap">
              + Водитель
            </span>
          )}

          {order.status === 'assigned' && (
            <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-lg border whitespace-nowrap flex items-center gap-1 bg-sky-50 text-sky-800 border-sky-200">
              <span>📌</span>
              <span className="max-w-[92px] truncate">
                {shortDriverName(order.driver_name) || 'Назначен'}
              </span>
            </span>
          )}

          {order.status === 'in_progress' && (
            <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200 whitespace-nowrap flex items-center gap-1">
              <span>🚛</span>
              <span className="max-w-[96px] truncate">
                {order.active_trip_number ? `#${order.active_trip_number} ` : ''}
                {shortDriverName(order.driver_name) || 'В пути'}
              </span>
            </span>
          )}
        </div>
      </div>

      {/* Строка 2 (только компактный подстрочник на узких экранах, строго без 3-й строки) */}
      {(routeText || order.vehicle_label || plannedLabel) && (
        <div className="flex items-center justify-between gap-2 mt-1 text-[10px] text-zinc-400 font-semibold min-w-0">
          <span className="truncate">{routeText || order.cargo_name || 'Маршрут не указан'}</span>
          <span className="shrink-0 truncate max-w-[180px]">
            {[order.vehicle_label, plannedLabel].filter(Boolean).join(' · ')}
          </span>
        </div>
      )}
    </button>
  );
}
