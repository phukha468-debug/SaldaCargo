'use client';

import { useState } from 'react';
import { Money } from '@saldacargo/ui';
import type { FuelBalanceSummary } from '@saldacargo/domain-service';
import type { TripForReview } from './types';

interface FuelUnifiedModalProps {
  fuelBalance: FuelBalanceSummary;
  fleetFuelRub: number;
  trips: TripForReview[];
  onAssigned?: () => void;
  onClose: () => void;
}

export function FuelUnifiedModal({
  fuelBalance,
  fleetFuelRub,
  trips,
  onAssigned,
  onClose,
}: FuelUnifiedModalProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [selectedTripByTx, setSelectedTripByTx] = useState<Record<string, string>>({});
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const effectiveFuelRub =
    Math.round((fleetFuelRub + (fuelBalance.unmatchedBankFuelRub || 0)) * 100) / 100;

  const handleAssign = async (
    txId: string,
    target: 'fuel_cube' | 'fuel_card' | 'trip',
    tripId?: string,
  ) => {
    setBusyId(txId);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/finance/assign-fuel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transaction_id: txId,
          target,
          trip_id: target === 'trip' ? tripId : undefined,
          add_trip_expense: true,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json.error || 'Ошибка привязки');
      } else {
        onAssigned?.();
      }
    } catch {
      setErrorMsg('Ошибка сети при привязке');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl border border-slate-300 shadow-2xl max-w-2xl w-full overflow-hidden text-xs"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Шапка */}
        <div className="px-4 py-2.5 bg-slate-900 text-white flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-base">⛽</span>
            <h3 className="font-black text-sm truncate">Топливо — единая статья (3 потока)</h3>
            <span className="px-2 py-0.5 rounded bg-sky-500/20 border border-sky-400/40 text-sky-200 font-mono font-black tabular-nums shrink-0">
              <Money amount={effectiveFuelRub.toFixed(2)} />
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-lg bg-white/10 hover:bg-white/20 text-white font-bold cursor-pointer shrink-0"
          >
            ✕
          </button>
        </div>

        {/* 3 потока — строго по 1 строке на поток */}
        <div className="p-3.5 space-y-2">
          <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-3 py-2 bg-slate-50/70 flex items-center justify-between gap-2">
              <span className="font-bold text-slate-800 whitespace-nowrap">
                1. Водители в отчётах (рейсы)
              </span>
              <span className="text-slate-500 truncate text-[11px]">
                Кубик {Math.round(fuelBalance.consumedCubeRub).toLocaleString('ru-RU')} ₽ (
                {fuelBalance.consumedCubeLiters} л) · Т-Авто/ТК{' '}
                {Math.round(fuelBalance.consumedCardRub).toLocaleString('ru-RU')} ₽ · Нал{' '}
                {Math.round(fuelBalance.consumedCashRub).toLocaleString('ru-RU')} ₽
              </span>
              <span className="font-mono font-black text-sky-700 tabular-nums whitespace-nowrap">
                <Money amount={fleetFuelRub.toFixed(2)} />
              </span>
            </div>

            <div className="px-3 py-2 flex items-center justify-between gap-2">
              <span className="font-bold text-slate-800 whitespace-nowrap">
                2. Закупка Кубика (касса)
              </span>
              <span className="text-slate-500 truncate text-[11px]">
                Оплачено в пул: {fuelBalance.purchasedCubeLiters} л (по{' '}
                {fuelBalance.cubePricePerLiter} ₽/л) · в экономике учтено выкатанное
              </span>
              <span className="font-mono font-black text-slate-700 tabular-nums whitespace-nowrap">
                <Money amount={fuelBalance.purchasedCubeRub.toFixed(2)} />
              </span>
            </div>

            <div className="px-3 py-2 flex items-center justify-between gap-2">
              <span className="font-bold text-slate-800 whitespace-nowrap">
                3. Карта Т-Авто / ГСМ с Р/С
              </span>
              <span className="text-slate-500 truncate text-[11px]">
                Сверено с рейсами:{' '}
                {Math.round(fuelBalance.matchedBankFuelRub).toLocaleString('ru-RU')} ₽ · Не
                привязано:{' '}
                <b
                  className={
                    fuelBalance.unmatchedBankFuelRub > 0 ? 'text-amber-700' : 'text-emerald-700'
                  }
                >
                  {Math.round(fuelBalance.unmatchedBankFuelRub).toLocaleString('ru-RU')} ₽
                </b>
              </span>
              <span className="font-mono font-black text-slate-700 tabular-nums whitespace-nowrap">
                <Money amount={fuelBalance.purchasedCardRub.toFixed(2)} />
              </span>
            </div>
          </div>

          {errorMsg && (
            <div className="px-3 py-1.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 font-bold text-[11px]">
              {errorMsg}
            </div>
          )}

          {/* Непривязанные списания Т-Авто с Р/С */}
          {fuelBalance.unmatchedBankFuelItems.length > 0 ? (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-black text-amber-800">
                  ⚠️ Непривязанные списания Т-Авто/Р/С ({fuelBalance.unmatchedBankFuelItems.length}{' '}
                  — учтены в «Топливо»):
                </span>
                <span className="text-slate-500">Привяжите к Кубику или к рейсу</span>
              </div>
              <div className="max-h-56 overflow-y-auto divide-y divide-slate-200 border border-amber-200 rounded-xl">
                {fuelBalance.unmatchedBankFuelItems.map((item) => {
                  const isBusy = busyId === item.id;
                  const chosenTripId = selectedTripByTx[item.id] ?? '';
                  return (
                    <div
                      key={item.id}
                      className="px-2.5 py-1.5 bg-amber-50/40 flex items-center justify-between gap-2 text-[11px]"
                    >
                      <div className="flex items-center gap-1.5 min-w-0 flex-1">
                        <span className="font-mono text-slate-500 shrink-0">
                          {item.date.slice(5, 10)}
                        </span>
                        <span
                          className="font-bold text-slate-800 truncate"
                          title={item.description}
                        >
                          {item.description}
                        </span>
                      </div>
                      <span className="font-mono font-black text-rose-600 tabular-nums shrink-0">
                        <Money amount={item.amount.toFixed(2)} />
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleAssign(item.id, 'fuel_cube')}
                          className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-900 text-white font-bold cursor-pointer disabled:opacity-40"
                          title="Отнести на закупку Кубика ДТ"
                        >
                          🛢️ Кубик
                        </button>
                        <select
                          value={chosenTripId}
                          disabled={isBusy}
                          onChange={(e) => {
                            const val = e.target.value;
                            setSelectedTripByTx((prev) => ({ ...prev, [item.id]: val }));
                            if (val) {
                              void handleAssign(item.id, 'trip', val);
                            }
                          }}
                          className="max-w-[140px] px-1.5 py-0.5 rounded border border-slate-300 bg-white text-[11px] font-bold text-slate-700 cursor-pointer"
                          title="Привязать списание к рейсу"
                        >
                          <option value="">🚛 В рейс…</option>
                          {trips.slice(0, 40).map((t) => (
                            <option key={t.id} value={t.id}>
                              №{t.trip_number ?? '?'} ·{' '}
                              {t.asset?.short_name || t.asset?.reg_number || 'Авто'} (
                              {(t.started_at || '').slice(5, 10)})
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold text-[11px]">
              ✓ Все списания Т-Авто и закупки Кубика за период систематизированы и сверены с
              рейсами.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
