'use client';

import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Money } from '@saldacargo/ui';
import { formatDate, parseMoneyToKopeks, formatKopeksToMoney } from '@saldacargo/shared';
import type {
  CounterpartyPrepaymentSummary,
  PendingClientTripItem,
  PrepaymentsOverviewResult,
  ServiceActRecord,
} from '@saldacargo/domain-service';

type DepositModalState = {
  counterpartyId: string;
  legalEntityId: string;
  amount: string;
  receivedDate: string;
  documentRef: string;
  idempotencyKey: string;
};

type ActModalState = {
  mode: 'create' | 'edit';
  editActId?: string;
  counterpartyId: string;
  legalEntityId: string;
  actNumber: string;
  actDate: string;
  serviceTitle: string;
  quantity: string;
  unit: string;
  vatLabel: string;
  unitPrice: string;
  tripOrderId: string | null;
  manualReceivableId: string | null;
  tripBadge: string | null;
  saveAsPreset: boolean;
  idempotencyKey: string;
};

type CancelModalState = {
  kind: 'act' | 'prepayment';
  id: string;
  label: string;
  reason: string;
};

type CombinedActModalState = {
  counterpartyId: string;
  counterpartyName: string;
  acts: ServiceActRecord[];
  actNumber: string;
  actDate: string;
};

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function formatSignedMoney(kopeks: number): string {
  if (kopeks < 0) return `-${formatKopeksToMoney(Math.abs(kopeks))}`;
  return formatKopeksToMoney(kopeks);
}

function formatRequestError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (/failed to fetch|networkerror|load failed/i.test(msg)) {
    return 'Нет связи с сервером (Failed to fetch). Проверьте интернет или обновите страницу и повторите попытку.';
  }
  return msg;
}

async function parseJsonResponse<T extends { error?: string }>(
  res: Response,
  fallbackError: string,
): Promise<T> {
  const text = await res.text();
  let json: T | null = null;
  if (text) {
    try {
      json = JSON.parse(text) as T;
    } catch {
      // Не-JSON ответ (например, HTML 502/504 от прокси)
    }
  }
  if (!res.ok) {
    throw new Error(json?.error || `${fallbackError} (HTTP ${res.status})`);
  }
  return (json ?? ({} as T)) as T;
}

