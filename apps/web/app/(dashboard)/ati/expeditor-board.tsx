'use client';

import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { formatPhone } from '@saldacargo/shared';
import { PhoneInput } from '@saldacargo/ui';
import type {
  ExpeditorDocument,
  ExpeditorLegalEntity,
  ExpeditorOrder,
  ExpeditorWallet,
} from '@/app/api/ati-expeditor/route';
import {
  calculateExpeditorMargin,
  calculateVatIncluded,
  mapCounterpartyToCarrierFields,
  mapCounterpartyToClientFields,
  type ExpeditorCounterparty,
} from '@/app/api/ati-expeditor/schemas';
import { ExpeditorPostModal } from './expeditor-post-modal';
import { ExpeditorPrintDocs } from './expeditor-print-docs';

const EXPEDITOR_STAGES: Record<
  number,
  {
    title: string;
    shortTitle: string;
    colorDot: string;
    bgHeader: string;
    borderCol: string;
    btnForward: string;
    btnClass: string;
  }
> = {
  1: {
    title: '1. Заявка клиента (Поиск)',
    shortTitle: '1. Заявка',
    colorDot: 'bg-slate-500',
    bgHeader: 'bg-slate-100',
    borderCol: 'border-slate-300',
    btnForward: 'Назначить перевозчика →',
    btnClass: 'bg-indigo-600 hover:bg-indigo-500 text-white',
  },
  2: {
    title: '2. Перевозчик найден (Оформление)',
    shortTitle: '2. Оформление',
    colorDot: 'bg-sky-500',
    bgHeader: 'bg-sky-50',
    borderCol: 'border-sky-200',
    btnForward: 'На погрузку →',
    btnClass: 'bg-sky-600 hover:bg-sky-500 text-white',
  },
  3: {
    title: '3. Погрузка & В пути',
    shortTitle: '3. В пути',
    colorDot: 'bg-amber-500',
    bgHeader: 'bg-amber-50',
    borderCol: 'border-amber-200',
    btnForward: 'На выгрузку →',
    btnClass: 'bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold',
  },
  4: {
    title: '4. Доставлено & Сдача',
    shortTitle: '4. Доставлено',
    colorDot: 'bg-indigo-600',
    bgHeader: 'bg-indigo-50',
    borderCol: 'border-indigo-200',
    btnForward: 'В расчеты →',
    btnClass: 'bg-indigo-600 hover:bg-indigo-500 text-white',
  },
  5: {
    title: '5. Взаиморасчёты (Оплата)',
    shortTitle: '5. Оплата',
    colorDot: 'bg-purple-600',
    bgHeader: 'bg-purple-50',
    borderCol: 'border-purple-200',
    btnForward: '✓ Закрыть рейс',
    btnClass: 'bg-emerald-600 hover:bg-emerald-500 text-white',
  },
  6: {
    title: '6. Полностью закрыто',
    shortTitle: '6. Закрыто',
    colorDot: 'bg-emerald-600',
    bgHeader: 'bg-emerald-50',
    borderCol: 'border-emerald-200',
    btnForward: '✓ Завершено',
    btnClass: 'bg-slate-300 text-slate-700',
  },
};

