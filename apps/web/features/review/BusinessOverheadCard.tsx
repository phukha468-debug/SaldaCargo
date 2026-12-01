'use client';

import { Fragment, useState } from 'react';
import { Money } from '@saldacargo/ui';
import type { ExpenseGroupSummary, FuelBalanceSummary } from '@saldacargo/domain-service';

interface BusinessOverheadCardProps {
  groups: ExpenseGroupSummary[];
  totalOverhead: number;
  fuelBalance?: FuelBalanceSummary | null;
}

const WALLET_BADGE: Record<string, string> = {
  bank: '🏦 Р/С',
  cash: '🔒 Сейф',
  garage: '🔧 Гараж',
  accountable: '👤 Подотчёт',
};

export function BusinessOverheadCard({
  groups,
  totalOverhead,
  fuelBalance,
}: BusinessOverheadCardProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [expandedCode, setExpandedCode] = useState<string | null>(null);

  const hasFuelPoolData =
    fuelBalance &&
    (fuelBalance.purchasedCubeRub > 0 ||
      fuelBalance.purchasedCardRub > 0 ||
      fuelBalance.consumedCubeRub > 0 ||
      fuelBalance.consumedCardRub > 0);

  if (totalOverhead <= 0 && !hasFuelPoolData) {
    return null;
  }

  const groupLabelsPreview =
    groups.length > 0
      ? groups
          .slice(0, 4)
          .map((g) => g.label.split('(')[0]?.trim())
          .join(' · ')
      : 'ФОТ офиса · Налоги · Реклама · Аренда';

  return (
    <div className="bg-white border-2 border-amber-300 rounded-2xl overflow-hidden shadow-2xs text-xs">
      {/* Короткая 1-строчная шапка карточки */}
      <div
        onClick={() => setIsOpen((v) => !v)}
        className="flex items-center justify-between px-3.5 py-2.5 bg-amber-50/70 hover:bg-amber-50 cursor-pointer transition gap-3 select-none"
      >
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <span className="text-base shrink-0">🏢</span>
          <span className="font-black text-slate-900 whitespace-nowrap">
            Сопутствующие расходы бизнеса (вне авто)
          </span>
          <span className="text-slate-500 truncate hidden md:inline">{groupLabelsPreview}</span>
        </div>

        <div className="flex items-center gap-2.5 shrink-0 font-mono tabular-nums">
          {hasFuelPoolData && fuelBalance && (
            <span
              className="hidden lg:inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-amber-200 text-[11px] text-slate-700 font-sans font-semibold"
              title="Топливный баланс за период: оплачено из кассы/банка vs выкатано машинами в рейсах"
            >
              ⛽ Касса ДТ:{' '}
              <b>{Math.round(fuelBalance.totalCashFuelRub).toLocaleString('ru-RU')} ₽</b>
              {' · '}Выкатано авто:{' '}
              <b>{Math.round(fuelBalance.totalConsumedByFleetRub).toLocaleString('ru-RU')} ₽</b>
            </span>
          )}
          <span className="font-black text-rose-600 text-sm">
            −<Money amount={totalOverhead.toFixed(2)} />
          </span>
          <span className="px-2 py-0.5 rounded bg-amber-200/80 text-amber-950 font-sans font-bold text-[11px]">
            {isOpen ? 'Свернуть ▲' : `Карточка (${groups.length}) ▼`}
          </span>
        </div>
      </div>

      {/* Раскрывающаяся таблица в стиле Суточного контроля (строго 1 короткая строка на статью!) */}
      {isOpen && (
        <div className="border-t border-amber-200">
          {groups.length === 0 ? (
            <div className="px-4 py-4 text-center text-slate-500">
              За выбранный период нет проведённых расходов офиса, налогов, рекламы или аренды.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-100/80 text-slate-500 text-left font-bold border-b border-slate-200">
                    <th className="px-2.5 py-1.5 w-[34px] text-center border-r border-slate-200">
                      #
                    </th>
                    <th className="px-3 py-1.5 w-[210px] border-r border-slate-200">Статья</th>
                    <th className="px-3 py-1.5 border-r border-slate-200">Кратко</th>
                    <th className="px-3 py-1.5 w-[124px] text-right border-r border-slate-200">
                      Сумма (−)
                    </th>
                    <th className="px-2.5 py-1.5 w-[86px] text-center">Детали</th>
                  </tr>
                </thead>
                <tbody>
                  {groups.map((grp, idx) => {
                    const isRowOpen = expandedCode === grp.code;
                    return (
                      <Fragment key={grp.code}>
                        <tr
                          onClick={() =>
                            setExpandedCode((prev) => (prev === grp.code ? null : grp.code))
                          }
                          className="border-b border-slate-200/80 hover:bg-indigo-50/40 cursor-pointer transition"
                        >
                          <td className="px-2.5 py-1.5 text-center font-mono text-[11px] text-slate-400 border-r border-slate-100">
                            {idx + 1}
                          </td>
                          <td className="px-3 py-1.5 font-bold text-slate-900 whitespace-nowrap border-r border-slate-100">
                            <span className="mr-1.5">{grp.icon}</span>
                            <span>{grp.label}</span>
                          </td>
                          <td
                            className="px-3 py-1.5 text-slate-700 truncate max-w-[420px] border-r border-slate-100"
                            title={grp.shortSummary}
                          >
                            {grp.shortSummary}
                          </td>
                          <td className="px-3 py-1.5 text-right font-mono tabular-nums font-black text-rose-600 whitespace-nowrap border-r border-slate-100">
                            −<Money amount={grp.amount.toFixed(2)} />
                          </td>
                          <td className="px-2.5 py-1.5 text-center whitespace-nowrap">
                            <span
                              className={`px-1.5 py-0.5 rounded font-bold text-[10px] ${
                                isRowOpen
                                  ? 'bg-indigo-100 text-indigo-800'
                                  : 'bg-slate-100 text-slate-700'
                              }`}
                            >
                              {grp.count} оп. {isRowOpen ? '▲' : '▼'}
                            </span>
                          </td>
                        </tr>

                        {/* Внутренняя карточка операций конкретной статьи */}
                        {isRowOpen && (
                          <tr className="bg-slate-50 border-b border-slate-200">
                            <td colSpan={5} className="p-2.5">
                              <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
                                {grp.items.map((item) => (
                                  <div
                                    key={item.id}
                                    className="px-3 py-1.5 flex items-center justify-between gap-2"
                                  >
                                    <div className="flex items-center gap-2 min-w-0">
                                      <span className="font-mono text-[11px] text-slate-400 shrink-0">
                                        {item.date
                                          ? new Date(item.date).toLocaleDateString('ru-RU', {
                                              day: '2-digit',
                                              month: '2-digit',
                                            })
                                          : '—'}
                                      </span>
                                      <span className="px-1.5 py-0.2 rounded bg-slate-100 border border-slate-200 text-[10px] font-bold text-slate-600 shrink-0">
                                        {WALLET_BADGE[item.walletKind] ?? '🏦 Счёт'}
                                      </span>
                                      <span
                                        className="font-medium text-slate-800 truncate"
                                        title={item.description}
                                      >
                                        {item.description}
                                      </span>
                                    </div>
                                    <span className="font-mono tabular-nums font-bold text-rose-600 shrink-0">
                                      −<Money amount={item.amount.toFixed(2)} />
                                    </span>
                                  </div>
                                ))}
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="bg-slate-100 border-t-2 border-slate-300 font-black">
                    <td
                      colSpan={3}
                      className="px-3 py-1.5 text-right uppercase tracking-wider text-[11px] text-slate-600 border-r border-slate-200"
                    >
                      Итого расходы бизнеса вне авто:
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums text-rose-700 border-r border-slate-200">
                      −<Money amount={totalOverhead.toFixed(2)} />
                    </td>
                    <td className="px-2.5 py-1.5 text-center text-[10px] text-emerald-700">
                      Без дублей
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
