'use client';

import { useMemo, useState } from 'react';
import type { QuickClientOption, QuickOrderBootstrapData } from '@saldacargo/domain-service';
import { cn } from '@saldacargo/ui';

interface QuickOrderCreateSheetProps {
  bootstrap: QuickOrderBootstrapData;
  initialClientId?: string | null;
  onClose: () => void;
  onCreated: () => void;
  onTogglePin: (counterpartyId: string, nextPinned: boolean) => Promise<void>;
}

const MAX_QUICK_CLIENTS = 3;

function getLocalDateStr(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function QuickOrderCreateSheet({
  bootstrap,
  initialClientId,
  onClose,
  onCreated,
  onTogglePin,
}: QuickOrderCreateSheetProps) {
  const preselected = useMemo(
    () =>
      initialClientId ? (bootstrap.allClients.find((c) => c.id === initialClientId) ?? null) : null,
    [bootstrap.allClients, initialClientId],
  );

  const topThreeClients = useMemo(
    () => bootstrap.quickClients.slice(0, MAX_QUICK_CLIENTS),
    [bootstrap.quickClients],
  );

  const privateClientOption = useMemo(
    () => bootstrap.allClients.find((c) => /частн|физ\.?\s*лиц/i.test(c.name)) ?? null,
    [bootstrap.allClients],
  );

  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [clientId, setClientId] = useState<string>(() => preselected?.id ?? '');
  const [clientSearchOpen, setClientSearchOpen] = useState(false);
  const [clientSearch, setClientSearch] = useState('');
  const [newClientName, setNewClientName] = useState('');

  const [presetId, setPresetId] = useState<string | null>(
    () => preselected?.defaults.preset_id ?? null,
  );
  const [forwarderId, setForwarderId] = useState<string | null>(
    () => preselected?.defaults.forwarder_id ?? null,
  );
  const [loadingOrgName, setLoadingOrgName] = useState<string | null>(
    () => preselected?.defaults.loading_org_name ?? null,
  );
  const [loadingCity, setLoadingCity] = useState(
    () => preselected?.defaults.loading_city || bootstrap.locationChips[0]?.city || '',
  );
  const [loadingAddress, setLoadingAddress] = useState(
    () => preselected?.defaults.loading_address ?? '',
  );
  const [unloadingCity, setUnloadingCity] = useState(
    () => preselected?.defaults.unloading_city ?? '',
  );
  const [unloadingAddress, setUnloadingAddress] = useState(
    () => preselected?.defaults.unloading_address ?? '',
  );
  const [activeRouteField, setActiveRouteField] = useState<'loading' | 'unloading' | null>(null);

  const [price, setPrice] = useState(() =>
    preselected && Number(preselected.defaults.price_without_vat) > 0
      ? String(Math.round(Number(preselected.defaults.price_without_vat)))
      : '',
  );
  const [plannedDate, setPlannedDate] = useState(() => getLocalDateStr(0));

  const [driverId, setDriverId] = useState('');
  const [vehicleId, setVehicleId] = useState('');
  const [manualVehicleOpen, setManualVehicleOpen] = useState(false);

  const [detailsOpen, setDetailsOpen] = useState(false);
  const [cargoName, setCargoName] = useState(() => preselected?.defaults.cargo_name ?? '');
  const [weightKg, setWeightKg] = useState(() =>
    preselected?.defaults.weight_gross_kg ? String(preselected.defaults.weight_gross_kg) : '',
  );
  const [docNumber, setDocNumber] = useState('');
  const [notes, setNotes] = useState('');

  const [pinBusyId, setPinBusyId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const selectedClient = useMemo(
    () => bootstrap.allClients.find((c) => c.id === clientId) ?? null,
    [bootstrap.allClients, clientId],
  );

  const filteredClients = useMemo(() => {
    const q = clientSearch.trim().toLowerCase();
    if (!q) return bootstrap.allClients.slice(0, 30);
    return bootstrap.allClients
      .filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          c.short_label.toLowerCase().includes(q) ||
          (c.inn ?? '').includes(q),
      )
      .slice(0, 30);
  }, [bootstrap.allClients, clientSearch]);

  const applyClient = (client: QuickClientOption) => {
    setClientId(client.id);
    setNewClientName('');
    setClientSearchOpen(false);
    const d = client.defaults;
    setPresetId(d.preset_id);
    setForwarderId(d.forwarder_id);
    setLoadingOrgName(d.loading_org_name);
    if (d.loading_city) setLoadingCity(d.loading_city);
    setLoadingAddress(d.loading_address || d.loading_city);
    if (d.unloading_city) setUnloadingCity(d.unloading_city);
    setUnloadingAddress(d.unloading_address || d.unloading_city);
    if (d.cargo_name) setCargoName(d.cargo_name);
    setWeightKg(d.weight_gross_kg ? String(d.weight_gross_kg) : '');
    if (Number(d.price_without_vat) > 0) {
      setPrice(String(Math.round(Number(d.price_without_vat))));
    }
  };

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
      setVehicleId('');
      setManualVehicleOpen(true);
    }
  };

  const handlePinClick = async (cp: QuickClientOption) => {
    setPinBusyId(cp.id);
    try {
      await onTogglePin(cp.id, !cp.is_quick_pinned);
    } finally {
      setPinBusyId(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!clientId && newClientName.trim().length < 2) {
      setError('Выберите клиента или нажмите «+ Другой»');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/admin/quick-orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          idempotency_key: idempotencyKey,
          client_id: clientId || null,
          client_name_new: !clientId && newClientName.trim() ? newClientName.trim() : null,
          forwarder_id: forwarderId,
          preset_id: presetId,
          loading_org_name: loadingOrgName,
          loading_city: loadingCity.trim(),
          loading_address: (loadingAddress || loadingCity).trim(),
          unloading_city: unloadingCity.trim(),
          unloading_address: (unloadingAddress || unloadingCity).trim(),
          planned_loading_at: plannedDate || getLocalDateStr(0),
          cargo_name: cargoName.trim(),
          weight_gross_kg: weightKg ? Number(weightKg) : null,
          price_without_vat: price.trim() || '0.00',
          base_doc_number: docNumber.trim() || null,
          assigned_driver_id: driverId || null,
          assigned_vehicle_id: vehicleId || null,
          notes: notes.trim() || null,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(json.error || 'Не удалось создать заявку');
        setSubmitting(false);
        return;
      }
      onCreated();
    } catch {
      setError('Ошибка сети при сохранении заявки');
      setSubmitting(false);
    }
  };

  const isAssignedReady = Boolean(driverId && vehicleId);
  const selectedVehicle = bootstrap.vehicles.find((v) => v.id === vehicleId) ?? null;

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col justify-end bg-black/50 backdrop-blur-2xs"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="bg-white rounded-t-3xl shadow-2xl max-h-[92svh] flex flex-col max-w-lg w-full mx-auto">
        <div className="pt-2.5 pb-1 flex justify-center shrink-0">
          <div className="w-10 h-1 bg-zinc-200 rounded-full" />
        </div>

        <div className="px-4 pb-3 border-b border-zinc-100 flex items-center justify-between shrink-0">
          <h2 className="font-black text-zinc-900 text-base uppercase tracking-tight">
            ⚡ Новая заявка
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 flex items-center justify-center rounded-full bg-zinc-100 text-zinc-500 text-sm font-bold"
          >
            ✕
          </button>
        </div>

        <form onSubmit={handleSubmit} className="overflow-y-auto flex-1 min-h-0 p-4 space-y-3.5">
          {/* 1. Строго 3 быстрые компании + кнопка «+ Другой» (крупная сетка 2×2) */}
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-2">
              {topThreeClients.map((c) => {
                const active = clientId === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => applyClient(c)}
                    className={cn(
                      'px-3 py-3.5 rounded-2xl text-sm font-black border transition-all flex items-center justify-center gap-1.5 min-w-0',
                      active
                        ? 'bg-zinc-900 text-white border-zinc-900 shadow-sm'
                        : 'bg-zinc-50 text-zinc-800 border-zinc-200 active:bg-zinc-100',
                    )}
                  >
                    {c.is_quick_pinned && <span className="text-xs shrink-0">📌</span>}
                    <span className="truncate">{c.short_label}</span>
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => setClientSearchOpen((v) => !v)}
                className={cn(
                  'px-3 py-3.5 rounded-2xl text-sm font-black border border-dashed transition-all flex items-center justify-center',
                  clientSearchOpen
                    ? 'border-orange-500 text-orange-600 bg-orange-50'
                    : 'border-zinc-300 text-zinc-600 bg-white active:bg-zinc-50',
                )}
              >
                + Другой
              </button>
            </div>

            {selectedClient && !topThreeClients.some((q) => q.id === selectedClient.id) && (
              <div className="text-sm font-bold text-zinc-900 bg-zinc-100 rounded-2xl px-3.5 py-2.5 flex items-center justify-between">
                <span className="truncate">✓ {selectedClient.name}</span>
                <button
                  type="button"
                  disabled={pinBusyId === selectedClient.id}
                  onClick={() => handlePinClick(selectedClient)}
                  className="text-xs font-black text-orange-600 shrink-0 ml-2"
                >
                  📌 Закрепить
                </button>
              </div>
            )}

            {!clientId && newClientName && (
              <div className="text-sm font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-2xl px-3.5 py-2.5 flex items-center justify-between">
                <span className="truncate">+ Новый: {newClientName}</span>
                <button
                  type="button"
                  onClick={() => setNewClientName('')}
                  className="text-emerald-700 font-black ml-2"
                >
                  ✕
                </button>
              </div>
            )}

            {clientSearchOpen && (
              <div className="bg-zinc-50 border border-zinc-200 rounded-2xl p-3 space-y-2.5">
                {privateClientOption && (
                  <button
                    type="button"
                    onClick={() => applyClient(privateClientOption)}
                    className="w-full py-2.5 px-3 bg-white border border-zinc-200 hover:border-zinc-400 rounded-xl text-sm font-black text-zinc-800 text-left flex items-center justify-between"
                  >
                    <span>👤 {privateClientOption.name}</span>
                    <span className="text-xs text-zinc-400">Выбрать →</span>
                  </button>
                )}

                <input
                  type="text"
                  value={clientSearch}
                  onChange={(e) => setClientSearch(e.target.value)}
                  placeholder="Поиск клиента, физлица или ИНН..."
                  className="w-full bg-white border border-zinc-200 rounded-xl px-3.5 py-3 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-zinc-900"
                />

                <div className="max-h-40 overflow-y-auto divide-y divide-zinc-100">
                  {filteredClients.map((c) => (
                    <div key={c.id} className="flex items-center justify-between gap-2 py-2">
                      <button
                        type="button"
                        onClick={() => applyClient(c)}
                        className="text-left text-sm font-bold text-zinc-800 truncate flex-1"
                      >
                        {c.name}
                      </button>
                      <button
                        type="button"
                        disabled={pinBusyId === c.id}
                        onClick={() => handlePinClick(c)}
                        className={cn(
                          'text-xs font-black px-2.5 py-1 rounded-lg shrink-0',
                          c.is_quick_pinned
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-zinc-200/70 text-zinc-500',
                        )}
                      >
                        📌
                      </button>
                    </div>
                  ))}
                </div>

                {clientSearch.trim().length >= 2 && (
                  <button
                    type="button"
                    onClick={() => {
                      setClientId('');
                      setNewClientName(clientSearch.trim());
                      setClientSearchOpen(false);
                    }}
                    className="w-full py-2.5 bg-emerald-600 text-white rounded-xl text-sm font-black"
                  >
                    + Создать «{clientSearch.trim()}»
                  </button>
                )}
              </div>
            )}
          </div>

          {/* 2. Маршрут — крупные поля в 1 строку + быстрые чипы точек */}
          <div className="space-y-2">
            <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
              <input
                type="text"
                value={loadingCity}
                onFocus={() => setActiveRouteField('loading')}
                onChange={(e) => {
                  setLoadingCity(e.target.value);
                  setLoadingAddress(e.target.value);
                }}
                placeholder="Откуда"
                className="w-full bg-zinc-50 border border-zinc-200 rounded-2xl px-3.5 py-3.5 text-base font-bold text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900"
              />
              <span className="text-zinc-400 font-black text-base">→</span>
              <input
                type="text"
                value={unloadingCity}
                onFocus={() => setActiveRouteField('unloading')}
                onChange={(e) => {
                  setUnloadingCity(e.target.value);
                  setUnloadingAddress(e.target.value);
                }}
                placeholder="Куда"
                className="w-full bg-zinc-50 border border-zinc-200 rounded-2xl px-3.5 py-3.5 text-base font-bold text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900"
              />
            </div>

            {activeRouteField && bootstrap.locationChips.length > 0 && (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                {bootstrap.locationChips.map((chip) => (
                  <button
                    key={chip.key}
                    type="button"
                    onClick={() => {
                      if (activeRouteField === 'loading') {
                        setLoadingCity(chip.city);
                        setLoadingAddress(chip.address);
                      } else {
                        setUnloadingCity(chip.city);
                        setUnloadingAddress(chip.address);
                      }
                    }}
                    className="px-3 py-1.5 rounded-xl bg-zinc-100 hover:bg-zinc-200 text-xs font-bold text-zinc-700 whitespace-nowrap shrink-0"
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* 3. Крупные блоки: Сумма + Дата погрузки */}
          <div className="grid grid-cols-2 gap-2">
            <div className="relative">
              <input
                type="text"
                inputMode="decimal"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                placeholder="Сумма"
                className="w-full bg-zinc-50 border border-zinc-200 rounded-2xl pl-3.5 pr-8 py-3.5 text-lg font-black font-mono text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900"
              />
              <span className="absolute right-3.5 top-3.5 text-base font-black text-zinc-400">
                ₽
              </span>
            </div>

            <div className="flex items-stretch gap-1.5 min-w-0">
              <input
                type="date"
                value={plannedDate}
                onChange={(e) => setPlannedDate(e.target.value)}
                className="flex-1 min-w-0 bg-zinc-50 border border-zinc-200 rounded-2xl px-2.5 py-3.5 text-sm font-black text-zinc-900"
              />
              <button
                type="button"
                onClick={() => setPlannedDate(getLocalDateStr(1))}
                className="px-2.5 rounded-2xl bg-zinc-100 active:bg-zinc-200 text-xs font-black text-zinc-700 shrink-0"
                title="Поставить на завтра"
              >
                +1д
              </button>
            </div>
          </div>

          {/* 4. Крупный выбор водителя (авто подставляется само) */}
          <div className="bg-zinc-50 border border-zinc-200 rounded-2xl p-3 space-y-2.5">
            <select
              value={driverId}
              onChange={(e) => handleDriverChange(e.target.value)}
              className="w-full bg-white border border-zinc-200 rounded-xl px-3.5 py-3.5 text-sm font-black text-zinc-900"
            >
              <option value="">👤 Без водителя (в ожидание)</option>
              {bootstrap.drivers.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.active_trip_number ? '🚛 ' : '🟢 '}
                  {d.name}
                  {d.active_trip_number ? ` (#${d.active_trip_number})` : ''}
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

          {/* 5. Спойлер: груз, вес, № заявки, комментарий (без способа оплаты) */}
          <div className="border border-zinc-200/80 rounded-2xl overflow-hidden">
            <button
              type="button"
              onClick={() => setDetailsOpen((v) => !v)}
              className="w-full px-3.5 py-3 bg-zinc-50/70 flex items-center justify-between text-sm font-bold text-zinc-500"
            >
              <span className="truncate">
                {cargoName ? `Груз: ${cargoName}` : 'Груз, № заявки, комментарий'}
              </span>
              <span className="text-xs font-black shrink-0 ml-2">{detailsOpen ? '▴' : '▾'}</span>
            </button>
            {detailsOpen && (
              <div className="p-3 space-y-2.5 bg-white">
                <div className="grid grid-cols-[1fr_104px] gap-2">
                  <input
                    type="text"
                    value={cargoName}
                    onChange={(e) => setCargoName(e.target.value)}
                    placeholder="Наименование груза"
                    className="bg-zinc-50 border border-zinc-200 rounded-xl px-3 py-3 text-sm font-semibold"
                  />
                  <input
                    type="number"
                    value={weightKg}
                    onChange={(e) => setWeightKg(e.target.value)}
                    placeholder="Вес, кг"
                    className="bg-zinc-50 border border-zinc-200 rounded-xl px-3 py-3 text-sm font-semibold"
                  />
                </div>
                <div className="grid grid-cols-[112px_1fr] gap-2">
                  <input
                    type="text"
                    value={docNumber}
                    onChange={(e) => setDocNumber(e.target.value)}
                    placeholder="№ заявки"
                    className="bg-zinc-50 border border-zinc-200 rounded-xl px-3 py-3 text-sm font-semibold"
                  />
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Комментарий"
                    className="bg-zinc-50 border border-zinc-200 rounded-xl px-3 py-3 text-sm font-semibold"
                  />
                </div>
              </div>
            )}
          </div>

          {error && (
            <p className="text-sm font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-2xl px-3.5 py-2.5">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full bg-orange-600 hover:bg-orange-700 active:scale-[0.99] disabled:opacity-50 text-white font-black py-4 rounded-2xl text-base uppercase tracking-wider shadow-sm transition-all"
          >
            {submitting
              ? 'Сохранение...'
              : isAssignedReady
                ? 'Создать и назначить водителя'
                : 'Создать в лист ожидания'}
          </button>
        </form>
      </div>
    </div>
  );
}