export const ExpeditorBoard: React.FC = () => {
  const queryClient = useQueryClient();
  const [selectedOrder, setSelectedOrder] = useState<ExpeditorOrder | null>(null);
  const [isNewModalOpen, setIsNewModalOpen] = useState(false);
  const [printDoc, setPrintDoc] = useState<{
    order: ExpeditorOrder;
    type: 'order' | 'offer';
  } | null>(null);
  const [activeTab, setActiveTab] = useState<'all' | 'individual' | 'legal'>('all');
  const [postedFilter, setPostedFilter] = useState<'all' | 'unposted' | 'posted'>('all');
  const [activeExpeditorStage, setActiveExpeditorStage] = useState<number>(1);
  const [postingOrder, setPostingOrder] = useState<ExpeditorOrder | null>(null);
  const [postError, setPostError] = useState<string | null>(null);

  // Режим редактирования карточки
  const [isEditingOrder, setIsEditingOrder] = useState(false);
  const [editForm, setEditForm] = useState<Partial<ExpeditorOrder>>({});

  // Форма добавления новой заявки (по умолчанию — B2B юрлицо, постоплата)
  const [newClientType, setNewClientType] = useState<'individual' | 'legal'>('legal');
  const [newPaymentScheme, setNewPaymentScheme] = useState<
    'two_stage' | 'full_prepay' | 'full_postpay'
  >('full_postpay');
  const [newLegalEntityId, setNewLegalEntityId] = useState<string>('');
  const [newVatRate, setNewVatRate] = useState<'none' | '5' | '7' | '20'>('none');
  const [newContractNumber, setNewContractNumber] = useState('');
  const [newContractDate, setNewContractDate] = useState('');
  const [newCargoWeightKg, setNewCargoWeightKg] = useState('');
  const [newCargoVolumeM3, setNewCargoVolumeM3] = useState('');
  const [newCargoPlaces, setNewCargoPlaces] = useState('');
  const [newCarrierPaymentMethod, setNewCarrierPaymentMethod] = useState<
    'bank_transfer' | 'card_sbp' | 'cash'
  >('bank_transfer');
  const [newPassengerInCabinDefault] = useState(false);
  const [newOrderNumber, setNewOrderNumber] = useState(
    `№ ${new Date().getDate()}.${new Date().getMonth() + 1} от ${new Date().toLocaleDateString('ru-RU')}`,
  );
  const [newClientId, setNewClientId] = useState<string | null>(null);
  const [newClientSearch, setNewClientSearch] = useState('');
  const [newClientName, setNewClientName] = useState('');
  const [newClientInn, setNewClientInn] = useState('');
  const [newClientKpp, setNewClientKpp] = useState('');
  const [newClientOgrn, setNewClientOgrn] = useState('');
  const [newClientLegalAddress, setNewClientLegalAddress] = useState('');
  const [newClientContact, setNewClientContact] = useState('');
  const [newClientEmail, setNewClientEmail] = useState('');
  const [newClientPhone, setNewClientPhone] = useState('');
  const [newClientPassportSeries, setNewClientPassportSeries] = useState('');
  const [newClientPassportNumber, setNewClientPassportNumber] = useState('');
  const [newClientPassportIssuedBy, setNewClientPassportIssuedBy] = useState('');
  const [newClientPassportIssuedDate, setNewClientPassportIssuedDate] = useState('');
  const [newClientPassportCode, setNewClientPassportCode] = useState('');
  const [newClientRegAddress, setNewClientRegAddress] = useState('');
  const [newPassengerInCabin, setNewPassengerInCabin] = useState(newPassengerInCabinDefault);

  const [newCarrierId, setNewCarrierId] = useState<string | null>(null);
  const [newCarrierSearch, setNewCarrierSearch] = useState('');
  const [newCarrierName, setNewCarrierName] = useState('');
  const [newCarrierInn, setNewCarrierInn] = useState('');
  const [newCarrierOgrnip, setNewCarrierOgrnip] = useState('');
  const [newCarrierRegAddress, setNewCarrierRegAddress] = useState('');
  const [newCarrierContact, setNewCarrierContact] = useState('');
  const [newCarrierEmail, setNewCarrierEmail] = useState('');
  const [newCarrierPhone, setNewCarrierPhone] = useState('');
  const [newCarrierBank, setNewCarrierBank] = useState('');
  const [newCarrierAccount, setNewCarrierAccount] = useState('');
  const [newCarrierBik, setNewCarrierBik] = useState('');
  const [newCarrierCorrAccount, setNewCarrierCorrAccount] = useState('');
  const [newCarrierVehicle, setNewCarrierVehicle] = useState('');
  const [newCarrierRegNumber, setNewCarrierRegNumber] = useState('');
  const [newCarrierDriverName, setNewCarrierDriverName] = useState('');

  const [newPickup, setNewPickup] = useState('');
  const [newDelivery, setNewDelivery] = useState('');
  const [newPickupDateTime, setNewPickupDateTime] = useState('');
  const [newCargo, setNewCargo] = useState('');

  const [newTotalClientPrice, setNewTotalClientPrice] = useState('');
  const [newCarrierFreightPrice, setNewCarrierFreightPrice] = useState('');
  const [newDepositAmount, setNewDepositAmount] = useState('');
  const [newDepositPaid, setNewDepositPaid] = useState(false);
  const [newStage1Amount, setNewStage1Amount] = useState('');
  const [newStage2Amount, setNewStage2Amount] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);

  // Загрузка заявок
  const { data, isLoading } = useQuery<{
    success: boolean;
    orders: ExpeditorOrder[];
    counterparties?: ExpeditorCounterparty[];
    legal_entities?: ExpeditorLegalEntity[];
    wallets?: ExpeditorWallet[];
    storage_stats?: {
      total_orders: number;
      max_orders: number;
      purge_threshold: number;
      purge_batch: number;
      is_near_limit: boolean;
    };
  }>({
    queryKey: ['ati-expeditor-orders'],
    queryFn: async () => {
      const res = await fetch('/api/ati-expeditor');
      if (!res.ok) throw new Error('Ошибка загрузки экспедиторских заявок');
      return res.json();
    },
    staleTime: 15000,
  });

  // Мутация ручной очистки старых завершенных заявок
  const purgeOldOrdersMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch('/api/ati-expeditor/purge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ batch_size: 150 }),
      });
      if (!res.ok) throw new Error('Ошибка очистки архива');
      return res.json();
    },
    onSuccess: (resData) => {
      queryClient.invalidateQueries({ queryKey: ['ati-expeditor-orders'] });
      alert(resData.message || 'Очистка успешно выполнена');
    },
    onError: (err: Error) => {
      alert(err.message);
    },
  });

  // Мутация смены этапа
  const updateStageMutation = useMutation({
    mutationFn: async ({ id, stage }: { id: string; stage: number }) => {
      const res = await fetch(`/api/ati-expeditor/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stage }),
      });
      if (!res.ok) throw new Error('Ошибка обновления этапа');
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['ati-expeditor-orders'] });
    },
  });

  // Мутация обновления статусов оплаты
  const updatePaymentStatusMutation = useMutation({
    mutationFn: async ({ id, fields }: { id: string; fields: Partial<ExpeditorOrder> }) => {
      const res = await fetch(`/api/ati-expeditor/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(fields),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || 'Ошибка обновления');
      return json;
    },
    onSuccess: (updatedData) => {
      queryClient.invalidateQueries({ queryKey: ['ati-expeditor-orders'] });
      if (selectedOrder && updatedData?.order) {
        setSelectedOrder(updatedData.order);
      }
    },
  });

  // Мутация добавления документа в папку
  const addDocumentMutation = useMutation({
    mutationFn: async ({
      id,
      category,
      name,
    }: {
      id: string;
      category: ExpeditorDocument['category'];
      name: string;
    }) => {
      const currentDocs = selectedOrder?.documents || [];
      const newDoc: ExpeditorDocument = {
        id: `doc-${Date.now()}`,
        category,
        name,
        created_at: new Date().toISOString(),
      };
      const res = await fetch(`/api/ati-expeditor/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ documents: [...currentDocs, newDoc] }),
      });
      if (!res.ok) throw new Error('Ошибка добавления документа');
      return res.json();
    },
    onSuccess: (updatedData) => {
      queryClient.invalidateQueries({ queryKey: ['ati-expeditor-orders'] });
      if (selectedOrder && updatedData?.order) {
        setSelectedOrder(updatedData.order);
      }
    },
  });

  // Создание заявки
  const createOrderMutation = useMutation({
    mutationFn: async (payload: Record<string, unknown>) => {
      const res = await fetch('/api/ati-expeditor', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || 'Ошибка создания заявки');
      return json;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['ati-expeditor-orders'] });
      setCreateError(null);
      setIsNewModalOpen(false);
    },
    onError: (err: Error) => {
      setCreateError(err.message);
    },
  });

  // Проводка рейса по финансовой базе (дебиторка / приход + расход перевозчику)
  const postToLedgerMutation = useMutation({
    mutationFn: async ({
      id,
      payload,
    }: {
      id: string;
      payload: {
        operation_date: string;
        client_mode: 'receivable' | 'paid';
        client_wallet_id: string | null;
        carrier_mode: 'paid' | 'payable' | 'skip';
        carrier_wallet_id: string | null;
        notes: string;
      };
    }) => {
      const res = await fetch(`/api/ati-expeditor/${id}/post-to-ledger`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || 'Ошибка проводки по базе');
      return json;
    },
    onSuccess: (resData) => {
      queryClient.invalidateQueries({ queryKey: ['ati-expeditor-orders'] });
      if (selectedOrder && resData?.order?.id === selectedOrder.id) {
        setSelectedOrder(resData.order);
      }
      setPostError(null);
      setPostingOrder(null);
    },
    onError: (err: Error) => {
      setPostError(err.message);
    },
  });

  // Отмена проводки по базе
  const unpostMutation = useMutation({
    mutationFn: async ({ id, reason }: { id: string; reason?: string }) => {
      const res = await fetch(`/api/ati-expeditor/${id}/unpost`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || 'Ошибка отмены проводки');
      return json;
    },
    onSuccess: (resData) => {
      queryClient.invalidateQueries({ queryKey: ['ati-expeditor-orders'] });
      if (selectedOrder && resData?.order?.id === selectedOrder.id) {
        setSelectedOrder(resData.order);
      }
    },
    onError: (err: Error) => {
      alert(err.message);
    },
  });

  const orders = data?.orders || [];
  const counterparties = data?.counterparties || [];
  const legalEntities = data?.legal_entities || [];
  const wallets = data?.wallets || [];

  const filterCounterparties = (query: string, preferSuppliers = false) => {
    const q = query.trim().toLowerCase();
    const list = q
      ? counterparties.filter(
          (cp) =>
            cp.name.toLowerCase().includes(q) ||
            (cp.inn || '').toLowerCase().includes(q) ||
            (cp.phone || '').toLowerCase().includes(q),
        )
      : counterparties;
    if (!preferSuppliers) return list;
    return [...list].sort((a, b) => {
      const aSup = a.type === 'supplier' ? 0 : 1;
      const bSup = b.type === 'supplier' ? 0 : 1;
      if (aSup !== bSup) return aSup - bSup;
      return a.name.localeCompare(b.name, 'ru');
    });
  };

  const applyClientTypeChange = (nextType: 'individual' | 'legal') => {
    setNewClientType(nextType);
    if (nextType === 'legal') {
      setNewPaymentScheme('full_postpay');
      setNewPassengerInCabin(false);
      setNewDepositPaid(false);
      setNewDepositAmount('');
      setNewStage1Amount('');
      setNewStage2Amount('');
      if (newCargo === 'Личные (домашние) вещи, бытовой инвентарь') {
        setNewCargo('');
      }
    } else {
      setNewPaymentScheme('two_stage');
      if (!newCargo) {
        setNewCargo('Личные (домашние) вещи, бытовой инвентарь');
      }
    }
  };

  const handleSelectClientFromCrm = (cpId: string) => {
    if (!cpId) {
      setNewClientId(null);
      return;
    }
    const cp = counterparties.find((c) => c.id === cpId);
    if (!cp) return;
    const mapped = mapCounterpartyToClientFields(cp);
    setNewClientId(mapped.client_id);
    setNewClientName(mapped.client_name);
    setNewClientInn(mapped.client_inn);
    setNewClientKpp(mapped.client_kpp);
    setNewClientOgrn(mapped.client_ogrn);
    setNewClientLegalAddress(mapped.client_legal_address);
    setNewClientContact(mapped.client_contact);
    setNewClientPhone(mapped.client_phone);
    setNewClientEmail(mapped.client_email);
    if (cp.is_legal_entity || cp.inn) {
      applyClientTypeChange('legal');
    }
  };

  const handleSelectCarrierFromCrm = (cpId: string) => {
    if (!cpId) {
      setNewCarrierId(null);
      return;
    }
    const cp = counterparties.find((c) => c.id === cpId);
    if (!cp) return;
    const mapped = mapCounterpartyToCarrierFields(cp);
    setNewCarrierId(mapped.carrier_id);
    setNewCarrierName(mapped.carrier_name);
    setNewCarrierInn(mapped.carrier_inn);
    setNewCarrierOgrnip(mapped.carrier_ogrnip);
    setNewCarrierRegAddress(mapped.carrier_reg_address);
    setNewCarrierContact(mapped.carrier_contact);
    setNewCarrierPhone(mapped.carrier_phone);
    setNewCarrierEmail(mapped.carrier_email);
    setNewCarrierBank(mapped.carrier_bank);
    setNewCarrierAccount(mapped.carrier_account);
    setNewCarrierBik(mapped.carrier_bik);
    setNewCarrierCorrAccount(mapped.carrier_corr_account);
  };

  const filteredClientsForPicker = filterCounterparties(newClientSearch, false);
  const filteredCarriersForPicker = filterCounterparties(newCarrierSearch, true);
  const filteredOrders = orders.filter((o) => {
    if (activeTab !== 'all' && o.client_type !== activeTab) return false;
    if (postedFilter === 'posted' && !o.posted_at) return false;
    if (postedFilter === 'unposted' && Boolean(o.posted_at)) return false;
    return true;
  });

  // Сводные финпоказатели
  const totalClientFreight = orders.reduce((sum, o) => sum + (o.total_client_price || 0), 0);
  const totalCarrierFreight = orders.reduce((sum, o) => sum + (o.carrier_freight_price || 0), 0);
  const totalMargin = totalClientFreight - totalCarrierFreight;

  const ordersByStage: Record<number, ExpeditorOrder[]> = {
    1: [],
    2: [],
    3: [],
    4: [],
    5: [],
    6: [],
  };

  for (const ord of filteredOrders) {
    const st = ord.stage >= 1 && ord.stage <= 6 ? ord.stage : 1;
    ordersByStage[st]?.push(ord);
  }

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);

    // Автоматически формируем полную строку паспорта для физлица
    let fullPassport = '';
    if (newClientType === 'individual' && newClientPassportSeries && newClientPassportNumber) {
      fullPassport = `Паспорт РФ: серия ${newClientPassportSeries} № ${newClientPassportNumber}, выдан ${newClientPassportIssuedBy} ${newClientPassportIssuedDate}, код подр. ${newClientPassportCode}. Зарег.: ${newClientRegAddress}`;
    }

    createOrderMutation.mutate({
      idempotency_key: crypto.randomUUID(),
      legal_entity_id: newLegalEntityId || legalEntities[0]?.id || null,
      order_number: newOrderNumber,
      client_type: newClientType,
      client_id: newClientId || null,
      contract_number: newContractNumber.trim(),
      contract_date: newContractDate || null,
      vat_rate: newVatRate,
      vat_amount: calculateVatIncluded(newTotalClientPrice, newVatRate),
      cargo_weight_kg: newCargoWeightKg ? Number(newCargoWeightKg) : null,
      cargo_volume_m3: newCargoVolumeM3 ? Number(newCargoVolumeM3) : null,
      cargo_places: newCargoPlaces ? Number(newCargoPlaces) : null,
      carrier_payment_method: newCarrierPaymentMethod,
      client_name: newClientName.trim() || 'Заказчик',
      client_inn: newClientInn.trim(),
      client_kpp: newClientKpp.trim(),
      client_ogrn: newClientOgrn.trim(),
      client_legal_address: newClientLegalAddress.trim(),
      client_contact: newClientContact.trim(),
      client_email: newClientEmail.trim(),
      client_phone: newClientPhone,
      client_passport: fullPassport,
      client_passport_series: newClientType === 'individual' ? newClientPassportSeries : '',
      client_passport_number: newClientType === 'individual' ? newClientPassportNumber : '',
      client_passport_issued_by: newClientType === 'individual' ? newClientPassportIssuedBy : '',
      client_passport_issued_date:
        newClientType === 'individual' ? newClientPassportIssuedDate : '',
      client_passport_code: newClientType === 'individual' ? newClientPassportCode : '',
      client_reg_address: newClientType === 'individual' ? newClientRegAddress : '',
      passenger_in_cabin: newClientType === 'individual' ? newPassengerInCabin : false,

      carrier_id: newCarrierId || null,
      carrier_name: newCarrierName.trim(),
      carrier_inn: newCarrierInn.trim(),
      carrier_ogrnip: newCarrierOgrnip.trim(),
      carrier_reg_address: newCarrierRegAddress.trim(),
      carrier_contact: newCarrierContact.trim(),
      carrier_email: newCarrierEmail.trim(),
      carrier_phone: newCarrierPhone,
      carrier_bank: newCarrierBank.trim(),
      carrier_account: newCarrierAccount.trim(),
      carrier_bik: newCarrierBik.trim(),
      carrier_corr_account: newCarrierCorrAccount.trim(),
      carrier_vehicle: newCarrierVehicle.trim(),
      carrier_reg_number: newCarrierRegNumber.trim(),
      carrier_driver_name: newCarrierDriverName.trim(),

      pickup_address: newPickup,
      delivery_address: newDelivery,
      pickup_date_time: newPickupDateTime,
      cargo_description: newCargo,

      total_client_price: Number(newTotalClientPrice) || 0,
      carrier_freight_price: Number(newCarrierFreightPrice) || 0,
      payment_scheme: newPaymentScheme,
      deposit_amount: newPaymentScheme === 'two_stage' ? Number(newDepositAmount) || 0 : 0,
      deposit_paid: newPaymentScheme === 'two_stage' ? newDepositPaid : false,
      stage1_amount: newPaymentScheme === 'two_stage' ? Number(newStage1Amount) || 0 : 0,
      stage2_amount: newPaymentScheme === 'two_stage' ? Number(newStage2Amount) || 0 : 0,
    });
  };

  return (
    <div className="space-y-3">
      {/* ── ФИНАНСОВЫЙ ИНФО-БАННЕР ЭКСПЕДИТОРА ───────────────────────────── */}
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white rounded-2xl p-4 shadow-md border border-indigo-900/40 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-xl bg-indigo-500/20 border border-indigo-400/30 flex items-center justify-center text-2xl shadow-inner">
            📦
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-black tracking-tight text-white uppercase font-sans">
                ЭКСПЕДИТОРСКИЕ РЕЙСЫ
              </h2>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-500/30 text-indigo-200 border border-indigo-400/30">
                Сторонние перевозчики
              </span>
            </div>
            <p className="text-xs text-slate-300 mt-0.5">
              Организация перевозок: поиск грузов, привлечение перевозчиков, контроль документов и
              расчётов.
            </p>
          </div>
        </div>

        {/* Метрики маржинальности и индикатор лимита */}
        <div className="flex items-center gap-3 flex-wrap">
          {/* Индикатор лимита бесплатного тарифа (500 рейсов / авто-очистка при 450) */}
          <div className="bg-slate-800/80 px-3 py-1.5 rounded-xl border border-slate-700 text-right">
            <div className="flex items-center gap-1.5 justify-end">
              <span
                className={`w-2 h-2 rounded-full ${orders.length >= 450 ? 'bg-rose-500 animate-pulse' : orders.length >= 400 ? 'bg-amber-400' : 'bg-emerald-400'}`}
              />
              <span className="text-[10px] text-slate-300 font-bold uppercase tracking-wider">
                Лимит: {orders.length} / 500
              </span>
            </div>
            <div className="text-[10px] text-slate-400 font-medium">
              {orders.length >= 450 ? (
                <span className="text-rose-300 font-bold">Авто-ротация активна</span>
              ) : (
                'Авто-очистка при 450'
              )}
            </div>
          </div>

          <div className="bg-white/10 backdrop-blur-xs px-3 py-2 rounded-xl border border-white/10 text-right">
            <div className="text-[10px] text-slate-300 font-bold uppercase tracking-wider">
              Выручка от клиентов
            </div>
            <div className="text-sm font-black font-mono text-emerald-300">
              {totalClientFreight.toLocaleString('ru-RU')} ₽
            </div>
          </div>

          <div className="bg-white/10 backdrop-blur-xs px-3 py-2 rounded-xl border border-white/10 text-right">
            <div className="text-[10px] text-slate-300 font-bold uppercase tracking-wider">
              Ставка перевозчикам
            </div>
            <div className="text-sm font-black font-mono text-amber-300">
              {totalCarrierFreight.toLocaleString('ru-RU')} ₽
            </div>
          </div>

          <div className="bg-indigo-600/40 border border-indigo-400/40 px-3.5 py-2 rounded-xl text-right shadow-sm">
            <div className="text-[10px] text-indigo-200 font-bold uppercase tracking-wider">
              Экспедиторская маржа
            </div>
            <div className="text-sm font-black font-mono text-white">
              +{totalMargin.toLocaleString('ru-RU')} ₽
            </div>
          </div>

          {/* Кнопка ручной очистки архива старых завершённых заявок */}
          {orders.some((o) => o.stage === 6 || o.is_cancelled) && (
            <button
              onClick={() => {
                if (
                  confirm(
                    'Очистить до 150 самых старых закрытых/отмененных заявок для освобождения памяти? Активные рейсы не затрагиваются.',
                  )
                ) {
                  purgeOldOrdersMutation.mutate();
                }
              }}
              disabled={purgeOldOrdersMutation.isPending}
              className="px-2.5 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white text-xs font-bold rounded-xl border border-slate-700 cursor-pointer transition flex items-center gap-1"
              title="Удалить закрытые рейсы для освобождения лимита"
            >
              <span>🧹</span>
              <span>Очистить архив</span>
            </button>
          )}

          <button
            onClick={() => setIsNewModalOpen(true)}
            className="px-4 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white font-black text-xs rounded-xl shadow cursor-pointer transition active:scale-95 flex items-center gap-1.5"
          >
            <span>+</span>
            <span>Новый рейс экспедитора</span>
          </button>
        </div>
      </div>

      {/* ── ФИЛЬТРЫ ПО ТИПУ КЛИЕНТА (ФИЗЛИЦО / ЮРЛИЦО) ──────────────────── */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center bg-slate-200/80 rounded-xl p-1 text-xs font-bold border border-slate-300/80">
          <button
            onClick={() => setActiveTab('all')}
            className={`px-3 py-1 rounded-lg transition-all ${
              activeTab === 'all'
                ? 'bg-white text-slate-900 shadow-xs font-black'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Все заказчики ({orders.length})
          </button>
          <button
            onClick={() => setActiveTab('individual')}
            className={`px-3 py-1 rounded-lg transition-all ${
              activeTab === 'individual'
                ? 'bg-white text-sky-800 shadow-xs font-black'
                : 'text-sky-700 hover:text-sky-900'
            }`}
          >
            👤 Физлица ({orders.filter((o) => o.client_type === 'individual').length})
          </button>
          <button
            onClick={() => setActiveTab('legal')}
            className={`px-3 py-1 rounded-lg transition-all ${
              activeTab === 'legal'
                ? 'bg-white text-indigo-800 shadow-xs font-black'
                : 'text-indigo-700 hover:text-indigo-900'
            }`}
          >
            🏢 Юрлица / B2B ({orders.filter((o) => o.client_type === 'legal').length})
          </button>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center bg-slate-200/80 rounded-xl p-1 text-xs font-bold border border-slate-300/80">
            <button
              onClick={() => setPostedFilter('all')}
              className={`px-2.5 py-1 rounded-lg transition-all cursor-pointer ${
                postedFilter === 'all'
                  ? 'bg-white text-slate-900 shadow-xs font-black'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Все
            </button>
            <button
              onClick={() => setPostedFilter('unposted')}
              className={`px-2.5 py-1 rounded-lg transition-all cursor-pointer ${
                postedFilter === 'unposted'
                  ? 'bg-white text-amber-800 shadow-xs font-black'
                  : 'text-amber-700 hover:text-amber-900'
              }`}
            >
              Не проведено ({orders.filter((o) => !o.posted_at).length})
            </button>
            <button
              onClick={() => setPostedFilter('posted')}
              className={`px-2.5 py-1 rounded-lg transition-all cursor-pointer ${
                postedFilter === 'posted'
                  ? 'bg-white text-emerald-800 shadow-xs font-black'
                  : 'text-emerald-700 hover:text-emerald-900'
              }`}
            >
              В базе ({orders.filter((o) => Boolean(o.posted_at)).length})
            </button>
          </div>
        </div>
      </div>

      {/* ── ПАПКИ ЭТАПОВ (ВАРИАНТ 1 · СБЕР / SAAS) + 1-СТРОЧНЫЕ КАРТОЧКИ ── */}
      {isLoading ? (
        <div className="p-10 text-center text-slate-400 font-bold bg-white rounded-xl border border-slate-200 text-xs">
          Загрузка экспедиторских рейсов...
        </div>
      ) : (
        <div className="space-y-3">
          {/* 6 карточек-папок */}
          <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2.5">
            {[1, 2, 3, 4, 5, 6].map((stageNum) => {
              const cfg = EXPEDITOR_STAGES[stageNum];
              if (!cfg) return null;
              const colOrders = ordersByStage[stageNum] || [];
              const isActive = activeExpeditorStage === stageNum;
              const stageIcons: Record<number, string> = {
                1: '📥',
                2: '📋',
                3: '🚛',
                4: '📦',
                5: '💳',
                6: '🗄️',
              };

              return (
                <button
                  key={stageNum}
                  type="button"
                  onClick={() => setActiveExpeditorStage(stageNum)}
                  className={`text-left rounded-xl px-3.5 py-2.5 border transition-all cursor-pointer flex flex-col gap-1.5 ${
                    isActive
                      ? 'border-emerald-600 bg-emerald-50 shadow-sm ring-1 ring-emerald-600/20'
                      : 'border-slate-200 bg-white hover:border-slate-300 hover:-translate-y-0.5'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`text-[12.5px] font-bold truncate ${
                        isActive ? 'text-emerald-900' : 'text-slate-800'
                      }`}
                      title={cfg.title}
                    >
                      {stageIcons[stageNum] || '📁'} {cfg.shortTitle}
                    </span>
                    <span
                      className={`text-[11.5px] font-extrabold px-2 py-0.5 rounded-full tabular-nums shrink-0 ${
                        isActive ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {colOrders.length}
                    </span>
                  </div>
                  <div
                    className={`text-[11px] truncate ${
                      isActive ? 'text-emerald-700/80' : 'text-slate-500'
                    }`}
                  >
                    {cfg.title}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Заголовок активной папки */}
          {(() => {
            const cfg = EXPEDITOR_STAGES[activeExpeditorStage] || EXPEDITOR_STAGES[1]!;
            const colOrders = ordersByStage[activeExpeditorStage] || [];
            return (
              <div className="space-y-2">
                <div className="text-[13px] font-bold text-slate-700 px-1 flex items-center gap-2">
                  <span>{cfg.title}</span>
                  <span className="text-[11.5px] font-medium text-slate-500">
                    ({colOrders.length})
                  </span>
                </div>

                {colOrders.length === 0 ? (
                  <div className="bg-white rounded-xl border border-dashed border-slate-300 p-10 text-center text-xs font-semibold text-slate-500">
                    В папке «{cfg.shortTitle}» пока нет экспедиторских рейсов
                  </div>
                ) : (
                  <div className="flex flex-col gap-1.5">
                    {colOrders.map((order) => {
                      const margin =
                        (order.total_client_price || 0) - (order.carrier_freight_price || 0);
                      const routeFrom = order.pickup_route_title || order.pickup_address || '—';
                      const routeTo = order.delivery_route_title || order.delivery_address || '—';

                      return (
                        <div
                          key={order.id}
                          onClick={() => setSelectedOrder(order)}
                          className="bg-white border border-slate-200 hover:border-emerald-500 hover:shadow-xs rounded-xl px-3.5 py-2.5 flex items-center gap-3 cursor-pointer transition-all"
                        >
                          {/* Номер */}
                          <div className="font-mono text-[12.5px] font-extrabold text-slate-900 min-w-[78px] shrink-0">
                            {order.order_number.split(' ')[0] || order.order_number}
                          </div>

                          {/* Тип клиента */}
                          <span
                            className={`text-[10.5px] font-bold px-2 py-0.5 rounded-md border shrink-0 ${
                              order.client_type === 'individual'
                                ? 'bg-sky-50 text-sky-800 border-sky-200'
                                : 'bg-indigo-50 text-indigo-800 border-indigo-200'
                            }`}
                          >
                            {order.client_type === 'individual' ? '👤 Физлицо' : '🏢 B2B'}
                          </span>

                          {/* Заказчик */}
                          <div
                            className="text-[12.5px] font-bold text-slate-900 min-w-[140px] max-w-[190px] truncate shrink-0"
                            title={order.client_name}
                          >
                            {order.client_name}
                          </div>

                          {/* Маршрут */}
                          <div
                            className="text-[12.5px] text-slate-700 flex-1 min-w-[160px] truncate"
                            title={`${routeFrom} → ${routeTo}`}
                          >
                            {routeFrom} <span className="text-slate-400">➔</span> {routeTo}
                          </div>

                          {/* Перевозчик */}
                          <div className="text-[12px] text-slate-700 min-w-[155px] max-w-[190px] truncate shrink-0 flex items-center gap-1.5">
                            {order.carrier_reg_number ? (
                              <span className="font-mono text-[11px] font-bold bg-slate-100 border border-slate-200 px-1.5 py-0.5 rounded text-slate-900 shrink-0">
                                {order.carrier_reg_number}
                              </span>
                            ) : null}
                            <span className="truncate">
                              {order.carrier_name || (
                                <span className="text-slate-400 italic">
                                  Перевозчик не назначен
                                </span>
                              )}
                            </span>
                          </div>

                          {/* Документы */}
                          <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 border border-slate-200 shrink-0">
                            📁 {order.documents?.length || 0}
                          </span>

                          {/* Статус проводки в базу */}
                          {order.posted_at ? (
                            <span
                              className="text-[10.5px] font-bold px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200 shrink-0"
                              title={`Проведено: ${new Date(order.posted_at).toLocaleString('ru-RU')}`}
                            >
                              ✓ В базе
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setPostError(null);
                                setPostingOrder(order);
                              }}
                              className="text-[10.5px] font-bold px-2 py-0.5 rounded-md bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 shrink-0 cursor-pointer"
                              title="Провести счёт и оплату перевозчику по базе"
                            >
                              📒 Провести
                            </button>
                          )}

                          {/* Финансы + маржа */}
                          <div className="text-right shrink-0 min-w-[140px] flex items-center justify-end gap-2 tabular-nums">
                            <span className="text-[12.5px] font-extrabold text-slate-900">
                              {order.total_client_price.toLocaleString('ru-RU')} ₽
                            </span>
                            {margin > 0 && (
                              <span className="text-[11px] font-bold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                                +{margin.toLocaleString('ru-RU')} ₽
                              </span>
                            )}
                          </div>

                          {/* Кнопка смены этапа */}
                          <div
                            className="flex items-center gap-1 shrink-0"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {activeExpeditorStage > 1 && (
                              <button
                                type="button"
                                onClick={() =>
                                  updateStageMutation.mutate({
                                    id: order.id,
                                    stage: activeExpeditorStage - 1,
                                  })
                                }
                                title="Вернуть на предыдущий этап"
                                className="px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg font-bold text-[11px] border border-slate-300 cursor-pointer"
                              >
                                ↶
                              </button>
                            )}
                            {activeExpeditorStage < 6 ? (
                              <button
                                type="button"
                                onClick={() =>
                                  updateStageMutation.mutate({
                                    id: order.id,
                                    stage: activeExpeditorStage + 1,
                                  })
                                }
                                className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer transition whitespace-nowrap"
                              >
                                {cfg.btnForward}
                              </button>
                            ) : (
                              <span className="px-2.5 py-1 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-lg font-bold text-[11px]">
                                ✓ Закрыто
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      )}

      {/* ── ПОЛНОЭКРАННАЯ КАРТОЧКА РЕЙСА С ПАПКАМИ ДОКУМЕНТОВ ─────────────── */}
      {selectedOrder && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 overflow-y-auto">
          <div className="bg-white w-full max-w-5xl rounded-3xl shadow-2xl border-2 border-slate-300 flex flex-col max-h-[92vh] overflow-hidden">
            {/* Шапка модала */}
            <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white p-4 sm:p-5 flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-3">
                <span className="text-2xl">📦</span>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base sm:text-lg font-black tracking-tight">
                      Рейс Экспедитора {selectedOrder.order_number}
                    </h3>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                        selectedOrder.client_type === 'individual'
                          ? 'bg-sky-500/20 text-sky-200 border-sky-400/40'
                          : 'bg-indigo-500/20 text-indigo-200 border-indigo-400/40'
                      }`}
                    >
                      {selectedOrder.client_type === 'individual'
                        ? '👤 Заказчик — Физлицо'
                        : '🏢 B2B Юрлицо'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-300 mt-0.5">
                    Маршрут: {selectedOrder.pickup_route_title || selectedOrder.pickup_address} →{' '}
                    {selectedOrder.delivery_route_title || selectedOrder.delivery_address}
                  </p>
                </div>
              </div>

              {/* Быстрая проводка, печать и редактирование */}
              <div className="flex items-center gap-2">
                {selectedOrder.posted_at ? (
                  <button
                    type="button"
                    onClick={() => {
                      if (
                        confirm(
                          'Отменить проводку этого рейса по базе? Созданные транзакции будут помечены отменёнными, неоплаченная дебиторка удалится.',
                        )
                      ) {
                        unpostMutation.mutate({
                          id: selectedOrder.id,
                          reason: 'Отмена проводки из карточки рейса',
                        });
                      }
                    }}
                    disabled={unpostMutation.isPending}
                    className="px-3 py-1.5 bg-emerald-600/30 hover:bg-rose-600 text-emerald-100 hover:text-white border border-emerald-400/50 text-xs font-bold rounded-xl cursor-pointer transition"
                    title={`Проведено ${new Date(selectedOrder.posted_at).toLocaleString('ru-RU')}. Нажмите для отмены.`}
                  >
                    {unpostMutation.isPending ? '...' : '✓ В базе (отменить)'}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setPostError(null);
                      setPostingOrder(selectedOrder);
                    }}
                    className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black rounded-xl cursor-pointer shadow flex items-center gap-1 transition"
                    title="Провести счёт заказчику и оплату перевозчику по финансовой базе"
                  >
                    <span>📒 Провести по базе</span>
                  </button>
                )}
                <button
                  onClick={() => {
                    if (isEditingOrder) {
                      setIsEditingOrder(false);
                    } else {
                      setEditForm(selectedOrder);
                      setIsEditingOrder(true);
                    }
                  }}
                  className={`px-3 py-1.5 text-xs font-bold rounded-xl cursor-pointer shadow flex items-center gap-1 transition ${
                    isEditingOrder
                      ? 'bg-amber-400 text-slate-950 font-black'
                      : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700'
                  }`}
                  title="Редактировать параметры заказчика, паспорта, ставок и адресов"
                >
                  <span>{isEditingOrder ? '✕ Отмена' : '✏️ Изменить'}</span>
                </button>
                <button
                  onClick={() => setPrintDoc({ order: selectedOrder, type: 'order' })}
                  className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold rounded-xl cursor-pointer shadow flex items-center gap-1 transition"
                  title="Открыть официальный бланк Договор-Заявки для печати"
                >
                  <span>📄 Договор-Заявка</span>
                </button>
                <button
                  onClick={() => setPrintDoc({ order: selectedOrder, type: 'offer' })}
                  className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold rounded-xl cursor-pointer border border-slate-700 flex items-center gap-1 transition"
                  title="Открыть официальную Договор-Оферту"
                >
                  <span>📜 Оферта</span>
                </button>
                <button
                  onClick={() => {
                    setSelectedOrder(null);
                    setIsEditingOrder(false);
                  }}
                  className="w-8 h-8 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center font-bold cursor-pointer ml-2"
                >
                  ✕
                </button>
              </div>
            </div>

            {/* Тело модала с прокруткой */}
            <div className="p-5 overflow-y-auto space-y-5 text-xs text-slate-800">
              {/* РЕЖИМ РЕДАКТИРОВАНИЯ КАРТОЧКИ МЕНЕДЖЕРОМ */}
              {isEditingOrder ? (
                <div className="bg-amber-50/80 border-2 border-amber-300 rounded-2xl p-4 space-y-4">
                  <div className="flex items-center justify-between pb-2 border-b border-amber-200">
                    <div className="flex items-center gap-2">
                      <span className="text-lg">✏️</span>
                      <h4 className="font-black text-amber-950 uppercase text-xs">
                        Редактирование параметров заявки (для любого менеджера)
                      </h4>
                    </div>
                    <span className="text-[10px] text-amber-800 font-bold bg-amber-100 px-2 py-0.5 rounded-full border border-amber-300">
                      Изменения сразу сохраняются в базу и отражаются во всех договорах
                    </span>
                  </div>

                  {/* 1. Блок Заказчика */}
                  <div className="space-y-3 bg-white p-3.5 rounded-xl border border-amber-200">
                    <div className="font-black text-slate-900 uppercase text-[11px] flex items-center justify-between">
                      <span>1. Заказчик перевозки</span>
                      <div className="flex items-center gap-2">
                        <label className="text-[10px] font-bold text-slate-600">Тип:</label>
                        <select
                          value={editForm.client_type || 'individual'}
                          onChange={(e) =>
                            setEditForm({
                              ...editForm,
                              client_type: e.target.value as 'individual' | 'legal',
                            })
                          }
                          className="p-1 rounded border border-slate-300 font-bold text-slate-900"
                        >
                          <option value="individual">👤 Физическое лицо</option>
                          <option value="legal">🏢 Юридическое лицо</option>
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div>
                        <label className="font-bold text-slate-700">ФИО / Наименование:</label>
                        <input
                          type="text"
                          value={editForm.client_name || ''}
                          onChange={(e) =>
                            setEditForm({ ...editForm, client_name: e.target.value })
                          }
                          className="w-full p-2 rounded-lg border border-slate-300 mt-1 font-bold"
                          placeholder="Вельбой Василий Михайлович"
                        />
                      </div>
                      <div>
                        <label className="font-bold text-slate-700">
                          Телефон (мессенджер MAX):
                        </label>
                        <PhoneInput
                          value={editForm.client_phone || ''}
                          onChange={(e) =>
                            setEditForm({ ...editForm, client_phone: e.target.value })
                          }
                          className="w-full p-2 rounded-lg border border-slate-300 mt-1 font-mono font-bold"
                          placeholder="+7 (961) 226-94-95"
                        />
                      </div>
                    </div>

                    {/* Поля юрлица */}
                    {editForm.client_type === 'legal' && (
                      <div className="space-y-2 pt-2 border-t border-slate-100">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-black uppercase text-slate-500">
                            Реквизиты юридического лица:
                          </span>
                          <select
                            value={editForm.client_id || ''}
                            onChange={(e) => {
                              const cp = counterparties.find((c) => c.id === e.target.value);
                              if (!cp) return;
                              setEditForm({
                                ...editForm,
                                ...mapCounterpartyToClientFields(cp),
                              });
                            }}
                            className="p-1 rounded border border-slate-300 text-[11px] font-bold text-slate-800 max-w-xs"
                          >
                            <option value="">Подставить из CRM...</option>
                            {counterparties.map((cp) => (
                              <option key={cp.id} value={cp.id}>
                                {cp.name}
                                {cp.inn ? ` (ИНН ${cp.inn})` : ''}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                          <div>
                            <label className="text-[10.5px] font-bold text-slate-700">ИНН:</label>
                            <input
                              type="text"
                              value={editForm.client_inn || ''}
                              onChange={(e) =>
                                setEditForm({ ...editForm, client_inn: e.target.value })
                              }
                              className="w-full p-1.5 rounded-lg border border-slate-300 mt-0.5 font-mono"
                              placeholder="6600000000"
                            />
                          </div>
                          <div>
                            <label className="text-[10.5px] font-bold text-slate-700">КПП:</label>
                            <input
                              type="text"
                              value={editForm.client_kpp || ''}
                              onChange={(e) =>
                                setEditForm({ ...editForm, client_kpp: e.target.value })
                              }
                              className="w-full p-1.5 rounded-lg border border-slate-300 mt-0.5 font-mono"
                              placeholder="660001001"
                            />
                          </div>
                          <div>
                            <label className="text-[10.5px] font-bold text-slate-700">
                              ОГРН / ОГРНИП:
                            </label>
                            <input
                              type="text"
                              value={editForm.client_ogrn || ''}
                              onChange={(e) =>
                                setEditForm({ ...editForm, client_ogrn: e.target.value })
                              }
                              className="w-full p-1.5 rounded-lg border border-slate-300 mt-0.5 font-mono"
                              placeholder="1026600000000"
                            />
                          </div>
                          <div className="md:col-span-2">
                            <label className="text-[10.5px] font-bold text-slate-700">
                              Юридический адрес:
                            </label>
                            <input
                              type="text"
                              value={editForm.client_legal_address || ''}
                              onChange={(e) =>
                                setEditForm({ ...editForm, client_legal_address: e.target.value })
                              }
                              className="w-full p-1.5 rounded-lg border border-slate-300 mt-0.5"
                              placeholder="620000, Свердловская обл., ..."
                            />
                          </div>
                          <div>
                            <label className="text-[10.5px] font-bold text-slate-700">Email:</label>
                            <input
                              type="email"
                              value={editForm.client_email || ''}
                              onChange={(e) =>
                                setEditForm({ ...editForm, client_email: e.target.value })
                              }
                              className="w-full p-1.5 rounded-lg border border-slate-300 mt-0.5"
                              placeholder="info@company.ru"
                            />
                          </div>
                          <div className="md:col-span-3">
                            <label className="text-[10.5px] font-bold text-slate-700">
                              Контактное лицо:
                            </label>
                            <input
                              type="text"
                              value={editForm.client_contact || ''}
                              onChange={(e) =>
                                setEditForm({ ...editForm, client_contact: e.target.value })
                              }
                              className="w-full p-1.5 rounded-lg border border-slate-300 mt-0.5"
                              placeholder="Менеджер / представитель заказчика"
                            />
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Поля паспорта физлица */}
                    {editForm.client_type === 'individual' && (
                      <div className="space-y-2 pt-2 border-t border-slate-100">
                        <div className="text-[10px] font-black uppercase text-slate-500">
                          Паспортные данные гражданина РФ:
                        </div>
                        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                          <div>
                            <label className="text-[10.5px] font-bold text-slate-700">Серия:</label>
                            <input
                              type="text"
                              value={editForm.client_passport_series || ''}
                              onChange={(e) =>
                                setEditForm({ ...editForm, client_passport_series: e.target.value })
                              }
                              className="w-full p-1.5 rounded-lg border border-slate-300 mt-0.5 font-mono"
                              placeholder="6500"
                            />
                          </div>
                          <div>
                            <label className="text-[10.5px] font-bold text-slate-700">Номер:</label>
                            <input
                              type="text"
                              value={editForm.client_passport_number || ''}
                              onChange={(e) =>
                                setEditForm({ ...editForm, client_passport_number: e.target.value })
                              }
                              className="w-full p-1.5 rounded-lg border border-slate-300 mt-0.5 font-mono"
                              placeholder="794763"
                            />
                          </div>
                          <div>
                            <label className="text-[10.5px] font-bold text-slate-700">
                              Дата выдачи:
                            </label>
                            <input
                              type="text"
                              value={editForm.client_passport_issued_date || ''}
                              onChange={(e) =>
                                setEditForm({
                                  ...editForm,
                                  client_passport_issued_date: e.target.value,
                                })
                              }
                              className="w-full p-1.5 rounded-lg border border-slate-300 mt-0.5"
                              placeholder="13.07.2001г."
                            />
                          </div>
                          <div>
                            <label className="text-[10.5px] font-bold text-slate-700">
                              Код подразделения:
                            </label>
                            <input
                              type="text"
                              value={editForm.client_passport_code || ''}
                              onChange={(e) =>
                                setEditForm({ ...editForm, client_passport_code: e.target.value })
                              }
                              className="w-full p-1.5 rounded-lg border border-slate-300 mt-0.5 font-mono"
                              placeholder="662020"
                            />
                          </div>
                        </div>

                        <div>
                          <label className="text-[10.5px] font-bold text-slate-700">
                            Кем выдан:
                          </label>
                          <input
                            type="text"
                            value={editForm.client_passport_issued_by || ''}
                            onChange={(e) =>
                              setEditForm({
                                ...editForm,
                                client_passport_issued_by: e.target.value,
                              })
                            }
                            className="w-full p-1.5 rounded-lg border border-slate-300 mt-0.5"
                            placeholder="ОВД г.Верхняя Салда, по Свердловской области"
                          />
                        </div>

                        <div>
                          <label className="text-[10.5px] font-bold text-slate-700">
                            Адрес регистрации (по паспорту):
                          </label>
                          <input
                            type="text"
                            value={editForm.client_reg_address || ''}
                            onChange={(e) =>
                              setEditForm({ ...editForm, client_reg_address: e.target.value })
                            }
                            className="w-full p-1.5 rounded-lg border border-slate-300 mt-0.5"
                            placeholder="Верхняя Салда, Энгельса 85 корп 2 кв 135"
                          />
                        </div>

                        <div className="flex items-center gap-2 pt-1">
                          <input
                            type="checkbox"
                            id="editPassCabin"
                            checked={Boolean(editForm.passenger_in_cabin)}
                            onChange={(e) =>
                              setEditForm({ ...editForm, passenger_in_cabin: e.target.checked })
                            }
                            className="w-4 h-4 rounded text-indigo-600"
                          />
                          <label htmlFor="editPassCabin" className="font-bold text-slate-800">
                            💺 Пассажирское место в кабине закреплено за Заказчиком на всем маршруте
                          </label>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* 2. Блок Финансов и Ставок */}
                  <div className="space-y-3 bg-white p-3.5 rounded-xl border border-amber-200">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="font-black text-slate-900 uppercase text-[11px]">
                        2. Финансы, Ставки и Порядок оплат
                      </div>
                      <select
                        value={editForm.payment_scheme || 'two_stage'}
                        onChange={(e) =>
                          setEditForm({
                            ...editForm,
                            payment_scheme: e.target.value as
                              | 'two_stage'
                              | 'full_prepay'
                              | 'full_postpay',
                          })
                        }
                        className="p-1 rounded border border-slate-300 text-[11px] font-bold text-slate-900"
                      >
                        <option value="full_postpay">🏦 Постоплата (безнал)</option>
                        <option value="full_prepay">💳 Предоплата 100%</option>
                        <option value="two_stage">💵 2 этапа + задаток</option>
                      </select>
                    </div>

                    <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                      <div>
                        <label className="font-bold text-slate-700">Сумма Заказчика (Всего):</label>
                        <input
                          type="number"
                          value={editForm.total_client_price ?? 0}
                          onChange={(e) =>
                            setEditForm({
                              ...editForm,
                              total_client_price: Number(e.target.value) || 0,
                            })
                          }
                          className="w-full p-2 rounded-lg border border-slate-300 mt-1 font-mono font-bold text-emerald-900"
                          placeholder="30000"
                        />
                      </div>

                      <div>
                        <label className="font-bold text-slate-700">Ставка перевозчика:</label>
                        <input
                          type="number"
                          value={editForm.carrier_freight_price ?? 0}
                          onChange={(e) =>
                            setEditForm({
                              ...editForm,
                              carrier_freight_price: Number(e.target.value) || 0,
                            })
                          }
                          className="w-full p-2 rounded-lg border border-slate-300 mt-1 font-mono font-bold text-slate-900"
                          placeholder="27000"
                        />
                      </div>

                      <div className="col-span-2 flex items-end">
                        <div className="w-full p-2 rounded-lg bg-emerald-50 border border-emerald-200 font-mono font-black text-emerald-900 text-xs">
                          Маржа экспедитора: +
                          {calculateExpeditorMargin(
                            editForm.total_client_price,
                            editForm.carrier_freight_price,
                          ).toLocaleString('ru-RU')}{' '}
                          ₽
                        </div>
                      </div>

                      {(editForm.payment_scheme || 'two_stage') === 'two_stage' && (
                        <>
                          <div>
                            <label className="font-bold text-slate-700">Задаток клиента (₽):</label>
                            <input
                              type="number"
                              value={editForm.deposit_amount ?? 0}
                              onChange={(e) =>
                                setEditForm({
                                  ...editForm,
                                  deposit_amount: Number(e.target.value) || 0,
                                })
                              }
                              className="w-full p-2 rounded-lg border border-slate-300 mt-1 font-mono font-bold text-indigo-900"
                              placeholder="5000"
                            />
                          </div>

                          <div className="flex flex-col justify-end">
                            <label className="flex items-center gap-2 p-2 bg-emerald-50 rounded-lg border border-emerald-300 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={Boolean(editForm.deposit_paid)}
                                onChange={(e) =>
                                  setEditForm({ ...editForm, deposit_paid: e.target.checked })
                                }
                                className="w-4 h-4 rounded text-emerald-600"
                              />
                              <span className="font-bold text-emerald-950 text-[11px]">
                                Задаток получен
                              </span>
                            </label>
                          </div>

                          <div>
                            <label className="font-bold text-slate-700">
                              1 этап (на погрузке):
                            </label>
                            <input
                              type="number"
                              value={editForm.stage1_amount ?? 0}
                              onChange={(e) =>
                                setEditForm({
                                  ...editForm,
                                  stage1_amount: Number(e.target.value) || 0,
                                })
                              }
                              className="w-full p-2 rounded-lg border border-slate-300 mt-1 font-mono"
                              placeholder="20000"
                            />
                          </div>

                          <div className="flex flex-col justify-end">
                            <label className="flex items-center gap-2 p-2 bg-slate-50 rounded-lg border border-slate-300 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={Boolean(editForm.stage1_paid)}
                                onChange={(e) =>
                                  setEditForm({ ...editForm, stage1_paid: e.target.checked })
                                }
                                className="w-4 h-4 rounded text-indigo-600"
                              />
                              <span className="font-bold text-slate-800 text-[11px]">
                                Аванс погрузки выплачен
                              </span>
                            </label>
                          </div>

                          <div>
                            <label className="font-bold text-slate-700">
                              2 этап (на выгрузке):
                            </label>
                            <input
                              type="number"
                              value={editForm.stage2_amount ?? 0}
                              onChange={(e) =>
                                setEditForm({
                                  ...editForm,
                                  stage2_amount: Number(e.target.value) || 0,
                                })
                              }
                              className="w-full p-2 rounded-lg border border-slate-300 mt-1 font-mono"
                              placeholder="50000"
                            />
                          </div>

                          <div className="flex flex-col justify-end">
                            <label className="flex items-center gap-2 p-2 bg-slate-50 rounded-lg border border-slate-300 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={Boolean(editForm.stage2_paid)}
                                onChange={(e) =>
                                  setEditForm({ ...editForm, stage2_paid: e.target.checked })
                                }
                                className="w-4 h-4 rounded text-indigo-600"
                              />
                              <span className="font-bold text-slate-800 text-[11px]">
                                Расчет на выгрузке получен
                              </span>
                            </label>
                          </div>
                        </>
                      )}
                    </div>
                  </div>

                  {/* 3. Блок Перевозчика */}
                  <div className="space-y-3 bg-white p-3.5 rounded-xl border border-amber-200">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="font-black text-slate-900 uppercase text-[11px]">
                        3. Привлечённый перевозчик
                      </span>
                      <select
                        value={editForm.carrier_id || ''}
                        onChange={(e) => {
                          const cp = counterparties.find((c) => c.id === e.target.value);
                          if (!cp) return;
                          setEditForm({
                            ...editForm,
                            ...mapCounterpartyToCarrierFields(cp),
                          });
                        }}
                        className="p-1 rounded border border-slate-300 text-[11px] font-bold text-slate-800 max-w-xs"
                      >
                        <option value="">Подставить из CRM...</option>
                        {filterCounterparties('', true).map((cp) => (
                          <option key={cp.id} value={cp.id}>
                            {cp.type === 'supplier' ? '🚚 ' : ''}
                            {cp.name}
                            {cp.inn ? ` (ИНН ${cp.inn})` : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                      <div className="md:col-span-2">
                        <label className="text-[10.5px] font-bold text-slate-700">
                          ИП / Организация:
                        </label>
                        <input
                          type="text"
                          value={editForm.carrier_name || ''}
                          onChange={(e) =>
                            setEditForm({ ...editForm, carrier_name: e.target.value })
                          }
                          className="w-full p-1.5 rounded-lg border border-slate-300 mt-0.5 font-bold"
                        />
                      </div>
                      <div>
                        <label className="text-[10.5px] font-bold text-slate-700">ИНН:</label>
                        <input
                          type="text"
                          value={editForm.carrier_inn || ''}
                          onChange={(e) =>
                            setEditForm({ ...editForm, carrier_inn: e.target.value })
                          }
                          className="w-full p-1.5 rounded-lg border border-slate-300 mt-0.5 font-mono"
                        />
                      </div>
                      <div>
                        <label className="text-[10.5px] font-bold text-slate-700">Водитель:</label>
                        <input
                          type="text"
                          value={editForm.carrier_driver_name || ''}
                          onChange={(e) =>
                            setEditForm({ ...editForm, carrier_driver_name: e.target.value })
                          }
                          className="w-full p-1.5 rounded-lg border border-slate-300 mt-0.5"
                        />
                      </div>
                      <div>
                        <label className="text-[10.5px] font-bold text-slate-700">
                          Автомобиль:
                        </label>
                        <input
                          type="text"
                          value={editForm.carrier_vehicle || ''}
                          onChange={(e) =>
                            setEditForm({ ...editForm, carrier_vehicle: e.target.value })
                          }
                          className="w-full p-1.5 rounded-lg border border-slate-300 mt-0.5"
                        />
                      </div>
                      <div>
                        <label className="text-[10.5px] font-bold text-slate-700">
                          Госномер ТС:
                        </label>
                        <input
                          type="text"
                          value={editForm.carrier_reg_number || ''}
                          onChange={(e) =>
                            setEditForm({ ...editForm, carrier_reg_number: e.target.value })
                          }
                          className="w-full p-1.5 rounded-lg border border-slate-300 mt-0.5 font-mono"
                        />
                      </div>
                      <div>
                        <label className="text-[10.5px] font-bold text-slate-700">Телефон:</label>
                        <PhoneInput
                          value={editForm.carrier_phone || ''}
                          onChange={(e) =>
                            setEditForm({ ...editForm, carrier_phone: e.target.value })
                          }
                          className="w-full p-1.5 rounded-lg border border-slate-300 mt-0.5 font-mono"
                        />
                      </div>
                      <div>
                        <label className="text-[10.5px] font-bold text-slate-700">Банк:</label>
                        <input
                          type="text"
                          value={editForm.carrier_bank || ''}
                          onChange={(e) =>
                            setEditForm({ ...editForm, carrier_bank: e.target.value })
                          }
                          className="w-full p-1.5 rounded-lg border border-slate-300 mt-0.5"
                        />
                      </div>
                      <div>
                        <label className="text-[10.5px] font-bold text-slate-700">Р/с:</label>
                        <input
                          type="text"
                          value={editForm.carrier_account || ''}
                          onChange={(e) =>
                            setEditForm({ ...editForm, carrier_account: e.target.value })
                          }
                          className="w-full p-1.5 rounded-lg border border-slate-300 mt-0.5 font-mono"
                        />
                      </div>
                    </div>
                  </div>

                  {/* 4. Блок Маршрута */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 bg-white p-3.5 rounded-xl border border-amber-200">
                    <div>
                      <label className="font-bold text-slate-700">Дата и время погрузки:</label>
                      <input
                        type="text"
                        value={editForm.pickup_date_time || ''}
                        onChange={(e) =>
                          setEditForm({ ...editForm, pickup_date_time: e.target.value })
                        }
                        className="w-full p-2 rounded-lg border border-slate-300 mt-1 font-bold"
                        placeholder="30.10.2026 г. ровно к 08:00"
                      />
                    </div>
                    <div>
                      <label className="font-bold text-slate-700">
                        Срок прибытия на разгрузку:
                      </label>
                      <input
                        type="text"
                        value={editForm.delivery_date || ''}
                        onChange={(e) =>
                          setEditForm({ ...editForm, delivery_date: e.target.value })
                        }
                        className="w-full p-2 rounded-lg border border-slate-300 mt-1"
                        placeholder="02.11.2026"
                      />
                    </div>
                    <div>
                      <label className="font-bold text-slate-700">Адрес погрузки:</label>
                      <input
                        type="text"
                        value={editForm.pickup_address || ''}
                        onChange={(e) =>
                          setEditForm({ ...editForm, pickup_address: e.target.value })
                        }
                        className="w-full p-2 rounded-lg border border-slate-300 mt-1"
                        placeholder="г. Верхняя Салда (2 адреса погрузки)"
                      />
                    </div>
                    <div>
                      <label className="font-bold text-slate-700">Адрес разгрузки:</label>
                      <input
                        type="text"
                        value={editForm.delivery_address || ''}
                        onChange={(e) =>
                          setEditForm({ ...editForm, delivery_address: e.target.value })
                        }
                        className="w-full p-2 rounded-lg border border-slate-300 mt-1"
                        placeholder="Новосибирская обл., р.п. Кольцово (2 адреса)"
                      />
                    </div>
                  </div>

                  {/* Кнопки сохранения изменений */}
                  <div className="flex justify-end gap-2 pt-2 border-t border-amber-200">
                    <button
                      type="button"
                      onClick={() => setIsEditingOrder(false)}
                      className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-800 rounded-xl font-bold cursor-pointer"
                    >
                      Отмена
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        // Собираем полный паспорт
                        let fullPass = editForm.client_passport || '';
                        if (editForm.client_passport_series && editForm.client_passport_number) {
                          fullPass = `Паспорт РФ: серия ${editForm.client_passport_series} № ${editForm.client_passport_number}, выдан ${editForm.client_passport_issued_by} ${editForm.client_passport_issued_date}, код подр. ${editForm.client_passport_code}. Зарег.: ${editForm.client_reg_address}`;
                        }
                        const restEditForm = { ...editForm };
                        delete restEditForm.id;
                        delete restEditForm.created_at;
                        delete restEditForm.updated_at;
                        const payload = {
                          ...restEditForm,
                          client_passport: fullPass,
                        };
                        updatePaymentStatusMutation.mutate(
                          { id: selectedOrder.id, fields: payload },
                          {
                            onSuccess: () => {
                              setIsEditingOrder(false);
                            },
                          },
                        );
                      }}
                      disabled={updatePaymentStatusMutation.isPending}
                      className="px-5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl font-black cursor-pointer shadow"
                    >
                      {updatePaymentStatusMutation.isPending
                        ? 'Сохранение...'
                        : '✓ Сохранить изменения'}
                    </button>
                  </div>
                </div>
              ) : null}

              {/* Сетка основных реквизитов (просмотр) */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* 1. Блок Заказчика */}
                <div className="bg-slate-50 border-2 border-slate-200 rounded-2xl p-3.5 space-y-2">
                  <div className="flex items-center justify-between pb-1.5 border-b border-slate-200">
                    <span className="font-black text-slate-900 uppercase">
                      1. Заказчик перевозки
                    </span>
                    <span className="text-[10px] font-bold text-slate-500">
                      {selectedOrder.client_type === 'individual'
                        ? 'Физическое лицо'
                        : 'Юридическое лицо'}
                    </span>
                  </div>
                  <div className="space-y-1">
                    <div>
                      <strong>ФИО / Наименование:</strong>{' '}
                      <span className="font-black text-slate-950 text-sm">
                        {selectedOrder.client_name}
                      </span>
                    </div>
                    <div>
                      <strong>Телефон (мессенджер MAX):</strong>{' '}
                      <span className="font-mono font-bold text-indigo-700">
                        {selectedOrder.client_phone
                          ? formatPhone(selectedOrder.client_phone)
                          : 'Не указан'}
                      </span>
                    </div>
                    {selectedOrder.client_type === 'legal' ? (
                      <div className="bg-white p-2 rounded-lg border border-slate-200 mt-1 space-y-0.5 text-[11px]">
                        <div>
                          <strong>ИНН:</strong> {selectedOrder.client_inn || '—'}
                          {selectedOrder.client_kpp ? ` | КПП: ${selectedOrder.client_kpp}` : ''}
                          {selectedOrder.client_ogrn ? ` | ОГРН: ${selectedOrder.client_ogrn}` : ''}
                        </div>
                        {selectedOrder.client_legal_address && (
                          <div>
                            <strong>Адрес:</strong> {selectedOrder.client_legal_address}
                          </div>
                        )}
                        {(selectedOrder.client_contact || selectedOrder.client_email) && (
                          <div>
                            {selectedOrder.client_contact && (
                              <span>
                                <strong>Контакт:</strong> {selectedOrder.client_contact}
                              </span>
                            )}
                            {selectedOrder.client_contact && selectedOrder.client_email && ' | '}
                            {selectedOrder.client_email && (
                              <span>
                                <strong>Email:</strong> {selectedOrder.client_email}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    ) : selectedOrder.client_passport_series &&
                      selectedOrder.client_passport_number ? (
                      <div className="bg-white p-2 rounded-lg border border-slate-200 mt-1 space-y-0.5 text-[11px]">
                        <div>
                          <strong>Паспорт:</strong> серия {selectedOrder.client_passport_series} №{' '}
                          {selectedOrder.client_passport_number}, выдан{' '}
                          {selectedOrder.client_passport_issued_by}{' '}
                          {selectedOrder.client_passport_issued_date}, код{' '}
                          {selectedOrder.client_passport_code}
                        </div>
                        <div>
                          <strong>Регистрация:</strong> {selectedOrder.client_reg_address}
                        </div>
                      </div>
                    ) : selectedOrder.client_passport ? (
                      <div className="bg-white p-2 rounded-lg border border-slate-200 mt-1 text-[11px]">
                        <strong>Паспорт:</strong> {selectedOrder.client_passport}
                      </div>
                    ) : null}

                    {selectedOrder.passenger_in_cabin && (
                      <div className="bg-amber-100 text-amber-900 border border-amber-300 p-2 rounded-xl font-bold mt-2">
                        💺 Пассажирское место в кабине закреплено за Заказчиком на всем маршруте
                      </div>
                    )}
                  </div>
                </div>

                {/* 2. Блок Перевозчика */}
                <div className="bg-slate-50 border-2 border-slate-200 rounded-2xl p-3.5 space-y-2">
                  <div className="flex items-center justify-between pb-1.5 border-b border-slate-200">
                    <span className="font-black text-slate-900 uppercase">
                      2. Привлечённый перевозчик
                    </span>
                    <span className="text-[10px] font-bold text-emerald-700 bg-emerald-100 px-1.5 py-0.5 rounded">
                      Проверен
                    </span>
                  </div>
                  <div className="space-y-1">
                    <div>
                      <strong>ИП / Организация:</strong> {selectedOrder.carrier_name}
                    </div>
                    <div>
                      <strong>ИНН:</strong> {selectedOrder.carrier_inn || '—'} |{' '}
                      <strong>ОГРНИП:</strong> {selectedOrder.carrier_ogrnip || '—'}
                    </div>
                    <div>
                      <strong>Водитель:</strong> {selectedOrder.carrier_driver_name || '—'}
                      {selectedOrder.carrier_driver_phone
                        ? ` (${formatPhone(selectedOrder.carrier_driver_phone)})`
                        : selectedOrder.carrier_phone
                          ? ` (${formatPhone(selectedOrder.carrier_phone)})`
                          : ''}
                    </div>
                    <div>
                      <strong>Автомобиль:</strong> {selectedOrder.carrier_vehicle || '—'}
                      {selectedOrder.carrier_reg_number ? (
                        <>
                          {' '}
                          — <strong>{selectedOrder.carrier_reg_number}</strong>
                        </>
                      ) : null}
                    </div>
                    <div>
                      <strong>Банк:</strong> {selectedOrder.carrier_bank || '—'}
                      {selectedOrder.carrier_account
                        ? ` (Р/с ${selectedOrder.carrier_account})`
                        : ''}
                    </div>
                  </div>
                </div>
              </div>

              {/* 3. Финансовая схема: Задаток, Ставка клиента, Фрахт водителя, Маржа и 2 этапа оплаты */}
              <div className="bg-gradient-to-r from-emerald-50 via-white to-emerald-50 border-2 border-emerald-300 rounded-2xl p-4 space-y-3">
                <div className="flex items-center justify-between pb-2 border-b border-emerald-200 flex-wrap gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-lg">💰</span>
                    <span className="font-black text-emerald-950 uppercase">
                      Порядок расчётов и фиксация оплаты
                    </span>
                  </div>
                  <div className="flex items-center gap-3 font-mono font-black text-xs sm:text-sm">
                    <div className="bg-white px-2.5 py-1 rounded-lg border border-slate-200 text-slate-700">
                      Клиент:{' '}
                      <span className="text-emerald-950">
                        {selectedOrder.total_client_price.toLocaleString('ru-RU')} ₽
                      </span>
                    </div>
                    <div className="bg-white px-2.5 py-1 rounded-lg border border-slate-200 text-slate-700">
                      Водитель:{' '}
                      <span className="text-slate-900">
                        {selectedOrder.carrier_freight_price.toLocaleString('ru-RU')} ₽
                      </span>
                    </div>
                    <div className="bg-emerald-600 px-2.5 py-1 rounded-lg text-white">
                      Маржа:{' '}
                      <span>
                        +
                        {(
                          selectedOrder.total_client_price - selectedOrder.carrier_freight_price
                        ).toLocaleString('ru-RU')}{' '}
                        ₽
                      </span>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {/* Задаток */}
                  <div
                    className={`p-3 rounded-xl border-2 transition ${
                      selectedOrder.deposit_paid
                        ? 'bg-emerald-100/50 border-emerald-400'
                        : 'bg-white border-amber-300'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-900">Задаток клиента</span>
                      <span className="font-mono font-black text-emerald-900">
                        {(selectedOrder.deposit_amount || 5000).toLocaleString('ru-RU')} ₽
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 mt-1">
                      {selectedOrder.deposit_terms ||
                        'Внесён клиентом Экспедитору при согласовании договора.'}
                    </p>
                    <div className="mt-2.5 pt-2 border-t border-slate-200 flex items-center justify-between">
                      <span className="text-[10px] font-bold text-slate-500">
                        {selectedOrder.deposit_paid ? '✓ Задаток оплачен' : '⏳ Ожидает внесения'}
                      </span>
                      <button
                        onClick={() =>
                          updatePaymentStatusMutation.mutate({
                            id: selectedOrder.id,
                            fields: { deposit_paid: !selectedOrder.deposit_paid },
                          })
                        }
                        className={`px-2.5 py-1 rounded-lg text-[10px] font-black cursor-pointer transition ${
                          selectedOrder.deposit_paid
                            ? 'bg-emerald-600 text-white'
                            : 'bg-amber-500 text-slate-950 hover:bg-amber-400'
                        }`}
                      >
                        {selectedOrder.deposit_paid ? '✓ Оплачен' : 'Отметить задаток'}
                      </button>
                    </div>
                  </div>

                  {/* Этап 1 */}
                  <div
                    className={`p-3 rounded-xl border-2 transition ${
                      selectedOrder.stage1_paid
                        ? 'bg-emerald-100/50 border-emerald-400'
                        : 'bg-white border-amber-300'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-900">1 этап: Аванс на погрузке</span>
                      <span className="font-mono font-black text-emerald-900">
                        {selectedOrder.stage1_amount?.toLocaleString('ru-RU')} ₽
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 mt-1">
                      Погрузка: <strong>{selectedOrder.pickup_date_time || '30.10.2026 г.'}</strong>
                      . Выплачивается Экспедитором наличными сразу после погрузки перед
                      отправлением.
                    </p>
                    <div className="mt-2.5 pt-2 border-t border-slate-200 flex items-center justify-between">
                      <span className="text-[10px] font-bold text-slate-500">
                        {selectedOrder.stage1_paid
                          ? '✓ Выплачено на погрузке'
                          : '⏳ Ожидает погрузки 30.10'}
                      </span>
                      <button
                        onClick={() =>
                          updatePaymentStatusMutation.mutate({
                            id: selectedOrder.id,
                            fields: { stage1_paid: !selectedOrder.stage1_paid },
                          })
                        }
                        className={`px-2.5 py-1 rounded-lg text-[10px] font-black cursor-pointer transition ${
                          selectedOrder.stage1_paid
                            ? 'bg-emerald-600 text-white'
                            : 'bg-amber-500 text-slate-950 hover:bg-amber-400'
                        }`}
                      >
                        {selectedOrder.stage1_paid ? '✓ Оплачено' : 'Отметить выплату'}
                      </button>
                    </div>
                  </div>

                  {/* Этап 2 */}
                  <div
                    className={`p-3 rounded-xl border-2 transition ${
                      selectedOrder.stage2_paid
                        ? 'bg-emerald-100/50 border-emerald-400'
                        : 'bg-white border-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-900">2 этап: Расчет на выгрузке</span>
                      <span className="font-mono font-black text-slate-900">
                        {selectedOrder.stage2_amount?.toLocaleString('ru-RU')} ₽
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 mt-1">
                      {selectedOrder.stage2_terms ||
                        'Оплачивается Заказчиком водителю на конечной выгрузке.'}
                    </p>
                    <div className="mt-2.5 pt-2 border-t border-slate-200 flex items-center justify-between">
                      <span className="text-[10px] font-bold text-slate-500">
                        {selectedOrder.stage2_paid
                          ? '✓ Водитель получил остаток'
                          : '⏳ Оплата при сдаче'}
                      </span>
                      <button
                        onClick={() =>
                          updatePaymentStatusMutation.mutate({
                            id: selectedOrder.id,
                            fields: { stage2_paid: !selectedOrder.stage2_paid },
                          })
                        }
                        className={`px-2.5 py-1 rounded-lg text-[10px] font-black cursor-pointer transition ${
                          selectedOrder.stage2_paid
                            ? 'bg-emerald-600 text-white'
                            : 'bg-slate-800 text-white hover:bg-slate-700'
                        }`}
                      >
                        {selectedOrder.stage2_paid ? '✓ Оплачено' : 'Подтвердить получение'}
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* 4. СИСТЕМА ПАПОК ДОКУМЕНТОВ РЕЙСА (ZERO STORAGE / ЛАЙФХАКИ ХРАНЕНИЯ) */}
              <div className="bg-white border-2 border-slate-300 rounded-2xl p-4 space-y-3">
                <div className="flex items-center justify-between pb-2 border-b border-slate-200 flex-wrap gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-lg">📁</span>
                    <div>
                      <h4 className="font-black text-slate-900 uppercase">
                        Папки документов рейса (Zero-Storage архитектура)
                      </h4>
                      <p className="text-[10px] text-slate-500">
                        PDF формируются на лету (0 байт в базе). Фото и файлы хранятся в
                        MAX/Telegram/E-mail и на диске.
                      </p>
                    </div>
                  </div>
                  <span className="text-[10px] bg-emerald-100 text-emerald-800 border border-emerald-300 px-2 py-0.5 rounded-full font-bold">
                    ✓ Не расходует лимит Supabase
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                  {/* Папка 1: С Заказчиком */}
                  <div className="bg-slate-50 rounded-xl p-3 border border-slate-200 space-y-2">
                    <div className="flex items-center justify-between font-bold text-slate-900 border-b pb-1">
                      <span>📂 1. С Заказчиком</span>
                      <span className="text-[9px] text-indigo-700 bg-indigo-50 px-1 rounded">
                        PDF live
                      </span>
                    </div>
                    <div className="space-y-1">
                      <button
                        onClick={() => setPrintDoc({ order: selectedOrder, type: 'order' })}
                        className="w-full text-left p-1.5 rounded bg-white hover:bg-indigo-50 border border-slate-200 text-[10.5px] font-medium text-slate-800 flex items-center justify-between"
                      >
                        <span className="flex items-center gap-1 truncate">
                          <span>📄</span> <span>Договор-Заявка</span>
                        </span>
                        <span className="text-[9px] font-bold text-indigo-600">Печать/PDF ↗</span>
                      </button>
                      <button
                        onClick={() => setPrintDoc({ order: selectedOrder, type: 'offer' })}
                        className="w-full text-left p-1.5 rounded bg-white hover:bg-indigo-50 border border-slate-200 text-[10.5px] font-medium text-slate-800 flex items-center justify-between"
                      >
                        <span className="flex items-center gap-1 truncate">
                          <span>📜</span> <span>Договор-Оферта</span>
                        </span>
                        <span className="text-[9px] font-bold text-indigo-600">Печать/PDF ↗</span>
                      </button>
                      {selectedOrder.documents
                        ?.filter((d) => d.category === 'client')
                        .map((d) => (
                          <div
                            key={d.id}
                            className="p-1 rounded bg-sky-50 text-[10px] text-sky-900 truncate"
                          >
                            📎 {d.name}
                          </div>
                        ))}
                    </div>
                    <div className="grid grid-cols-2 gap-1 pt-1">
                      <button
                        onClick={() => {
                          const note = prompt(
                            'Отметка о сообщении в мессенджере MAX / Telegram (напр: Согласовано в MAX от 22.10):',
                          );
                          if (note)
                            addDocumentMutation.mutate({
                              id: selectedOrder.id,
                              category: 'client',
                              name: `💬 MAX/TG: ${note}`,
                            });
                        }}
                        className="py-1 bg-slate-200 hover:bg-slate-300 rounded text-[9.5px] font-bold text-slate-700 cursor-pointer"
                        title="Добавить ссылку или заметку о согласовании в MAX/TG"
                      >
                        💬 MAX/TG
                      </button>
                      <button
                        onClick={() => {
                          const emailNote = prompt(
                            'Отметка о письме (напр: Скан на e-mail от 22.10):',
                          );
                          if (emailNote)
                            addDocumentMutation.mutate({
                              id: selectedOrder.id,
                              category: 'client',
                              name: `📧 E-mail: ${emailNote}`,
                            });
                        }}
                        className="py-1 bg-slate-200 hover:bg-slate-300 rounded text-[9.5px] font-bold text-slate-700 cursor-pointer"
                        title="Добавить отметку о письме"
                      >
                        📧 E-mail
                      </button>
                    </div>
                  </div>

                  {/* Папка 2: С Перевозчиком */}
                  <div className="bg-slate-50 rounded-xl p-3 border border-slate-200 space-y-2">
                    <div className="flex items-center justify-between font-bold text-slate-900 border-b pb-1">
                      <span>📂 2. С Перевозчиком</span>
                      <span className="text-[9px] text-indigo-700 bg-indigo-50 px-1 rounded">
                        Штамп
                      </span>
                    </div>
                    <div className="space-y-1">
                      <button
                        onClick={() => setPrintDoc({ order: selectedOrder, type: 'order' })}
                        className="w-full text-left p-1.5 rounded bg-white hover:bg-indigo-50 border border-slate-200 text-[10.5px] font-medium text-slate-800 flex items-center justify-between"
                      >
                        <span className="flex items-center gap-1 truncate">
                          <span>📑</span>{' '}
                          <span>
                            Заявка ИП {selectedOrder.carrier_name.split(' ')[1] || 'Перевозчик'}
                          </span>
                        </span>
                        <span className="text-[9px] font-bold text-indigo-600">Печать ↗</span>
                      </button>
                      {selectedOrder.documents
                        ?.filter((d) => d.category === 'carrier')
                        .map((d) => (
                          <div
                            key={d.id}
                            className="p-1 rounded bg-indigo-50 text-[10px] text-indigo-900 truncate"
                          >
                            📎 {d.name}
                          </div>
                        ))}
                    </div>
                    <div className="grid grid-cols-2 gap-1 pt-1">
                      <button
                        onClick={() => {
                          const note = prompt('Отметка о согласовании с перевозчиком в MAX/TG:');
                          if (note)
                            addDocumentMutation.mutate({
                              id: selectedOrder.id,
                              category: 'carrier',
                              name: `💬 MAX/TG: ${note}`,
                            });
                        }}
                        className="py-1 bg-slate-200 hover:bg-slate-300 rounded text-[9.5px] font-bold text-slate-700 cursor-pointer"
                      >
                        💬 MAX/TG
                      </button>
                      <button
                        onClick={() => {
                          const note = prompt('Отметка о проверке АТИ / договоре на E-mail:');
                          if (note)
                            addDocumentMutation.mutate({
                              id: selectedOrder.id,
                              category: 'carrier',
                              name: `📧 E-mail: ${note}`,
                            });
                        }}
                        className="py-1 bg-slate-200 hover:bg-slate-300 rounded text-[9.5px] font-bold text-slate-700 cursor-pointer"
                      >
                        📧 E-mail
                      </button>
                    </div>
                  </div>

                  {/* Папка 3: Транспорт и водитель */}
                  <div className="bg-slate-50 rounded-xl p-3 border border-slate-200 space-y-2">
                    <div className="flex items-center justify-between font-bold text-slate-900 border-b pb-1">
                      <span>📂 3. Транспорт и ТС</span>
                      <span className="text-[9px] text-amber-800 bg-amber-100 px-1 rounded">
                        Фото кузова
                      </span>
                    </div>
                    <div className="space-y-1">
                      {selectedOrder.documents
                        ?.filter((d) => d.category === 'vehicle')
                        .map((d) => (
                          <div
                            key={d.id}
                            className="p-1 rounded bg-amber-50 text-[10px] text-amber-900 truncate"
                          >
                            📷 {d.name}
                          </div>
                        ))}
                    </div>
                    <div className="grid grid-cols-2 gap-1 pt-1">
                      <button
                        onClick={() => {
                          const note = prompt(
                            'Фото кузова / ТС в мессенджере (напр: Фото чистого кузова получено в MAX в 07:50):',
                          );
                          if (note)
                            addDocumentMutation.mutate({
                              id: selectedOrder.id,
                              category: 'vehicle',
                              name: `📷 Фото в MAX: ${note}`,
                            });
                        }}
                        className="py-1 bg-slate-200 hover:bg-slate-300 rounded text-[9.5px] font-bold text-slate-700 cursor-pointer"
                      >
                        📷 Фото MAX
                      </button>
                      <button
                        onClick={() => {
                          const note = prompt('Данные ВУ / СТС / Локальный диск:');
                          if (note)
                            addDocumentMutation.mutate({
                              id: selectedOrder.id,
                              category: 'vehicle',
                              name: `💾 Диск: ${note}`,
                            });
                        }}
                        className="py-1 bg-slate-200 hover:bg-slate-300 rounded text-[9.5px] font-bold text-slate-700 cursor-pointer"
                      >
                        💾 Локально
                      </button>
                    </div>
                  </div>

                  {/* Папка 4: Финансы и чеки */}
                  <div className="bg-slate-50 rounded-xl p-3 border border-slate-200 space-y-2">
                    <div className="flex items-center justify-between font-bold text-slate-900 border-b pb-1">
                      <span>📂 4. Чеки и расписки</span>
                      <span className="text-[9px] text-emerald-800 bg-emerald-100 px-1 rounded">
                        Оплата
                      </span>
                    </div>
                    <div className="space-y-1">
                      {selectedOrder.documents
                        ?.filter((d) => d.category === 'finance')
                        .map((d) => (
                          <div
                            key={d.id}
                            className="p-1 rounded bg-emerald-50 text-[10px] text-emerald-900 truncate"
                          >
                            💵 {d.name}
                          </div>
                        ))}
                    </div>
                    <div className="grid grid-cols-2 gap-1 pt-1">
                      <button
                        onClick={() => {
                          const note = prompt('Отметка о расписке/чеке в MAX/TG:');
                          if (note)
                            addDocumentMutation.mutate({
                              id: selectedOrder.id,
                              category: 'finance',
                              name: `💵 Чек/Расписка: ${note}`,
                            });
                        }}
                        className="py-1 bg-slate-200 hover:bg-slate-300 rounded text-[9.5px] font-bold text-slate-700 cursor-pointer"
                      >
                        💵 Чек MAX
                      </button>
                      <button
                        onClick={() => {
                          const note = prompt('Чек из банка / E-mail:');
                          if (note)
                            addDocumentMutation.mutate({
                              id: selectedOrder.id,
                              category: 'finance',
                              name: `📧 Банк: ${note}`,
                            });
                        }}
                        className="py-1 bg-slate-200 hover:bg-slate-300 rounded text-[9.5px] font-bold text-slate-700 cursor-pointer"
                      >
                        📧 E-mail чек
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Подвал модала */}
            <div className="bg-slate-100 p-4 border-t border-slate-300 flex items-center justify-between gap-3 shrink-0">
              <div className="text-xs text-slate-500">
                Защита интересов: штраф за прямой контакт перевозчика с клиентом —{' '}
                <strong>200 000 ₽</strong>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setSelectedOrder(null)}
                  className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-800 text-xs font-bold rounded-xl cursor-pointer"
                >
                  Закрыть
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── МОДАЛ СОЗДАНИЯ НОВОЙ ЗАЯВКИ ЭКСПЕДИТОРА ──────────────────────── */}
      {isNewModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 overflow-y-auto">
          <div className="bg-white w-full max-w-3xl rounded-3xl shadow-2xl border-2 border-slate-300 overflow-hidden my-auto max-h-[92vh] flex flex-col">
            <div className="bg-slate-900 text-white p-4 flex items-center justify-between shrink-0">
              <h3 className="font-black text-sm uppercase">Новый рейс Экспедитора</h3>
              <button
                type="button"
                onClick={() => setIsNewModalOpen(false)}
                className="w-7 h-7 rounded-lg bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleCreateSubmit} className="p-5 space-y-4 text-xs overflow-y-auto">
              {createError && (
                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-300 text-rose-800 font-bold">
                  {createError}
                </div>
              )}

              {/* Номер и тип клиента */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="font-bold text-slate-700">Номер заявки:</label>
                  <input
                    type="text"
                    value={newOrderNumber}
                    onChange={(e) => setNewOrderNumber(e.target.value)}
                    className="w-full p-2 rounded-lg border border-slate-300 mt-1 font-mono font-bold"
                    required
                  />
                </div>
                <div className="md:col-span-2 space-y-1">
                  <label className="font-bold text-slate-700">Тип Заказчика перевозки:</label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => applyClientTypeChange('individual')}
                      className={`p-2 rounded-xl border-2 font-bold cursor-pointer transition flex items-center justify-center gap-1.5 ${
                        newClientType === 'individual'
                          ? 'border-indigo-600 bg-indigo-50 text-indigo-900'
                          : 'border-slate-200 bg-white text-slate-600'
                      }`}
                    >
                      <span>👤</span> <span>Физлицо (Переезд)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => applyClientTypeChange('legal')}
                      className={`p-2 rounded-xl border-2 font-bold cursor-pointer transition flex items-center justify-center gap-1.5 ${
                        newClientType === 'legal'
                          ? 'border-indigo-600 bg-indigo-50 text-indigo-900'
                          : 'border-slate-200 bg-white text-slate-600'
                      }`}
                    >
                      <span>🏢</span> <span>Юрлицо (B2B)</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Данные клиента */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 bg-slate-50 p-3 rounded-xl border border-slate-200">
                <div className="md:col-span-2 grid grid-cols-1 md:grid-cols-2 gap-2 pb-2 border-b border-slate-200">
                  <input
                    type="text"
                    value={newClientSearch}
                    onChange={(e) => setNewClientSearch(e.target.value)}
                    placeholder="🔍 Поиск заказчика в CRM (название, ИНН)..."
                    className="w-full p-1.5 rounded-lg border border-slate-300 bg-white"
                  />
                  <select
                    value={newClientId || ''}
                    onChange={(e) => handleSelectClientFromCrm(e.target.value)}
                    className="w-full p-1.5 rounded-lg border border-slate-300 bg-white font-bold text-slate-800"
                  >
                    <option value="">
                      Выбрать заказчика из CRM ({filteredClientsForPicker.length})...
                    </option>
                    {filteredClientsForPicker.map((cp) => (
                      <option key={cp.id} value={cp.id}>
                        {cp.name}
                        {cp.inn ? ` (ИНН ${cp.inn})` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="font-bold text-slate-700">
                    {newClientType === 'legal'
                      ? 'Наименование заказчика (юрлицо / ИП):'
                      : 'ФИО заказчика:'}
                  </label>
                  <input
                    type="text"
                    value={newClientName}
                    onChange={(e) => setNewClientName(e.target.value)}
                    placeholder={
                      newClientType === 'individual' ? 'Иванов Иван Иванович' : 'ООО Заказчик'
                    }
                    className="w-full p-2 rounded-lg border border-slate-300 mt-1"
                    required
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700">Телефон заказчика:</label>
                  <PhoneInput
                    value={newClientPhone}
                    onChange={(e) => setNewClientPhone(e.target.value)}
                    placeholder="+7 (922) 000-00-00"
                    className="w-full p-2 rounded-lg border border-slate-300 mt-1"
                  />
                </div>

                {newClientType === 'legal' && (
                  <div className="md:col-span-2 grid grid-cols-1 md:grid-cols-3 gap-2 pt-2 border-t border-slate-200">
                    <div>
                      <label className="font-bold text-slate-700">ИНН заказчика:</label>
                      <input
                        type="text"
                        value={newClientInn}
                        onChange={(e) => setNewClientInn(e.target.value)}
                        placeholder="6600000000"
                        className="w-full p-2 rounded-lg border border-slate-300 mt-1 font-mono"
                      />
                    </div>
                    <div>
                      <label className="font-bold text-slate-700">КПП:</label>
                      <input
                        type="text"
                        value={newClientKpp}
                        onChange={(e) => setNewClientKpp(e.target.value)}
                        placeholder="660001001"
                        className="w-full p-2 rounded-lg border border-slate-300 mt-1 font-mono"
                      />
                    </div>
                    <div>
                      <label className="font-bold text-slate-700">ОГРН / ОГРНИП:</label>
                      <input
                        type="text"
                        value={newClientOgrn}
                        onChange={(e) => setNewClientOgrn(e.target.value)}
                        placeholder="1026600000000"
                        className="w-full p-2 rounded-lg border border-slate-300 mt-1 font-mono"
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label className="font-bold text-slate-700">Юридический адрес:</label>
                      <input
                        type="text"
                        value={newClientLegalAddress}
                        onChange={(e) => setNewClientLegalAddress(e.target.value)}
                        placeholder="620000, Свердловская обл., ..."
                        className="w-full p-2 rounded-lg border border-slate-300 mt-1"
                      />
                    </div>
                    <div>
                      <label className="font-bold text-slate-700">Email:</label>
                      <input
                        type="email"
                        value={newClientEmail}
                        onChange={(e) => setNewClientEmail(e.target.value)}
                        placeholder="info@company.ru"
                        className="w-full p-2 rounded-lg border border-slate-300 mt-1"
                      />
                    </div>
                    <div className="md:col-span-3">
                      <label className="font-bold text-slate-700">Контактное лицо:</label>
                      <input
                        type="text"
                        value={newClientContact}
                        onChange={(e) => setNewClientContact(e.target.value)}
                        placeholder="ФИО / должность представителя"
                        className="w-full p-2 rounded-lg border border-slate-300 mt-1"
                      />
                    </div>
                  </div>
                )}

                {newClientType === 'individual' && (
                  <div className="md:col-span-2 space-y-2 pt-2 border-t border-slate-200">
                    <div className="text-[10px] font-black uppercase text-slate-500">
                      Паспорт гражданина РФ (для бланков Договора-Заявки и Оферты):
                    </div>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                      <div>
                        <label className="font-bold text-slate-700">Серия:</label>
                        <input
                          type="text"
                          value={newClientPassportSeries}
                          onChange={(e) => setNewClientPassportSeries(e.target.value)}
                          placeholder="6500"
                          className="w-full p-2 rounded-lg border border-slate-300 mt-1 font-mono"
                        />
                      </div>
                      <div>
                        <label className="font-bold text-slate-700">Номер:</label>
                        <input
                          type="text"
                          value={newClientPassportNumber}
                          onChange={(e) => setNewClientPassportNumber(e.target.value)}
                          placeholder="794763"
                          className="w-full p-2 rounded-lg border border-slate-300 mt-1 font-mono"
                        />
                      </div>
                      <div>
                        <label className="font-bold text-slate-700">Дата выдачи:</label>
                        <input
                          type="text"
                          value={newClientPassportIssuedDate}
                          onChange={(e) => setNewClientPassportIssuedDate(e.target.value)}
                          placeholder="13.07.2001г."
                          className="w-full p-2 rounded-lg border border-slate-300 mt-1"
                        />
                      </div>
                      <div>
                        <label className="font-bold text-slate-700">Код подр.:</label>
                        <input
                          type="text"
                          value={newClientPassportCode}
                          onChange={(e) => setNewClientPassportCode(e.target.value)}
                          placeholder="662020"
                          className="w-full p-2 rounded-lg border border-slate-300 mt-1 font-mono"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="font-bold text-slate-700">Кем выдан:</label>
                      <input
                        type="text"
                        value={newClientPassportIssuedBy}
                        onChange={(e) => setNewClientPassportIssuedBy(e.target.value)}
                        placeholder="ОВД г.Верхняя Салда, по Свердловской области"
                        className="w-full p-2 rounded-lg border border-slate-300 mt-1"
                      />
                    </div>

                    <div>
                      <label className="font-bold text-slate-700">Адрес регистрации:</label>
                      <input
                        type="text"
                        value={newClientRegAddress}
                        onChange={(e) => setNewClientRegAddress(e.target.value)}
                        placeholder="Верхняя Салда, Энгельса 85 корп 2 кв 135"
                        className="w-full p-2 rounded-lg border border-slate-300 mt-1"
                      />
                    </div>

                    <div className="flex items-center gap-2 pt-1">
                      <input
                        type="checkbox"
                        id="passInCabin"
                        checked={newPassengerInCabin}
                        onChange={(e) => setNewPassengerInCabin(e.target.checked)}
                        className="w-4 h-4 rounded text-indigo-600"
                      />
                      <label htmlFor="passInCabin" className="font-bold text-slate-800">
                        Пассажир в кабине (Заказчик следует совместно с водителем в рейсе)
                      </label>
                    </div>
                  </div>
                )}
              </div>

              {/* Перевозчик */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 bg-slate-50 p-3 rounded-xl border border-slate-200">
                <div className="md:col-span-3 grid grid-cols-1 md:grid-cols-2 gap-2 pb-2 border-b border-slate-200">
                  <input
                    type="text"
                    value={newCarrierSearch}
                    onChange={(e) => setNewCarrierSearch(e.target.value)}
                    placeholder="🔍 Поиск перевозчика в CRM (название, ИНН)..."
                    className="w-full p-1.5 rounded-lg border border-slate-300 bg-white"
                  />
                  <select
                    value={newCarrierId || ''}
                    onChange={(e) => handleSelectCarrierFromCrm(e.target.value)}
                    className="w-full p-1.5 rounded-lg border border-slate-300 bg-white font-bold text-slate-800"
                  >
                    <option value="">
                      Выбрать перевозчика из CRM ({filteredCarriersForPicker.length})...
                    </option>
                    {filteredCarriersForPicker.map((cp) => (
                      <option key={cp.id} value={cp.id}>
                        {cp.type === 'supplier' ? '🚚 ' : ''}
                        {cp.name}
                        {cp.inn ? ` (ИНН ${cp.inn})` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="md:col-span-2">
                  <label className="font-bold text-slate-700">Перевозчик (ИП / Организация):</label>
                  <input
                    type="text"
                    value={newCarrierName}
                    onChange={(e) => setNewCarrierName(e.target.value)}
                    placeholder="Название перевозчика или выберите из CRM"
                    className="w-full p-2 rounded-lg border border-slate-300 mt-1"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700">ИНН Перевозчика:</label>
                  <input
                    type="text"
                    value={newCarrierInn}
                    onChange={(e) => setNewCarrierInn(e.target.value)}
                    placeholder="660000000000"
                    className="w-full p-2 rounded-lg border border-slate-300 mt-1 font-mono"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700">Водитель (ФИО):</label>
                  <input
                    type="text"
                    value={newCarrierDriverName}
                    onChange={(e) => setNewCarrierDriverName(e.target.value)}
                    placeholder="ФИО водителя"
                    className="w-full p-2 rounded-lg border border-slate-300 mt-1"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700">Автомобиль и кузов:</label>
                  <input
                    type="text"
                    value={newCarrierVehicle}
                    onChange={(e) => setNewCarrierVehicle(e.target.value)}
                    placeholder="Автоэвакуатор / тип ТС"
                    className="w-full p-2 rounded-lg border border-slate-300 mt-1"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700">Госномер ТС:</label>
                  <input
                    type="text"
                    value={newCarrierRegNumber}
                    onChange={(e) => setNewCarrierRegNumber(e.target.value)}
                    placeholder="А 000 АА 196"
                    className="w-full p-2 rounded-lg border border-slate-300 mt-1 font-mono"
                  />
                </div>
                <div className="md:col-span-3">
                  <label className="font-bold text-slate-700">
                    Телефон перевозчика / водителя:
                  </label>
                  <PhoneInput
                    value={newCarrierPhone}
                    onChange={(e) => setNewCarrierPhone(e.target.value)}
                    placeholder="+7 (922) 000-00-00"
                    className="w-full p-2 rounded-lg border border-slate-300 mt-1"
                  />
                </div>
              </div>

              {/* Маршрут и груз */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700">Адрес погрузки:</label>
                  <input
                    type="text"
                    value={newPickup}
                    onChange={(e) => setNewPickup(e.target.value)}
                    placeholder="Откуда"
                    className="w-full p-2 rounded-lg border border-slate-300 mt-1"
                    required
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700">Адрес выгрузки:</label>
                  <input
                    type="text"
                    value={newDelivery}
                    onChange={(e) => setNewDelivery(e.target.value)}
                    placeholder="Куда"
                    className="w-full p-2 rounded-lg border border-slate-300 mt-1"
                    required
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700">Дата и время подачи:</label>
                  <input
                    type="text"
                    value={newPickupDateTime}
                    onChange={(e) => setNewPickupDateTime(e.target.value)}
                    placeholder="Дата и время"
                    className="w-full p-2 rounded-lg border border-slate-300 mt-1"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700">Характер груза:</label>
                  <input
                    type="text"
                    value={newCargo}
                    onChange={(e) => setNewCargo(e.target.value)}
                    placeholder={
                      newClientType === 'legal'
                        ? 'Спецтехника / оборудование / груз'
                        : 'Личные (домашние) вещи'
                    }
                    className="w-full p-2 rounded-lg border border-slate-300 mt-1"
                  />
                </div>
              </div>

              {/* B2B параметры: наше юрлицо, договор, НДС, вес/объём/места, способ оплаты перевозчику */}
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2.5 bg-indigo-50/50 p-3 rounded-xl border border-indigo-200">
                <div className="sm:col-span-2">
                  <label className="font-bold text-slate-700">Наше юрлицо (экспедитор):</label>
                  <select
                    value={newLegalEntityId || legalEntities[0]?.id || ''}
                    onChange={(e) => setNewLegalEntityId(e.target.value)}
                    className="w-full p-2 rounded-lg border border-slate-300 bg-white mt-1 font-semibold"
                  >
                    {legalEntities.length === 0 ? (
                      <option value="">По умолчанию (настройки организации)</option>
                    ) : (
                      legalEntities.map((le) => (
                        <option key={le.id} value={le.id}>
                          {le.name}
                          {le.inn ? ` (ИНН ${le.inn})` : ''}
                        </option>
                      ))
                    )}
                  </select>
                </div>
                <div>
                  <label className="font-bold text-slate-700">Ставка НДС:</label>
                  <select
                    value={newVatRate}
                    onChange={(e) => setNewVatRate(e.target.value as 'none' | '5' | '7' | '20')}
                    className="w-full p-2 rounded-lg border border-slate-300 bg-white mt-1 font-semibold"
                  >
                    <option value="none">Без НДС</option>
                    <option value="5">НДС 5% (в т.ч.)</option>
                    <option value="7">НДС 7% (в т.ч.)</option>
                    <option value="20">НДС 20% (в т.ч.)</option>
                  </select>
                </div>
                <div>
                  <label className="font-bold text-slate-700">Оплата перевозчику:</label>
                  <select
                    value={newCarrierPaymentMethod}
                    onChange={(e) =>
                      setNewCarrierPaymentMethod(
                        e.target.value as 'bank_transfer' | 'card_sbp' | 'cash',
                      )
                    }
                    className="w-full p-2 rounded-lg border border-slate-300 bg-white mt-1 font-semibold"
                  >
                    <option value="bank_transfer">Безнал (р/с)</option>
                    <option value="card_sbp">Карта / СБП</option>
                    <option value="cash">Наличные</option>
                  </select>
                </div>
                <div>
                  <label className="font-bold text-slate-700">Договор №:</label>
                  <input
                    type="text"
                    value={newContractNumber}
                    onChange={(e) => setNewContractNumber(e.target.value)}
                    placeholder="Напр.: 14/2026"
                    className="w-full p-2 rounded-lg border border-slate-300 bg-white mt-1"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700">Дата договора:</label>
                  <input
                    type="date"
                    value={newContractDate}
                    onChange={(e) => setNewContractDate(e.target.value)}
                    className="w-full p-2 rounded-lg border border-slate-300 bg-white mt-1"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700">Вес (кг) / Объём (м³):</label>
                  <div className="grid grid-cols-2 gap-1.5 mt-1">
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={newCargoWeightKg}
                      onChange={(e) => setNewCargoWeightKg(e.target.value)}
                      placeholder="кг"
                      className="w-full p-2 rounded-lg border border-slate-300 bg-white font-mono"
                    />
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={newCargoVolumeM3}
                      onChange={(e) => setNewCargoVolumeM3(e.target.value)}
                      placeholder="м³"
                      className="w-full p-2 rounded-lg border border-slate-300 bg-white font-mono"
                    />
                  </div>
                </div>
                <div>
                  <label className="font-bold text-slate-700">Кол-во мест:</label>
                  <input
                    type="number"
                    min="0"
                    value={newCargoPlaces}
                    onChange={(e) => setNewCargoPlaces(e.target.value)}
                    placeholder="шт."
                    className="w-full p-2 rounded-lg border border-slate-300 bg-white mt-1 font-mono"
                  />
                </div>
              </div>

              {/* Финансы: клиент, перевозчик, схема оплаты */}
              <div className="bg-emerald-50/70 p-3 rounded-xl border border-emerald-300 space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="font-bold text-emerald-950 text-[11px] uppercase">
                    Финансовые условия рейса:
                  </span>
                  <div className="flex items-center gap-1 bg-white p-0.5 rounded-lg border border-emerald-200">
                    {(
                      [
                        { id: 'full_postpay', label: 'Постоплата (безнал)' },
                        { id: 'full_prepay', label: 'Предоплата 100%' },
                        { id: 'two_stage', label: '2 этапа + задаток' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setNewPaymentScheme(opt.id)}
                        className={`px-2 py-1 rounded text-[10.5px] font-bold cursor-pointer transition ${
                          newPaymentScheme === opt.id
                            ? 'bg-emerald-600 text-white'
                            : 'text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div>
                    <label className="font-bold text-slate-700">Сумма Заказчика (Всего):</label>
                    <input
                      type="number"
                      min="0"
                      value={newTotalClientPrice}
                      onChange={(e) => setNewTotalClientPrice(e.target.value)}
                      className="w-full p-2 rounded-lg border border-slate-300 mt-1 font-mono font-bold text-emerald-900"
                      placeholder="30000"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-700">Ставка перевозчика:</label>
                    <input
                      type="number"
                      min="0"
                      value={newCarrierFreightPrice}
                      onChange={(e) => setNewCarrierFreightPrice(e.target.value)}
                      className="w-full p-2 rounded-lg border border-slate-300 mt-1 font-mono font-bold text-slate-900"
                      placeholder="27000"
                    />
                  </div>
                  <div className="flex items-end">
                    <div className="w-full p-2 rounded-lg bg-white border border-emerald-300 font-mono font-black text-emerald-900 text-xs">
                      Маржа:{' '}
                      {calculateExpeditorMargin(
                        newTotalClientPrice,
                        newCarrierFreightPrice,
                      ).toLocaleString('ru-RU')}{' '}
                      ₽
                    </div>
                  </div>
                </div>

                {newPaymentScheme === 'two_stage' && (
                  <div className="space-y-2 pt-2 border-t border-emerald-200">
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      <div>
                        <label className="font-bold text-slate-700">Задаток клиента (₽):</label>
                        <input
                          type="number"
                          min="0"
                          value={newDepositAmount}
                          onChange={(e) => setNewDepositAmount(e.target.value)}
                          className="w-full p-2 rounded-lg border border-slate-300 mt-1 font-mono font-bold text-indigo-900"
                          placeholder="5000"
                        />
                      </div>
                      <div>
                        <label className="font-bold text-slate-700">1 этап (на погрузке):</label>
                        <input
                          type="number"
                          min="0"
                          value={newStage1Amount}
                          onChange={(e) => setNewStage1Amount(e.target.value)}
                          className="w-full p-2 rounded-lg border border-slate-300 mt-1 font-mono"
                          placeholder="20000"
                        />
                      </div>
                      <div>
                        <label className="font-bold text-slate-700">2 этап (на выгрузке):</label>
                        <input
                          type="number"
                          min="0"
                          value={newStage2Amount}
                          onChange={(e) => setNewStage2Amount(e.target.value)}
                          className="w-full p-2 rounded-lg border border-slate-300 mt-1 font-mono"
                          placeholder="50000"
                        />
                      </div>
                    </div>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={newDepositPaid}
                        onChange={(e) => setNewDepositPaid(e.target.checked)}
                        className="w-4 h-4 rounded text-emerald-600"
                      />
                      <span className="font-bold text-emerald-950 text-[11px]">
                        Задаток {Number(newDepositAmount || 0).toLocaleString('ru-RU')} ₽ уже внесён
                        клиентом
                      </span>
                    </label>
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t">
                <button
                  type="button"
                  onClick={() => setIsNewModalOpen(false)}
                  className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-800 rounded-xl font-bold cursor-pointer"
                >
                  Отмена
                </button>
                <button
                  type="submit"
                  disabled={createOrderMutation.isPending}
                  className="px-5 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl font-black cursor-pointer shadow"
                >
                  {createOrderMutation.isPending ? 'Создание...' : 'Создать рейс экспедитора'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── МОДАЛКА ПРОВОДКИ РЕЙСА ПО БАЗЕ ───────────────────────────────── */}
      {postingOrder && (
        <ExpeditorPostModal
          order={postingOrder}
          wallets={wallets}
          isPending={postToLedgerMutation.isPending}
          error={postError}
          onClose={() => {
            setPostingOrder(null);
            setPostError(null);
          }}
          onSubmit={(payload) => postToLedgerMutation.mutate({ id: postingOrder.id, payload })}
        />
      )}

      {/* ── ОКНО ПЕЧАТИ ДОКУМЕНТОВ ───────────────────────────────────────── */}
      {printDoc && (
        <ExpeditorPrintDocs
          order={printDoc.order}
          docType={printDoc.type}
          legalEntity={
            legalEntities.find((le) => le.id === printDoc.order.legal_entity_id) ||
            legalEntities[0] ||
            null
          }
          onClose={() => setPrintDoc(null)}
        />
      )}
    </div>
  );
};
