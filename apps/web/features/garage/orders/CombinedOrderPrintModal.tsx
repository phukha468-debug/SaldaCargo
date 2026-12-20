'use client';

import { useMemo, useRef, useState } from 'react';
import { cn, PhoneInput } from '@saldacargo/ui';
import type { TabOrder } from '../types';
import { moneyVal } from '../utils';

type CombinedDocType = 'works' | 'agreement' | 'parts';

function calcOrderTotal(o: TabOrder): number {
  const worksCost = (o.works ?? [])
    .filter((w) => w.status !== 'cancelled')
    .reduce((s, w) => s + moneyVal(w.price_client), 0);
  const partsCost = (o.parts ?? []).reduce(
    (s, p) => s + (parseFloat(p.client_price ?? p.unit_price ?? '0') || 0) * (p.quantity || 1),
    0,
  );
  return worksCost + partsCost;
}

function getOrderVehicleLabel(o: TabOrder): string {
  if (o.machine_type === 'own') {
    return [o.asset?.short_name, o.asset?.reg_number].filter(Boolean).join(' · ');
  }
  return [o.client_vehicle_brand, o.client_vehicle_model, o.client_vehicle_reg]
    .filter(Boolean)
    .join(' ');
}

export function CombinedOrderPrintModal({
  orders,
  onClose,
  onRemoveOrder,
}: {
  orders: TabOrder[];
  onClose: () => void;
  onRemoveOrder: (id: string) => void;
}) {
  const backdropMouseDownOnSelf = useRef(false);

  const sortedOrders = useMemo(
    () => [...orders].sort((a, b) => a.order_number - b.order_number),
    [orders],
  );

  const defaultClientName = useMemo(() => {
    const found = sortedOrders.find((o) => Boolean(o.client_name?.trim()));
    return found?.client_name?.trim() ?? '';
  }, [sortedOrders]);

  const defaultVehicle = useMemo(() => {
    const found = sortedOrders.find((o) => Boolean(getOrderVehicleLabel(o).trim()));
    return found ? getOrderVehicleLabel(found).trim() : '';
  }, [sortedOrders]);

  const defaultPhone = useMemo(() => {
    const found = sortedOrders.find((o) => Boolean(o.client_phone?.trim()));
    return found?.client_phone?.trim() ?? '';
  }, [sortedOrders]);

  const [clientName, setClientName] = useState(defaultClientName);
  const [vehicle, setVehicle] = useState(defaultVehicle);
  const [clientPhone, setClientPhone] = useState(defaultPhone);
  const [docType, setDocType] = useState<CombinedDocType>('works');

  const grandTotal = useMemo(
    () => sortedOrders.reduce((sum, o) => sum + calcOrderTotal(o), 0),
    [sortedOrders],
  );

  const handleOpenPrint = () => {
    if (sortedOrders.length === 0) return;
    const params = new URLSearchParams();
    params.set('ids', sortedOrders.map((o) => o.id).join(','));
    params.set('doc', docType);
    if (clientName.trim()) params.set('clientName', clientName.trim());
    if (vehicle.trim()) params.set('vehicle', vehicle.trim());
    if (clientPhone.trim()) params.set('clientPhone', clientPhone.trim());

    window.open(
      `/api/garage/orders/print-combined?${params.toString()}`,
      '_blank',
      'width=920,height=1000',
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4"
      onMouseDown={(e) => {
        backdropMouseDownOnSelf.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (backdropMouseDownOnSelf.current && e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="w-full max-w-lg bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Общий заказ-наряд для клиента ({sortedOrders.length})
            </h2>
            <p className="text-[11px] text-slate-500">
              Исходные наряды и расчёт ЗП мастерам не изменяются
            </p>
          </div>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700 text-lg leading-none px-1 cursor-pointer"
            aria-label="Закрыть"
          >
            ✕
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
          {/* Выбранные наряды (компактно, по 1 строке) */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-slate-700">Объединяемые наряды</span>
              <span className="font-black text-slate-900">
                Итого: {grandTotal.toLocaleString('ru-RU')} ₽
              </span>
            </div>
            <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-40 overflow-y-auto">
              {sortedOrders.map((o) => {
                const total = calcOrderTotal(o);
                return (
                  <div
                    key={o.id}
                    className="px-3 py-1.5 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono font-bold text-slate-700 bg-slate-100 px-1.5 py-0.5 rounded shrink-0">
                        НЗ-{o.order_number}
                      </span>
                      <span className="text-slate-600 truncate">
                        {getOrderVehicleLabel(o) || o.client_name || '—'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-bold text-slate-900">
                        {total.toLocaleString('ru-RU')} ₽
                      </span>
                      <button
                        onClick={() => onRemoveOrder(o.id)}
                        className="text-slate-400 hover:text-rose-600 cursor-pointer"
                        title="Убрать из объединения"
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Шапка общего документа */}
          <div className="space-y-2.5">
            <p className="text-xs font-bold text-slate-700">
              Данные в шапке документа (можно уточнить для клиента)
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Заказчик (клиент)
                </label>
                <input
                  type="text"
                  value={clientName}
                  onChange={(e) => setClientName(e.target.value)}
                  placeholder="Например: Максимов Андрей"
                  className="w-full text-xs border border-slate-200 rounded-lg px-2.5 py-2 focus:outline-hidden focus:border-sky-400"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Транспортное средство
                </label>
                <input
                  type="text"
                  value={vehicle}
                  onChange={(e) => setVehicle(e.target.value)}
                  placeholder="Например: Газель Бизнес"
                  className="w-full text-xs border border-slate-200 rounded-lg px-2.5 py-2 focus:outline-hidden focus:border-sky-400"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                Телефон клиента
              </label>
              <PhoneInput
                value={clientPhone}
                onChange={(e) => setClientPhone(e.target.value)}
                placeholder="+7 (999) 000-00-00"
                className="w-full text-xs border border-slate-200 rounded-lg px-2.5 py-2 focus:outline-hidden focus:border-sky-400"
              />
            </div>
          </div>

          {/* Тип печатного документа */}
          <div className="space-y-1.5">
            <p className="text-xs font-bold text-slate-700">Формат документа</p>
            <div className="grid grid-cols-3 gap-1.5 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setDocType('works')}
                className={cn(
                  'px-2.5 py-2 rounded-lg border text-center cursor-pointer transition-all',
                  docType === 'works'
                    ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100',
                )}
              >
                🖨 Акт работ
              </button>
              <button
                type="button"
                onClick={() => setDocType('agreement')}
                className={cn(
                  'px-2.5 py-2 rounded-lg border text-center cursor-pointer transition-all',
                  docType === 'agreement'
                    ? 'bg-amber-600 text-white border-amber-600 shadow-xs'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100',
                )}
              >
                📄 Согласование
              </button>
              <button
                type="button"
                onClick={() => setDocType('parts')}
                className={cn(
                  'px-2.5 py-2 rounded-lg border text-center cursor-pointer transition-all',
                  docType === 'parts'
                    ? 'bg-violet-600 text-white border-violet-600 shadow-xs'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100',
                )}
              >
                📦 Запчасти
              </button>
            </div>
          </div>
        </div>

        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="text-xs font-semibold text-slate-600 hover:text-slate-900 px-3 py-2 rounded-lg cursor-pointer"
          >
            Отмена
          </button>
          <button
            type="button"
            disabled={sortedOrders.length === 0}
            onClick={handleOpenPrint}
            className="text-xs font-bold bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50 px-4 py-2 rounded-xl shadow-xs cursor-pointer flex items-center gap-1.5"
          >
            <span>🖨</span>
            <span>Открыть для печати / PDF</span>
          </button>
        </div>
      </div>
    </div>
  );
}