export function PrepaymentsPanel() {
  const queryClient = useQueryClient();
  const [expandedCps, setExpandedCps] = useState<Record<string, boolean>>({});
  const [detailsOpenCps, setDetailsOpenCps] = useState<Record<string, boolean>>({});
  const [depositModal, setDepositModal] = useState<DepositModalState | null>(null);
  const [actModal, setActModal] = useState<ActModalState | null>(null);
  const [cancelModal, setCancelModal] = useState<CancelModalState | null>(null);
  const [combinedModal, setCombinedModal] = useState<CombinedActModalState | null>(null);
  const [selectedActsByCp, setSelectedActsByCp] = useState<Record<string, string[]>>({});
  const [presetFormCpId, setPresetFormCpId] = useState<string | null>(null);
  const [newPresetTitle, setNewPresetTitle] = useState('');
  const [newPresetPrice, setNewPresetPrice] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const instantIdempKeysRef = useRef<Record<string, string>>({});

  const { data, isLoading, isError } = useQuery<PrepaymentsOverviewResult>({
    queryKey: ['prepayments-overview'],
    queryFn: async () => {
      const res = await fetch('/api/prepayments');
      const json = (await res.json()) as PrepaymentsOverviewResult & { error?: string };
      if (!res.ok) throw new Error(json.error || 'Не удалось загрузить предоплаты');
      return json;
    },
  });

  async function refreshAll() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['prepayments-overview'] }),
      queryClient.invalidateQueries({ queryKey: ['receivables'] }),
      queryClient.invalidateQueries({ queryKey: ['receivables-summary'] }),
    ]);
  }

  function isExpanded(cpId: string, totalCount: number): boolean {
    if (expandedCps[cpId] !== undefined) return Boolean(expandedCps[cpId]);
    return totalCount <= 5;
  }

  function openDepositModal(prefillCpId?: string) {
    const firstCp =
      prefillCpId ||
      data?.summaries[0]?.counterparty_id ||
      data?.available_counterparties[0]?.id ||
      '';
    setErrorMsg(null);
    setDepositModal({
      counterpartyId: firstCp,
      legalEntityId: data?.default_legal_entity?.id || '',
      amount: '',
      receivedDate: todayIso(),
      documentRef: '',
      idempotencyKey: crypto.randomUUID(),
    });
  }

  function openNewActModal(
    summary?: CounterpartyPrepaymentSummary,
    pendingTrip?: PendingClientTripItem,
  ) {
    const cpId =
      summary?.counterparty_id ||
      data?.summaries[0]?.counterparty_id ||
      data?.available_counterparties[0]?.id ||
      '';
    const targetSummary = data?.summaries.find((s) => s.counterparty_id === cpId) ?? summary;
    const firstPreset = !pendingTrip ? targetSummary?.presets[0] : undefined;
    const defaultLe = data?.default_legal_entity;

    setErrorMsg(null);
    setActModal({
      mode: 'create',
      counterpartyId: cpId,
      legalEntityId: defaultLe?.id || '',
      actNumber: data?.next_act_number || '1',
      actDate: pendingTrip?.date || todayIso(),
      serviceTitle:
        pendingTrip?.description ||
        firstPreset?.service_title ||
        'Транспортные услуги по маршруту ',
      quantity: '1',
      unit: firstPreset?.unit || 'Рейс',
      vatLabel: defaultLe?.vat_label || 'Без НДС',
      unitPrice: pendingTrip?.amount || firstPreset?.default_price || '',
      tripOrderId: pendingTrip?.source_kind === 'trip_order' ? pendingTrip.id : null,
      manualReceivableId: pendingTrip?.source_kind === 'manual_receivable' ? pendingTrip.id : null,
      tripBadge: pendingTrip
        ? pendingTrip.trip_number
          ? `Рейс #${pendingTrip.trip_number}`
          : 'Запись из дебиторки'
        : null,
      saveAsPreset: false,
      idempotencyKey: crypto.randomUUID(),
    });
  }

  function openEditActModal(act: ServiceActRecord) {
    setErrorMsg(null);
    setActModal({
      mode: 'edit',
      editActId: act.id,
      counterpartyId: act.counterparty_id,
      legalEntityId: act.legal_entity_id || data?.default_legal_entity?.id || '',
      actNumber: act.act_number,
      actDate: act.act_date,
      serviceTitle: act.service_title,
      quantity: String(act.quantity),
      unit: act.unit,
      vatLabel: act.vat_label,
      unitPrice: act.unit_price,
      tripOrderId: act.trip_order_id,
      manualReceivableId: act.manual_receivable_id,
      tripBadge: act.trip_number ? `Рейс #${act.trip_number}` : null,
      saveAsPreset: false,
      idempotencyKey: crypto.randomUUID(),
    });
  }

  function toggleActSelection(cpId: string, actId: string) {
    setSelectedActsByCp((prev) => {
      const current = prev[cpId] ?? [];
      const exists = current.includes(actId);
      const next = exists ? current.filter((id) => id !== actId) : [...current, actId];
      return { ...prev, [cpId]: next };
    });
  }

  function clearActSelection(cpId: string) {
    setSelectedActsByCp((prev) => ({ ...prev, [cpId]: [] }));
  }

  function openCombinedActModal(summary: CounterpartyPrepaymentSummary) {
    const selectedIds = new Set(selectedActsByCp[summary.counterparty_id] ?? []);
    const chosenActs = summary.acts
      .filter((a) => selectedIds.has(a.id))
      .sort((a, b) => {
        const d = a.act_date.localeCompare(b.act_date);
        if (d !== 0) return d;
        return a.act_number.localeCompare(b.act_number, 'ru', { numeric: true });
      });
    if (chosenActs.length < 2) return;

    const latestDate = chosenActs[chosenActs.length - 1]?.act_date || todayIso();
    const defaultNumber = chosenActs.map((a) => a.act_number).join(', ');
    setErrorMsg(null);
    setCombinedModal({
      counterpartyId: summary.counterparty_id,
      counterpartyName: summary.counterparty_name,
      acts: chosenActs,
      actNumber: defaultNumber,
      actDate: latestDate,
    });
  }

  function handleOpenCombinedPrint(e: React.FormEvent) {
    e.preventDefault();
    if (!combinedModal || combinedModal.acts.length === 0) return;
    const params = new URLSearchParams();
    params.set('ids', combinedModal.acts.map((a) => a.id).join(','));
    if (combinedModal.actNumber.trim()) params.set('actNumber', combinedModal.actNumber.trim());
    if (combinedModal.actDate.trim()) params.set('actDate', combinedModal.actDate.trim());
    window.open(
      `/api/prepayments/acts/print-combined?${params.toString()}`,
      '_blank',
      'noopener,noreferrer',
    );
  }

  // Мгновенный выпуск Акта в 1 клик по правилу «1 рейс = 1 Акт»
  async function handleInstantIssueTripAct(
    summary: CounterpartyPrepaymentSummary,
    trip: PendingClientTripItem,
    suggestedNumber: string,
  ) {
    const lockKey = `instant-${trip.id}`;
    setBusyKey(lockKey);
    setErrorMsg(null);
    const idempotencyKey = instantIdempKeysRef.current[trip.id] ?? crypto.randomUUID();
    instantIdempKeysRef.current[trip.id] = idempotencyKey;
    try {
      const res = await fetch('/api/prepayments/acts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          counterparty_id: summary.counterparty_id,
          legal_entity_id: data?.default_legal_entity?.id || null,
          act_number: suggestedNumber,
          act_date: trip.date,
          service_title: trip.description,
          quantity: 1,
          unit: 'Рейс',
          vat_label: data?.default_legal_entity?.vat_label || 'Без НДС',
          unit_price: trip.amount,
          trip_order_id: trip.source_kind === 'trip_order' ? trip.id : null,
          manual_receivable_id: trip.source_kind === 'manual_receivable' ? trip.id : null,
          idempotency_key: idempotencyKey,
        }),
      });
      const json = await parseJsonResponse<{ act?: ServiceActRecord; error?: string }>(
        res,
        'Не удалось выпустить Акт',
      );
      delete instantIdempKeysRef.current[trip.id];
      await refreshAll();
      if (json.act?.id) {
        window.open(`/api/prepayments/acts/${json.act.id}/print`, '_blank', 'noopener,noreferrer');
      }
    } catch (e: unknown) {
      setErrorMsg(formatRequestError(e));
    } finally {
      setBusyKey(null);
    }
  }

  async function handleSaveDeposit(e: React.FormEvent) {
    e.preventDefault();
    if (!depositModal) return;
    setBusyKey('save-deposit');
    setErrorMsg(null);
    try {
      const cleanAmount = depositModal.amount.replace(/\s+/g, '').replace(',', '.');
      const res = await fetch('/api/prepayments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          counterparty_id: depositModal.counterpartyId,
          legal_entity_id: depositModal.legalEntityId || null,
          amount: cleanAmount,
          received_date: depositModal.receivedDate,
          document_ref: depositModal.documentRef.trim() || null,
          idempotency_key: depositModal.idempotencyKey,
        }),
      });
      await parseJsonResponse<{ error?: string }>(res, 'Ошибка сохранения предоплаты');
      setDepositModal(null);
      await refreshAll();
    } catch (err: unknown) {
      setErrorMsg(formatRequestError(err));
    } finally {
      setBusyKey(null);
    }
  }

  async function handleSaveAct(e: React.FormEvent, openPrintAfter: boolean) {
    e.preventDefault();
    if (!actModal) return;
    setBusyKey('save-act');
    setErrorMsg(null);
    try {
      const cleanPrice = actModal.unitPrice.replace(/\s+/g, '').replace(',', '.');
      const qtyNum = Number(actModal.quantity.replace(',', '.')) || 1;

      if (actModal.mode === 'edit' && actModal.editActId) {
        const res = await fetch(`/api/prepayments/acts/${actModal.editActId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'update',
            act_number: actModal.actNumber.trim(),
            act_date: actModal.actDate,
            service_title: actModal.serviceTitle.trim(),
            quantity: qtyNum,
            unit: actModal.unit.trim() || 'Рейс',
            vat_label: actModal.vatLabel.trim() || 'Без НДС',
            unit_price: cleanPrice,
          }),
        });
        const json = await parseJsonResponse<{ act?: ServiceActRecord; error?: string }>(
          res,
          'Ошибка обновления Акта',
        );
        const updatedId = json.act?.id || actModal.editActId;
        setActModal(null);
        await refreshAll();
        if (openPrintAfter) {
          window.open(`/api/prepayments/acts/${updatedId}/print`, '_blank', 'noopener,noreferrer');
        }
        return;
      }

      const res = await fetch('/api/prepayments/acts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          counterparty_id: actModal.counterpartyId,
          legal_entity_id: actModal.legalEntityId || null,
          act_number: actModal.actNumber.trim(),
          act_date: actModal.actDate,
          service_title: actModal.serviceTitle.trim(),
          quantity: qtyNum,
          unit: actModal.unit.trim() || 'Рейс',
          vat_label: actModal.vatLabel.trim() || 'Без НДС',
          unit_price: cleanPrice,
          trip_order_id: actModal.tripOrderId,
          manual_receivable_id: actModal.manualReceivableId,
          save_as_preset: actModal.saveAsPreset,
          idempotency_key: actModal.idempotencyKey,
        }),
      });
      const json = await parseJsonResponse<{ act?: ServiceActRecord; error?: string }>(
        res,
        'Ошибка выпуска Акта',
      );
      setActModal(null);
      await refreshAll();
      if (openPrintAfter && json.act?.id) {
        window.open(`/api/prepayments/acts/${json.act.id}/print`, '_blank', 'noopener,noreferrer');
      }
    } catch (err: unknown) {
      setErrorMsg(formatRequestError(err));
    } finally {
      setBusyKey(null);
    }
  }

  async function handleConfirmCancel(e: React.FormEvent) {
    e.preventDefault();
    if (!cancelModal) return;
    setBusyKey('confirm-cancel');
    setErrorMsg(null);
    try {
      const url =
        cancelModal.kind === 'act'
          ? `/api/prepayments/acts/${cancelModal.id}`
          : `/api/prepayments/${cancelModal.id}`;
      const body =
        cancelModal.kind === 'act'
          ? { action: 'cancel', cancelled_reason: cancelModal.reason.trim() }
          : { cancelled_reason: cancelModal.reason.trim() };

      const res = await fetch(url, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      await parseJsonResponse<{ error?: string }>(res, 'Ошибка отмены');
      setCancelModal(null);
      await refreshAll();
    } catch (err: unknown) {
      setErrorMsg(formatRequestError(err));
    } finally {
      setBusyKey(null);
    }
  }

  async function handleAddPreset(cpId: string) {
    if (!newPresetTitle.trim() || !newPresetPrice.trim()) return;
    setBusyKey(`add-preset-${cpId}`);
    try {
      const res = await fetch('/api/prepayments/presets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          counterparty_id: cpId,
          service_title: newPresetTitle.trim(),
          unit: 'Рейс',
          default_price: newPresetPrice.replace(/\s+/g, '').replace(',', '.'),
        }),
      });
      if (res.ok) {
        setNewPresetTitle('');
        setNewPresetPrice('');
        setPresetFormCpId(null);
        await queryClient.invalidateQueries({ queryKey: ['prepayments-overview'] });
      }
    } finally {
      setBusyKey(null);
    }
  }

  async function handleDeletePreset(presetId: string) {
    setBusyKey(`del-preset-${presetId}`);
    try {
      const res = await fetch(`/api/prepayments/presets?id=${encodeURIComponent(presetId)}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        await queryClient.invalidateQueries({ queryKey: ['prepayments-overview'] });
      }
    } finally {
      setBusyKey(null);
    }
  }

  if (isLoading) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-6 text-center text-xs text-slate-500 font-semibold">
        Загрузка авансов и реестра актов...
      </div>
    );
  }

  if (isError || !data) {
    return (
      <div className="bg-rose-50 border border-rose-200 rounded-xl p-4 text-xs text-rose-700 font-bold">
        Не удалось загрузить раздел предоплат
      </div>
    );
  }

  const totalRemainingKop = parseMoneyToKopeks(data.totals.total_remaining);
  const baseNextNum = parseInt(data.next_act_number, 10) || 1;

  // Подсчёт превью остатка в модалке Акта
  const activeModalSummary = actModal
    ? data.summaries.find((s) => s.counterparty_id === actModal.counterpartyId)
    : undefined;
  const modalPriceKop = actModal
    ? Math.round(
        parseMoneyToKopeks(actModal.unitPrice.replace(/\s+/g, '').replace(',', '.') || '0') *
          (Number(actModal.quantity.replace(',', '.')) || 1),
      )
    : 0;
  const currentRemKop = activeModalSummary
    ? parseMoneyToKopeks(activeModalSummary.remaining_balance)
    : 0;
  const previewAfterKop = currentRemKop - modalPriceKop;

  return (
    <div className="space-y-3">
      {errorMsg && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl px-3.5 py-2 text-xs text-rose-700 font-semibold flex items-center justify-between gap-2">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-rose-500 hover:text-rose-800 font-bold cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {/* Сводная однострочная панель KPI + главные действия */}
      <div className="bg-white border border-slate-200 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs shadow-xs">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
          <span>
            <span className="text-slate-500">Внесено предоплат:</span>{' '}
            <strong className="text-slate-900 text-sm">
              <Money amount={data.totals.total_prepaid} />
            </strong>
          </span>
          <span className="text-slate-200 hidden sm:inline">|</span>
          <span>
            <span className="text-slate-500">Закрыто актами:</span>{' '}
            <strong className="text-slate-900 text-sm">
              <Money amount={data.totals.total_acts_amount} />
            </strong>{' '}
            <span className="text-slate-400">({data.totals.acts_count} шт.)</span>
          </span>
          <span className="text-slate-200 hidden sm:inline">|</span>
          <span>
            <span className="text-slate-500">Остаток к вычету:</span>{' '}
            <strong
              className={`text-sm ${
                totalRemainingKop < 0
                  ? 'text-rose-600'
                  : totalRemainingKop < 1500000
                    ? 'text-amber-600'
                    : 'text-emerald-600'
              }`}
            >
              <Money amount={data.totals.total_remaining} />
            </strong>
          </span>
        </div>

        <div className="flex items-center gap-2 ml-auto">
          <button
            type="button"
            onClick={() => openDepositModal()}
            className="px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800 font-bold text-xs transition cursor-pointer"
          >
            + Внести предоплату
          </button>
          <button
            type="button"
            onClick={() => openNewActModal()}
            className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs transition cursor-pointer"
          >
            + Акт без рейса
          </button>
        </div>
      </div>

      {/* Пустое состояние */}
      {data.summaries.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl px-4 py-8 text-center space-y-2">
          <p className="text-sm font-bold text-slate-800">Пока нет контрагентов на предоплате</p>
          <p className="text-xs text-slate-500">
            Нажмите «+ Внести предоплату», чтобы зачислить аванс клиента и выпускать закрывающие
            Акты по вычету (1 рейс = 1 Акт или Акт без рейса).
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {data.summaries.map((summary) => {
            const expanded = isExpanded(summary.counterparty_id, data.summaries.length);
            const detailsOpen = Boolean(detailsOpenCps[summary.counterparty_id]);
            const remKop = parseMoneyToKopeks(summary.remaining_balance);
            let runningKop = parseMoneyToKopeks(summary.total_prepaid);

            // Для отображения текущего остатка на каждом акте по хронологии (от старых к новым)
            const chronologicalBalances = new Map<string, string>();
            const ascActs = [...summary.acts].reverse();
            for (const a of ascActs) {
              runningKop -= parseMoneyToKopeks(a.total_amount);
              chronologicalBalances.set(a.id, formatSignedMoney(runningKop));
            }

            return (
              <div
                key={summary.counterparty_id}
                className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs"
              >
                {/* СТРОКА 1: Заголовок контрагента (Dense 1-Line Layout) */}
                <div
                  onClick={() =>
                    setExpandedCps((prev) => ({
                      ...prev,
                      [summary.counterparty_id]: !expanded,
                    }))
                  }
                  className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 cursor-pointer hover:bg-slate-50/70 transition border-b border-slate-100"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="material-symbols-outlined text-slate-400 text-base">
                      {expanded ? 'expand_more' : 'chevron_right'}
                    </span>
                    <span className="inline-flex items-center justify-center px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[11px] font-extrabold shrink-0">
                      ЮЛ
                    </span>
                    <span className="font-extrabold text-sm text-slate-900 truncate">
                      {summary.counterparty_name}
                    </span>
                    {summary.inn && (
                      <span className="text-xs text-slate-400 hidden md:inline shrink-0">
                        ИНН {summary.inn}
                      </span>
                    )}
                    {summary.pending_trips.length > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[11px] font-bold shrink-0">
                        К выпуску актов: {summary.pending_trips.length}
                      </span>
                    )}
                  </div>

                  <div
                    className="flex flex-wrap items-center gap-3 text-xs ml-auto"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <span className="text-slate-500 hidden sm:inline">
                      Аванс:{' '}
                      <strong className="text-slate-800">
                        <Money amount={summary.total_prepaid} />
                      </strong>
                    </span>
                    <span className="text-slate-500 hidden lg:inline">
                      Вычтено:{' '}
                      <strong className="text-slate-800">
                        <Money amount={summary.total_acts_amount} />
                      </strong>{' '}
                      ({summary.acts.length})
                    </span>

                    <div className="flex items-center gap-1.5">
                      <div className="w-20 sm:w-24 h-2 rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            remKop < 0
                              ? 'bg-rose-500'
                              : remKop < 1500000
                                ? 'bg-amber-500'
                                : 'bg-emerald-500'
                          }`}
                          style={{ width: `${summary.used_percent}%` }}
                        />
                      </div>
                      <span className="font-mono text-slate-400">{summary.used_percent}%</span>
                    </div>

                    <span
                      className={`px-2.5 py-1 rounded-lg font-extrabold ${
                        remKop < 0
                          ? 'bg-rose-50 text-rose-700 border border-rose-200'
                          : remKop < 1500000
                            ? 'bg-amber-50 text-amber-800 border border-amber-200'
                            : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      }`}
                    >
                      Остаток: <Money amount={summary.remaining_balance} />
                    </span>

                    <button
                      type="button"
                      onClick={() => openDepositModal(summary.counterparty_id)}
                      className="px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-700 font-bold cursor-pointer"
                      title="Внести новый транш предоплаты"
                    >
                      + Аванс
                    </button>
                    <button
                      type="button"
                      onClick={() => openNewActModal(summary)}
                      className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold cursor-pointer"
                    >
                      + Акт без рейса
                    </button>
                  </div>
                </div>

                {expanded && (
                  <div>
                    {/* Очередь незакрытых рейсов этого клиента (1 рейс = 1 Акт в 1 клик!) */}
                    {summary.pending_trips.length > 0 && (
                      <div className="bg-amber-50/50 border-b border-amber-200/70">
                        <div className="px-4 py-1.5 flex items-center justify-between gap-2 text-[11px] font-bold text-amber-900 border-b border-amber-200/50">
                          <span>
                            Незакрытые рейсы клиента в Дебиторке (правило: 1 рейс = 1 Акт — выпуск и
                            списание в один клик)
                          </span>
                          <span className="text-amber-700 hidden sm:inline">
                            Без задвоения прихода на расчётном счёте
                          </span>
                        </div>
                        <div className="divide-y divide-amber-200/40">
                          {summary.pending_trips.map((trip, idx) => {
                            const suggestedNo = String(baseNextNum + idx);
                            const isIssuing = busyKey === `instant-${trip.id}`;
                            return (
                              <div
                                key={trip.id}
                                className="px-4 py-2 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 text-xs hover:bg-amber-100/40 transition"
                              >
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <span className="font-mono font-bold px-2 py-0.5 rounded bg-white border border-amber-200 text-amber-900 shrink-0">
                                    {trip.trip_number ? `Рейс #${trip.trip_number}` : 'Дебиторка'}
                                  </span>
                                  <span className="font-mono text-slate-500 shrink-0">
                                    {formatDate(trip.date)}
                                  </span>
                                  <span className="font-semibold text-slate-900 truncate">
                                    {trip.description}
                                  </span>
                                  {(trip.driver_name || trip.asset_name) && (
                                    <span className="text-slate-500 hidden md:inline shrink-0">
                                      ·{' '}
                                      {[trip.driver_name, trip.asset_name]
                                        .filter(Boolean)
                                        .join(' · ')}
                                    </span>
                                  )}
                                </div>

                                <div className="flex items-center gap-2 shrink-0 ml-auto">
                                  <span className="font-extrabold text-slate-900">
                                    <Money amount={trip.amount} />
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => openNewActModal(summary, trip)}
                                    className="px-2 py-1 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-semibold cursor-pointer"
                                    title="Открыть шаблон, чтобы изменить формулировку услуги или номер перед выпуском"
                                  >
                                    Шаблон…
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isIssuing}
                                    onClick={() =>
                                      handleInstantIssueTripAct(summary, trip, suggestedNo)
                                    }
                                    className="px-3 py-1 rounded-md bg-amber-600 hover:bg-amber-700 text-white font-bold cursor-pointer disabled:opacity-50"
                                  >
                                    {isIssuing ? 'Выпуск…' : `Выпустить Акт №${suggestedNo}`}
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Реестр выпущенных Актов по вычету (строго 1 строка на Акт) */}
                    {summary.acts.length === 0 ? (
                      <div className="px-4 py-4 text-xs text-slate-400">
                        Выпущенных актов пока нет. Нажмите «+ Акт без рейса» или закройте рейс из
                        очереди выше.
                      </div>
                    ) : (
                      <div>
                        {(() => {
                          const existingActIds = new Set(summary.acts.map((a) => a.id));
                          const selectedIds = (
                            selectedActsByCp[summary.counterparty_id] ?? []
                          ).filter((id) => existingActIds.has(id));
                          if (selectedIds.length === 0) return null;
                          const selectedTotalKop = summary.acts
                            .filter((a) => selectedIds.includes(a.id))
                            .reduce((sum, a) => sum + parseMoneyToKopeks(a.total_amount), 0);
                          return (
                            <div className="px-4 py-1.5 bg-indigo-50/80 border-b border-indigo-200/70 flex flex-wrap items-center justify-between gap-2 text-xs">
                              <div className="flex items-center gap-2 text-indigo-900 font-semibold">
                                <span>
                                  Выбрано актов: <strong>{selectedIds.length}</strong>
                                </span>
                                <span className="text-indigo-300">·</span>
                                <span>
                                  Сумма:{' '}
                                  <strong>
                                    <Money amount={formatSignedMoney(selectedTotalKop)} />
                                  </strong>
                                </span>
                                {selectedIds.length < 2 && (
                                  <span className="text-[11px] text-indigo-600 hidden sm:inline">
                                    (отметьте ещё акт для объединения)
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-2 ml-auto">
                                <button
                                  type="button"
                                  onClick={() => clearActSelection(summary.counterparty_id)}
                                  className="px-2 py-1 rounded-md border border-indigo-200 bg-white hover:bg-indigo-100/60 text-indigo-700 font-semibold cursor-pointer"
                                >
                                  Сбросить
                                </button>
                                <button
                                  type="button"
                                  disabled={selectedIds.length < 2}
                                  onClick={() => openCombinedActModal(summary)}
                                  className="px-3 py-1 rounded-md bg-indigo-600 hover:bg-indigo-700 text-white font-bold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                                >
                                  Объединить в 1 Акт ({selectedIds.length})
                                </button>
                              </div>
                            </div>
                          );
                        })()}

                        <div className="divide-y divide-slate-100">
                          {summary.acts.map((act) => {
                            const afterBal = chronologicalBalances.get(act.id);
                            const isChecked = (
                              selectedActsByCp[summary.counterparty_id] ?? []
                            ).includes(act.id);
                            return (
                              <div
                                key={act.id}
                                className={`px-4 py-2 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 text-xs transition ${
                                  isChecked ? 'bg-indigo-50/50' : 'hover:bg-slate-50'
                                }`}
                              >
                                <div className="flex items-center gap-2.5 min-w-0">
                                  {summary.acts.length >= 2 && (
                                    <input
                                      type="checkbox"
                                      checked={isChecked}
                                      onChange={() =>
                                        toggleActSelection(summary.counterparty_id, act.id)
                                      }
                                      title="Отметить для объединения в сводный Акт"
                                      className="w-3.5 h-3.5 accent-indigo-600 cursor-pointer shrink-0"
                                    />
                                  )}
                                  <span className="font-mono font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-800 shrink-0">
                                    Акт №{act.act_number}
                                  </span>
                                  <span className="font-mono text-slate-500 shrink-0">
                                    {formatDate(act.act_date)}
                                  </span>
                                  <span
                                    className="font-medium text-slate-900 truncate"
                                    title={act.service_title}
                                  >
                                    {act.service_title}
                                  </span>
                                </div>

                                <div className="flex items-center gap-2 shrink-0 ml-auto">
                                  <span className="px-2 py-0.5 rounded border border-slate-200 text-slate-500 hidden md:inline">
                                    {act.trip_number
                                      ? `Рейс #${act.trip_number}`
                                      : act.trip_order_id
                                        ? 'По рейсу'
                                        : 'Без рейса'}
                                  </span>
                                  <span className="font-bold text-slate-900">
                                    −<Money amount={act.total_amount} />
                                  </span>
                                  {afterBal && (
                                    <span className="font-mono text-slate-400 hidden xl:inline w-32 text-right">
                                      ост. <Money amount={afterBal} />
                                    </span>
                                  )}
                                  <a
                                    href={`/api/prepayments/acts/${act.id}/print`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="px-2.5 py-1 rounded-md bg-slate-900 hover:bg-slate-700 text-white font-bold transition"
                                  >
                                    Печать / PDF
                                  </a>
                                  <button
                                    type="button"
                                    onClick={() => openEditActModal(act)}
                                    className="px-2 py-1 rounded-md border border-slate-200 hover:bg-slate-100 text-slate-600 font-semibold cursor-pointer"
                                    title="Изменить переменные поля акта"
                                  >
                                    Изм.
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setCancelModal({
                                        kind: 'act',
                                        id: act.id,
                                        label: `Акт №${act.act_number} на ${act.total_amount} ₽`,
                                        reason: '',
                                      })
                                    }
                                    className="px-2 py-1 rounded-md border border-slate-200 hover:bg-rose-50 hover:text-rose-700 text-slate-400 font-bold cursor-pointer"
                                    title="Отменить акт (вернуть сумму в остаток предоплаты)"
                                  >
                                    ✕
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Спойлер 1 строкой: Транши предоплат и сохранённые шаблоны маршрутов */}
                    <div className="border-t border-slate-100 bg-slate-50/60 px-4 py-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setDetailsOpenCps((prev) => ({
                            ...prev,
                            [summary.counterparty_id]: !detailsOpen,
                          }))
                        }
                        className="text-[11px] font-bold text-slate-500 hover:text-slate-800 flex items-center gap-1 cursor-pointer"
                      >
                        <span>{detailsOpen ? '▾' : '▸'}</span>
                        <span>
                          История пополнений ({summary.prepayments.length}) и шаблоны маршрутов (
                          {summary.presets.length})
                        </span>
                      </button>

                      {detailsOpen && (
                        <div className="mt-2 pb-1.5 grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
                          {/* Транши предоплат */}
                          <div className="bg-white border border-slate-200 rounded-lg p-2.5 space-y-1.5">
                            <div className="font-bold text-slate-700 flex items-center justify-between">
                              <span>Поступившие предоплаты</span>
                              <button
                                type="button"
                                onClick={() => openDepositModal(summary.counterparty_id)}
                                className="text-blue-600 hover:underline cursor-pointer"
                              >
                                + Добавить транш
                              </button>
                            </div>
                            {summary.prepayments.map((p) => (
                              <div
                                key={p.id}
                                className="flex items-center justify-between gap-2 py-1 border-t border-slate-100"
                              >
                                <div className="flex items-center gap-2 truncate">
                                  <span className="font-mono text-slate-500">
                                    {formatDate(p.received_date)}
                                  </span>
                                  <span className="truncate text-slate-700">
                                    {p.document_ref || 'Предоплата'}
                                  </span>
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                  <span className="font-bold text-emerald-700">
                                    +<Money amount={p.amount} />
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setCancelModal({
                                        kind: 'prepayment',
                                        id: p.id,
                                        label: `Предоплата ${p.amount} ₽ от ${formatDate(p.received_date)}`,
                                        reason: '',
                                      })
                                    }
                                    className="text-slate-400 hover:text-rose-600 cursor-pointer"
                                    title="Отменить ошибочную запись предоплаты"
                                  >
                                    ✕
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>

                          {/* Быстрые шаблоны маршрутов */}
                          <div className="bg-white border border-slate-200 rounded-lg p-2.5 space-y-1.5">
                            <div className="font-bold text-slate-700 flex items-center justify-between">
                              <span>Шаблоны услуг (для Акта в 1 клик)</span>
                              <button
                                type="button"
                                onClick={() =>
                                  setPresetFormCpId(
                                    presetFormCpId === summary.counterparty_id
                                      ? null
                                      : summary.counterparty_id,
                                  )
                                }
                                className="text-blue-600 hover:underline cursor-pointer"
                              >
                                + Новый шаблон
                              </button>
                            </div>

                            {presetFormCpId === summary.counterparty_id && (
                              <div className="flex items-center gap-1.5 pt-1">
                                <input
                                  type="text"
                                  value={newPresetTitle}
                                  onChange={(e) => setNewPresetTitle(e.target.value)}
                                  placeholder="Напр.: Транспортные услуги Екб - Шайтанский рудник"
                                  className="flex-1 min-w-0 px-2 py-1 border border-slate-300 rounded text-xs"
                                />
                                <input
                                  type="number"
                                  value={newPresetPrice}
                                  onChange={(e) => setNewPresetPrice(e.target.value)}
                                  placeholder="Сумма ₽"
                                  className="w-24 px-2 py-1 border border-slate-300 rounded text-xs font-mono"
                                />
                                <button
                                  type="button"
                                  disabled={busyKey === `add-preset-${summary.counterparty_id}`}
                                  onClick={() => handleAddPreset(summary.counterparty_id)}
                                  className="px-2.5 py-1 bg-slate-900 text-white rounded font-bold cursor-pointer"
                                >
                                  ОК
                                </button>
                              </div>
                            )}

                            {summary.presets.length === 0 ? (
                              <p className="text-slate-400 text-[11px]">
                                Шаблоны ещё не сохранены — добавьте маршрут или отметьте галочку при
                                выпуске Акта.
                              </p>
                            ) : (
                              summary.presets.map((pr) => (
                                <div
                                  key={pr.id}
                                  className="flex items-center justify-between gap-2 py-1 border-t border-slate-100"
                                >
                                  <span className="truncate text-slate-700">
                                    {pr.service_title}
                                  </span>
                                  <div className="flex items-center gap-2 shrink-0">
                                    <span className="font-mono font-bold text-slate-800">
                                      <Money amount={pr.default_price} />
                                    </span>
                                    <button
                                      type="button"
                                      disabled={busyKey === `del-preset-${pr.id}`}
                                      onClick={() => handleDeletePreset(pr.id)}
                                      className="text-slate-400 hover:text-rose-600 cursor-pointer"
                                      title="Удалить шаблон"
                                    >
                                      ✕
                                    </button>
                                  </div>
                                </div>
                              ))
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* МОДАЛКА 1: Внесение предоплаты */}
      {depositModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveDeposit}
            className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-5 space-y-3 text-xs"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <h2 className="text-sm font-black text-slate-900">Внести предоплату контрагента</h2>
              <button
                type="button"
                onClick={() => setDepositModal(null)}
                className="text-slate-400 hover:text-slate-700 font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            {errorMsg && (
              <div className="bg-rose-50 border border-rose-200 rounded-lg px-3 py-2 text-xs text-rose-700 font-semibold">
                {errorMsg}
              </div>
            )}

            <div>
              <label className="block font-bold text-slate-600 mb-1">Контрагент (Заказчик)</label>
              <select
                required
                value={depositModal.counterpartyId}
                onChange={(e) =>
                  setDepositModal({ ...depositModal, counterpartyId: e.target.value })
                }
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="" disabled>
                  Выберите контрагента...
                </option>
                {data.available_counterparties.map((cp) => (
                  <option key={cp.id} value={cp.id}>
                    {cp.name} {cp.inn ? `(ИНН ${cp.inn})` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block font-bold text-slate-600 mb-1">Сумма предоплаты, ₽</label>
                <input
                  type="number"
                  step="0.01"
                  min="1"
                  required
                  placeholder="102000"
                  value={depositModal.amount}
                  onChange={(e) => setDepositModal({ ...depositModal, amount: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono font-bold"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-600 mb-1">Дата поступления</label>
                <input
                  type="date"
                  required
                  value={depositModal.receivedDate}
                  onChange={(e) =>
                    setDepositModal({ ...depositModal, receivedDate: e.target.value })
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div>
              <label className="block font-bold text-slate-600 mb-1">
                Основание / № выставленного счёта
              </label>
              <input
                type="text"
                placeholder="Напр.: Предоплата по счёту №14"
                value={depositModal.documentRef}
                onChange={(e) => setDepositModal({ ...depositModal, documentRef: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setDepositModal(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 text-slate-600 font-semibold cursor-pointer"
              >
                Отмена
              </button>
              <button
                type="submit"
                disabled={busyKey === 'save-deposit'}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer disabled:opacity-50"
              >
                {busyKey === 'save-deposit' ? 'Сохранение…' : 'Зачислить аванс'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* МОДАЛКА 2: Выпуск или редактирование Акта по шаблону */}
      {actModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={(e) => handleSaveAct(e, true)}
            className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl p-5 space-y-3 text-xs"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-black text-slate-900">
                  {actModal.mode === 'edit'
                    ? `Редактирование Акта №${actModal.actNumber}`
                    : actModal.tripBadge
                      ? 'Выпуск Акта по рейсу (1 рейс = 1 Акт)'
                      : 'Новый Акт без рейса (по шаблону)'}
                </h2>
                {actModal.tripBadge && (
                  <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-mono font-bold">
                    {actModal.tripBadge}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setActModal(null)}
                className="text-slate-400 hover:text-slate-700 font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            {errorMsg && (
              <div className="bg-rose-50 border border-rose-200 rounded-lg px-3 py-2 text-xs text-rose-700 font-semibold">
                {errorMsg}
              </div>
            )}

            {/* Плашка неизменяемой статики шаблона */}
            <div className="bg-slate-100 rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
              <span className="truncate">
                <strong>Статика шаблона (авто):</strong>{' '}
                {data.default_legal_entity?.name || 'Ваша организация'} →{' '}
                {data.available_counterparties.find((c) => c.id === actModal.counterpartyId)
                  ?.name || 'Заказчик'}
              </span>
              <span className="shrink-0 font-semibold">{actModal.vatLabel}</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
              <div className="sm:col-span-5">
                <label className="block font-bold text-slate-600 mb-1">Контрагент</label>
                <select
                  required
                  disabled={actModal.mode === 'edit' || Boolean(actModal.tripOrderId)}
                  value={actModal.counterpartyId}
                  onChange={(e) => setActModal({ ...actModal, counterpartyId: e.target.value })}
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white disabled:bg-slate-100"
                >
                  <option value="" disabled>
                    Выберите контрагента...
                  </option>
                  {data.available_counterparties.map((cp) => (
                    <option key={cp.id} value={cp.id}>
                      {cp.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-3">
                <label className="block font-bold text-slate-600 mb-1">Акт №</label>
                <input
                  type="text"
                  required
                  value={actModal.actNumber}
                  onChange={(e) => setActModal({ ...actModal, actNumber: e.target.value })}
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono font-bold"
                />
              </div>

              <div className="sm:col-span-4">
                <label className="block font-bold text-slate-600 mb-1">Дата Акта</label>
                <input
                  type="date"
                  required
                  value={actModal.actDate}
                  onChange={(e) => setActModal({ ...actModal, actDate: e.target.value })}
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            {/* Выбор из сохранённых шаблонов маршрутов контрагента */}
            {activeModalSummary && activeModalSummary.presets.length > 0 && (
              <div>
                <label className="block font-bold text-slate-600 mb-1">
                  Быстрый выбор сохранённого шаблона маршрута
                </label>
                <select
                  defaultValue=""
                  onChange={(e) => {
                    const chosen = activeModalSummary.presets.find((p) => p.id === e.target.value);
                    if (chosen) {
                      setActModal({
                        ...actModal,
                        serviceTitle: chosen.service_title,
                        unit: chosen.unit,
                        unitPrice: chosen.default_price,
                      });
                    }
                  }}
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-slate-50"
                >
                  <option value="">— Выбрать из шаблонов клиента —</option>
                  {activeModalSummary.presets.map((pr) => (
                    <option key={pr.id} value={pr.id}>
                      {pr.service_title} ({pr.default_price} ₽)
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
              <div className="sm:col-span-6 min-w-0">
                <label className="block font-bold text-slate-600 mb-1">
                  Наименование услуги в Акте (переменная)
                </label>
                <input
                  type="text"
                  required
                  value={actModal.serviceTitle}
                  onChange={(e) => setActModal({ ...actModal, serviceTitle: e.target.value })}
                  placeholder="Транспортные услуги по маршруту ..."
                  className="w-full min-w-0 px-2.5 py-2 border border-slate-300 rounded-lg"
                />
              </div>

              <div className="sm:col-span-3 min-w-0">
                <label className="block font-bold text-slate-600 mb-1">Кол-во / Ед.</label>
                <div className="grid grid-cols-[54px_1fr] gap-1.5">
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    required
                    value={actModal.quantity}
                    onChange={(e) => setActModal({ ...actModal, quantity: e.target.value })}
                    className="w-full min-w-0 px-2 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                  <input
                    type="text"
                    required
                    value={actModal.unit}
                    onChange={(e) => setActModal({ ...actModal, unit: e.target.value })}
                    className="w-full min-w-0 px-2 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="sm:col-span-3 min-w-0">
                <label className="block font-bold text-slate-600 mb-1">Цена за ед., ₽</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  required
                  value={actModal.unitPrice}
                  onChange={(e) => setActModal({ ...actModal, unitPrice: e.target.value })}
                  className="w-full min-w-0 px-2.5 py-2 border border-slate-300 rounded-lg font-mono font-bold"
                />
              </div>
            </div>

            {actModal.mode === 'create' && (
              <label className="inline-flex items-center gap-2 text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={actModal.saveAsPreset}
                  onChange={(e) => setActModal({ ...actModal, saveAsPreset: e.target.checked })}
                  className="accent-slate-900"
                />
                <span>Сохранить эту формулировку и цену в быстрые шаблоны клиента</span>
              </label>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-slate-100">
              <div className="text-slate-600">
                Сумма Акта:{' '}
                <strong className="text-slate-900">
                  <Money amount={formatSignedMoney(modalPriceKop)} />
                </strong>
                {activeModalSummary && actModal.mode === 'create' && (
                  <span className="ml-2">
                    → Остаток после вычета:{' '}
                    <strong className={previewAfterKop < 0 ? 'text-rose-600' : 'text-emerald-700'}>
                      <Money amount={formatSignedMoney(previewAfterKop)} />
                    </strong>
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 ml-auto">
                <button
                  type="button"
                  onClick={() => setActModal(null)}
                  className="px-3 py-2 rounded-lg border border-slate-200 text-slate-600 font-semibold cursor-pointer"
                >
                  Отмена
                </button>
                <button
                  type="button"
                  disabled={busyKey === 'save-act'}
                  onClick={(e) => handleSaveAct(e, false)}
                  className="px-3 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-800 font-bold cursor-pointer disabled:opacity-50"
                >
                  Только сохранить
                </button>
                <button
                  type="submit"
                  disabled={busyKey === 'save-act'}
                  className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-bold cursor-pointer disabled:opacity-50"
                >
                  {busyKey === 'save-act' ? 'Сохранение…' : 'Выпустить и открыть PDF'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* МОДАЛКА 3: Мягкая отмена (Soft-delete с причиной) */}
      {cancelModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmCancel}
            className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-5 space-y-3 text-xs"
          >
            <h2 className="text-sm font-black text-slate-900">Подтверждение отмены</h2>
            {errorMsg && (
              <div className="bg-rose-50 border border-rose-200 rounded-lg px-3 py-2 text-xs text-rose-700 font-semibold">
                {errorMsg}
              </div>
            )}
            <p className="text-slate-600">
              Будет отменено: <strong>{cancelModal.label}</strong>.
              {cancelModal.kind === 'act' &&
                ' Сумма вернётся в остаток предоплаты (а привязанный рейс вернётся в Дебиторку).'}
            </p>
            <div>
              <label className="block font-bold text-slate-600 mb-1">Причина отмены</label>
              <input
                type="text"
                required
                minLength={2}
                placeholder="Напр.: Ошибка в сумме / дубль"
                value={cancelModal.reason}
                onChange={(e) => setCancelModal({ ...cancelModal, reason: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCancelModal(null)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 text-slate-600 font-semibold cursor-pointer"
              >
                Назад
              </button>
              <button
                type="submit"
                disabled={busyKey === 'confirm-cancel'}
                className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold cursor-pointer disabled:opacity-50"
              >
                Отменить запись
              </button>
            </div>
          </form>
        </div>
      )}

      {/* МОДАЛКА 4: Сводная печать нескольких Актов в 1 общий Акт */}
      {combinedModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleOpenCombinedPrint}
            className="bg-white rounded-2xl shadow-2xl w-full max-w-xl p-5 space-y-3 text-xs"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <div>
                <h2 className="text-sm font-black text-slate-900">
                  Объединить акты в 1 документ ({combinedModal.acts.length} шт.)
                </h2>
                <p className="text-[11px] text-slate-500">
                  {combinedModal.counterpartyName} · Исходные акты и остаток аванса не изменяются
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCombinedModal(null)}
                className="text-slate-400 hover:text-slate-700 font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block font-bold text-slate-600 mb-1">Общий Акт №</label>
                <input
                  type="text"
                  required
                  value={combinedModal.actNumber}
                  onChange={(e) =>
                    setCombinedModal({ ...combinedModal, actNumber: e.target.value })
                  }
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono font-bold"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-600 mb-1">Дата сводного Акта</label>
                <input
                  type="date"
                  required
                  value={combinedModal.actDate}
                  onChange={(e) => setCombinedModal({ ...combinedModal, actDate: e.target.value })}
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-56 overflow-y-auto">
              {combinedModal.acts.map((act) => (
                <div
                  key={act.id}
                  className="px-3 py-1.5 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-mono font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 shrink-0">
                      №{act.act_number}
                    </span>
                    <span className="font-mono text-slate-400 shrink-0">
                      {formatDate(act.act_date)}
                    </span>
                    <span className="text-slate-800 truncate" title={act.service_title}>
                      {act.service_title}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-bold text-slate-900">
                      <Money amount={act.total_amount} />
                    </span>
                    {combinedModal.acts.length > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          const nextActs = combinedModal.acts.filter((a) => a.id !== act.id);
                          setCombinedModal({
                            ...combinedModal,
                            acts: nextActs,
                            actNumber: nextActs.map((a) => a.act_number).join(', '),
                          });
                          toggleActSelection(combinedModal.counterpartyId, act.id);
                        }}
                        className="text-slate-400 hover:text-rose-600 cursor-pointer"
                        title="Убрать из сводного Акта"
                      >
                        ✕
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
              <div className="text-slate-600">
                Итого по сводному Акту:{' '}
                <strong className="text-slate-900 text-sm">
                  <Money
                    amount={formatSignedMoney(
                      combinedModal.acts.reduce(
                        (sum, a) => sum + parseMoneyToKopeks(a.total_amount),
                        0,
                      ),
                    )}
                  />
                </strong>
              </div>
              <div className="flex items-center gap-2 ml-auto">
                <button
                  type="button"
                  onClick={() => setCombinedModal(null)}
                  className="px-3 py-2 rounded-lg border border-slate-200 text-slate-600 font-semibold cursor-pointer"
                >
                  Закрыть
                </button>
                <button
                  type="submit"
                  className="px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold cursor-pointer"
                >
                  Печать / PDF сводного Акта
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
