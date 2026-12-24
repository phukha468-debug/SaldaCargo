'use client';

import React, { useState } from 'react';
import type { ExpeditorOrder, ExpeditorWallet } from '@/app/api/ati-expeditor/route';
import { calculateExpeditorMargin } from '@/app/api/ati-expeditor/schemas';

interface ExpeditorPostModalProps {
  order: ExpeditorOrder;
  wallets: ExpeditorWallet[];
  isPending: boolean;
  error: string | null;
  onClose: () => void;
  onSubmit: (payload: {
    operation_date: string;
    client_mode: 'receivable' | 'paid';
    client_wallet_id: string | null;
    carrier_mode: 'paid' | 'payable' | 'skip';
    carrier_wallet_id: string | null;
    notes: string;
  }) => void;
}

export const ExpeditorPostModal: React.FC<ExpeditorPostModalProps> = ({
  order,
  wallets,
  isPending,
  error,
  onClose,
  onSubmit,
}) => {
  const defaultWalletId = wallets[0]?.id ?? '';
  const [operationDate, setOperationDate] = useState(
    () => order.order_date?.slice(0, 10) || new Date().toISOString().slice(0, 10),
  );
  const [clientMode, setClientMode] = useState<'receivable' | 'paid'>('receivable');
  const [clientWalletId, setClientWalletId] = useState(defaultWalletId);
  const [carrierMode, setCarrierMode] = useState<'paid' | 'payable' | 'skip'>(
    order.carrier_freight_price > 0 ? 'paid' : 'skip',
  );
  const [carrierWalletId, setCarrierWalletId] = useState(defaultWalletId);
  const [notes, setNotes] = useState('');

  const margin = calculateExpeditorMargin(order.total_client_price, order.carrier_freight_price);
  const missingClientLink =
    clientMode === 'receivable' && order.total_client_price > 0 && !order.client_id;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSubmit({
      operation_date: operationDate,
      client_mode: clientMode,
      client_wallet_id: clientMode === 'paid' ? clientWalletId || null : null,
      carrier_mode: carrierMode,
      carrier_wallet_id: carrierMode === 'paid' ? carrierWalletId || null : null,
      notes,
    });
  };

  return (
    <div
      className="fixed inset-0 z-[60] bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-white w-full max-w-lg rounded-2xl border-2 border-emerald-500 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-slate-900 text-white px-4 py-3 flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-black">📒 Провести рейс по базе</h3>
            <div className="text-[11px] text-slate-300 truncate">
              {order.order_number} · {order.client_name}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-lg bg-slate-800 text-slate-300 hover:text-white cursor-pointer"
          >
            ✕
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 space-y-3 text-xs">
          {/* Сводка в одну строку */}
          <div className="grid grid-cols-3 gap-2 bg-slate-50 border border-slate-200 rounded-xl p-2.5 text-center tabular-nums">
            <div>
              <div className="text-[10px] font-bold text-slate-500 uppercase">Заказчик</div>
              <div className="text-sm font-black text-slate-900">
                {order.total_client_price.toLocaleString('ru-RU')} ₽
              </div>
            </div>
            <div>
              <div className="text-[10px] font-bold text-slate-500 uppercase">Перевозчик</div>
              <div className="text-sm font-black text-amber-800">
                {order.carrier_freight_price.toLocaleString('ru-RU')} ₽
              </div>
            </div>
            <div className="bg-emerald-50 rounded-lg border border-emerald-200 py-0.5">
              <div className="text-[10px] font-bold text-emerald-700 uppercase">Маржа</div>
              <div className="text-sm font-black text-emerald-900">
                {margin >= 0 ? '+' : ''}
                {margin.toLocaleString('ru-RU')} ₽
              </div>
            </div>
          </div>

          {error && (
            <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-300 text-rose-800 font-bold">
              {error}
            </div>
          )}

          {missingClientLink && (
            <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 font-semibold">
              Для постановки счёта в «Дебиторку» сначала привяжите заказчика из CRM в карточке рейса
              (или выберите «Уже оплачено»).
            </div>
          )}

          {/* Дата проводки */}
          <div>
            <label className="font-bold text-slate-700">Дата операции:</label>
            <input
              type="date"
              value={operationDate}
              onChange={(e) => setOperationDate(e.target.value)}
              className="w-full p-2 rounded-lg border border-slate-300 mt-1 font-mono"
              required
            />
          </div>

          {/* Сторона заказчика */}
          <div className="bg-sky-50/70 border border-sky-200 rounded-xl p-2.5 space-y-2">
            <div className="font-bold text-sky-950">
              1. Счёт заказчику ({order.total_client_price.toLocaleString('ru-RU')} ₽):
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => setClientMode('receivable')}
                className={`py-1.5 px-2 rounded-lg font-bold border cursor-pointer ${
                  clientMode === 'receivable'
                    ? 'bg-sky-600 text-white border-sky-600'
                    : 'bg-white text-slate-700 border-slate-300'
                }`}
              >
                В дебиторку (ждём оплату)
              </button>
              <button
                type="button"
                onClick={() => setClientMode('paid')}
                className={`py-1.5 px-2 rounded-lg font-bold border cursor-pointer ${
                  clientMode === 'paid'
                    ? 'bg-emerald-600 text-white border-emerald-600'
                    : 'bg-white text-slate-700 border-slate-300'
                }`}
              >
                Уже оплачено на счёт
              </button>
            </div>
            {clientMode === 'paid' && (
              <select
                value={clientWalletId}
                onChange={(e) => setClientWalletId(e.target.value)}
                className="w-full p-2 rounded-lg border border-slate-300 bg-white font-semibold"
                required
              >
                <option value="">Выберите кошелёк зачисления...</option>
                {wallets.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* Сторона перевозчика */}
          <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-2.5 space-y-2">
            <div className="font-bold text-amber-950">
              2. Оплата перевозчику ({order.carrier_freight_price.toLocaleString('ru-RU')} ₽):
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={() => setCarrierMode('paid')}
                className={`py-1.5 px-2 rounded-lg font-bold border cursor-pointer ${
                  carrierMode === 'paid'
                    ? 'bg-amber-600 text-white border-amber-600'
                    : 'bg-white text-slate-700 border-slate-300'
                }`}
              >
                Оплачено
              </button>
              <button
                type="button"
                onClick={() => setCarrierMode('payable')}
                className={`py-1.5 px-2 rounded-lg font-bold border cursor-pointer ${
                  carrierMode === 'payable'
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-white text-slate-700 border-slate-300'
                }`}
              >
                Долг (к оплате)
              </button>
              <button
                type="button"
                onClick={() => setCarrierMode('skip')}
                className={`py-1.5 px-2 rounded-lg font-bold border cursor-pointer ${
                  carrierMode === 'skip'
                    ? 'bg-slate-700 text-white border-slate-700'
                    : 'bg-white text-slate-700 border-slate-300'
                }`}
              >
                Пропустить
              </button>
            </div>
            {carrierMode === 'paid' && (
              <select
                value={carrierWalletId}
                onChange={(e) => setCarrierWalletId(e.target.value)}
                className="w-full p-2 rounded-lg border border-slate-300 bg-white font-semibold"
                required
              >
                <option value="">Выберите кошелёк оплаты перевозчику...</option>
                {wallets.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div>
            <label className="font-bold text-slate-700">Комментарий (необязательно):</label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Напр.: счёт №... от 24.12.2026, оплата за машину"
              className="w-full p-2 rounded-lg border border-slate-300 mt-1"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 bg-slate-200 hover:bg-slate-300 text-slate-800 rounded-xl font-bold cursor-pointer"
            >
              Отмена
            </button>
            <button
              type="submit"
              disabled={isPending || missingClientLink}
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-300 text-white rounded-xl font-black cursor-pointer shadow"
            >
              {isPending ? 'Проводим...' : '✓ Провести по базе'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
