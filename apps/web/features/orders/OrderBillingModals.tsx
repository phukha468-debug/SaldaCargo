'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { OrderDriverOption, OrderItem, OrderVehicleOption } from './types';
import { formatRouteSummary, getOrderEffectiveClientName } from './utils';
import {
  DEFAULT_INVOICE_CITIES,
  LAST_TN_NUMBER_STORAGE_KEY,
  type InvoiceTemplateParts,
  formatInvoiceDescriptionFromParts,
  parseInvoiceDescriptionToParts,
  sanitizeTnValue,
  saveMaxStoredNumber,
  splitRouteEndpoints,
  stripLeadingCityPrefix,
} from './invoiceTemplateUtils';

const LAST_SELLER_STORAGE_KEY = 'salda_last_invoice_seller_id';
const SELLER_BY_CLIENT_PREFIX = 'salda_invoice_seller_';
const CONTRACT_STORAGE_PREFIX = 'salda_invoice_contract_';
const ROUTE_BY_CLIENT_PREFIX = 'salda_invoice_route_';
const RECENT_CITIES_STORAGE_KEY = 'salda_invoice_recent_cities';

interface LoadingPointOption {
  id?: string;
  name?: string;
  city?: string | null;
  structured_address?: { city?: string } | null;
}

function CityComboInput({
  value,
  options,
  placeholder,
  hasError,
  onChange,
}: {
  value: string;
  options: string[];
  placeholder: string;
  hasError: boolean;
  onChange: (val: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutsideClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        setShowAll(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [open]);

  const query = value.trim().toLowerCase();
  const isExactOption = options.some((opt) => opt.toLowerCase() === query);
  const filtered =
    showAll || !query || isExactOption
      ? options
      : options.filter((opt) => opt.toLowerCase().includes(query));

  return (
    <div ref={containerRef} className="relative w-full min-w-0">
      <div className="relative flex items-center">
        <input
          type="text"
          value={value}
          onFocus={() => {
            setOpen(true);
            setShowAll(false);
          }}
          onChange={(e) => {
            onChange(e.target.value);
            setOpen(true);
            setShowAll(false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setOpen(false);
              setShowAll(false);
            }
          }}
          placeholder={placeholder}
          className={`w-full min-w-0 bg-white border rounded pl-2 pr-5 py-1 text-[11.5px] text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500 ${
            hasError ? 'border-amber-400' : 'border-slate-300'
          }`}
        />
        <button
          type="button"
          tabIndex={-1}
          onMouseDown={(e) => {
            e.preventDefault();
            setOpen((prev) => {
              const next = !prev;
              setShowAll(next);
              return next;
            });
          }}
          title="Выбрать город из списка"
          className="absolute right-0.5 px-1 py-0.5 text-[10px] text-slate-400 hover:text-slate-700 cursor-pointer"
        >
          ▾
        </button>
      </div>
      {open && filtered.length > 0 && (
        <div className="absolute left-0 right-0 top-full mt-0.5 bg-white border border-slate-300 rounded-md shadow-lg z-30 max-h-44 overflow-y-auto py-0.5">
          {filtered.map((city) => {
            const isDefault = (DEFAULT_INVOICE_CITIES as readonly string[]).includes(city);
            const isSelected = city.toLowerCase() === query;
            return (
              <button
                key={city}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  onChange(city);
                  setOpen(false);
                  setShowAll(false);
                }}
                className={`w-full text-left px-2 py-1 text-[11px] flex items-center justify-between gap-1 cursor-pointer ${
                  isSelected
                    ? 'bg-indigo-50 text-indigo-700 font-bold'
                    : 'text-slate-800 hover:bg-slate-100'
                }`}
              >
                <span className="truncate">{city}</span>
                {isDefault && <span className="text-[9px] text-slate-400 shrink-0">осн.</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function extractShortVehicleBrand(raw: string | null | undefined): string {
  const trimmed = raw?.trim();
  if (!trimmed) return '';
  const inParens = trimmed.match(/\(([^)]+)\)/);
  if (inParens?.[1]?.trim()) {
    return inParens[1].trim();
  }
  return trimmed;
}

function formatVehicleLabel(brandRaw?: string | null, regRaw?: string | null): string {
  const brand = extractShortVehicleBrand(brandRaw);
  const reg = (regRaw || '').trim();
  if (brand && reg) return `${brand} №${reg}`;
  if (reg) return `№${reg}`;
  return brand;
}

function buildInitialVehicleLabel(order: OrderItem): string {
  return formatVehicleLabel(
    order.vehicle?.brand_name || order.vehicle?.short_name,
    order.vehicle?.reg_number,
  );
}

interface LegalEntityOption {
  id: string;
  name: string;
  inn: string | null;
  bank_account: string | null;
  bik: string | null;
  is_active: boolean | null;
}

export interface InvoiceFormDetails {
  sellerId: string | null;
  description: string;
  waybillNumber?: string;
  unit: string;
  quantity: number;
  unitPrice: string;
  amount: string;
  vatLabel: string;
}

function normalizeDecimalInput(raw: string): string {
  const cleaned = raw.replace(/\s+/g, '').replace(',', '.');
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return '0.00';
  return num.toFixed(2);
}

export function InvoiceDocModal({
  order,
  vehicles = [],
  drivers = [],
  loadingPoints = [],
  suggestedNextTn = '',
  invoiceNumberInput,
  setInvoiceNumberInput,
  invoiceDateInput,
  setInvoiceDateInput,
  onSave,
  onClose,
}: {
  order: OrderItem;
  vehicles?: OrderVehicleOption[];
  drivers?: OrderDriverOption[];
  loadingPoints?: unknown[];
  suggestedNextTn?: string;
  invoiceNumberInput: string;
  setInvoiceNumberInput: (v: string) => void;
  invoiceDateInput: string;
  setInvoiceDateInput: (v: string) => void;
  onSave: (isIssued: boolean, details?: InvoiceFormDetails, openPdf?: boolean) => void;
  onClose: () => void;
}) {
  const docs = order.billing_docs || {};
  const clientStorageKey = order.client?.id ? `${CONTRACT_STORAGE_PREFIX}${order.client.id}` : null;
  const sellerByClientKey = order.client?.id
    ? `${SELLER_BY_CLIENT_PREFIX}${order.client.id}`
    : null;
  const routeByClientKey = order.client?.id ? `${ROUTE_BY_CLIENT_PREFIX}${order.client.id}` : null;

  const orderDefaultParts = useMemo<InvoiceTemplateParts>(() => {
    let savedRoute: { from?: string; to?: string } | null = null;
    if (routeByClientKey && typeof window !== 'undefined') {
      try {
        const raw = window.localStorage.getItem(routeByClientKey);
        if (raw) savedRoute = JSON.parse(raw) as { from?: string; to?: string };
      } catch {
        // ignore
      }
    }

    const rawRouteText = (
      order.raw_parser_payload?.detected_route_summary ||
      formatRouteSummary(order) ||
      ''
    ).trim();
    const fromOrder = splitRouteEndpoints(rawRouteText);
    const isGenericLoading = /^погрузка$/i.test(fromOrder.from);

    const routeFrom =
      (!isGenericLoading ? fromOrder.from : '') ||
      order.loading_address_json?.city?.trim() ||
      savedRoute?.from?.trim() ||
      '';
    const routeTo =
      fromOrder.to || order.unloading_address_json?.city?.trim() || savedRoute?.to?.trim() || '';

    const tn =
      sanitizeTnValue(docs.waybill_number) ||
      sanitizeTnValue(order.waybill_number) ||
      sanitizeTnValue(suggestedNextTn);
    const vehicle = buildInitialVehicleLabel(order);
    const driver =
      (order.driver?.full_name || order.driver?.name || '').trim().split(/\s+/)[0] || '';
    let storedContract = '';
    if (clientStorageKey && typeof window !== 'undefined') {
      try {
        storedContract = window.localStorage.getItem(clientStorageKey) || '';
      } catch {
        // ignore
      }
    }
    const contract = (order.client?.default_contract_number || storedContract || '').trim();
    return { routeFrom, routeTo, tn, vehicle, driver, contract };
  }, [order, docs.waybill_number, suggestedNextTn, clientStorageKey, routeByClientKey]);

  const vehicleOptions = useMemo(() => {
    const set = new Set<string>();
    for (const v of vehicles) {
      const label = formatVehicleLabel(v.brand_name || v.short_name, v.reg_number);
      if (label) set.add(label);
    }
    const cur = buildInitialVehicleLabel(order);
    if (cur) set.add(cur);
    return Array.from(set);
  }, [vehicles, order]);

  const driverOptions = useMemo(() => {
    const set = new Set<string>();
    for (const d of drivers) {
      const surname = d.name?.trim().split(/\s+/)[0] || '';
      if (surname) set.add(surname);
    }
    const cur = (order.driver?.full_name || order.driver?.name || '').trim().split(/\s+/)[0] || '';
    if (cur) set.add(cur);
    return Array.from(set);
  }, [drivers, order]);

  const cityOptions = useMemo(() => {
    const set = new Set<string>(DEFAULT_INVOICE_CITIES);
    const addClean = (raw: string | null | undefined) => {
      const cleaned = stripLeadingCityPrefix(raw || '');
      if (cleaned) set.add(cleaned);
    };
    if (typeof window !== 'undefined') {
      try {
        const raw = window.localStorage.getItem(RECENT_CITIES_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            for (const c of parsed) {
              if (typeof c === 'string') addClean(c);
            }
          }
        }
      } catch {
        // ignore
      }
    }
    addClean(orderDefaultParts.routeFrom);
    addClean(orderDefaultParts.routeTo);
    for (const rawLp of loadingPoints) {
      if (!rawLp || typeof rawLp !== 'object') continue;
      const lp = rawLp as LoadingPointOption;
      addClean(lp.city || lp.structured_address?.city || '');
    }
    return Array.from(set);
  }, [loadingPoints, orderDefaultParts.routeFrom, orderDefaultParts.routeTo]);

  const initialParts = useMemo<InvoiceTemplateParts>(() => {
    if (docs.invoice_description?.trim()) {
      return parseInvoiceDescriptionToParts(docs.invoice_description, orderDefaultParts);
    }
    return orderDefaultParts;
  }, [docs.invoice_description, orderDefaultParts]);

  const defaultDescription = useMemo(
    () => formatInvoiceDescriptionFromParts(orderDefaultParts),
    [orderDefaultParts],
  );

  const initialPrice = useMemo(() => {
    if (docs.invoice_price != null && docs.invoice_price !== '') {
      return String(docs.invoice_price);
    }
    return order.price_without_vat ? String(order.price_without_vat) : '';
  }, [docs.invoice_price, order.price_without_vat]);

  const initialQty = useMemo(() => {
    if (
      typeof docs.invoice_qty === 'number' &&
      Number.isFinite(docs.invoice_qty) &&
      docs.invoice_qty > 0
    ) {
      return String(docs.invoice_qty);
    }
    return '1';
  }, [docs.invoice_qty]);

  const initialAmount = useMemo(() => {
    if (docs.invoice_amount != null && docs.invoice_amount !== '') {
      return String(docs.invoice_amount);
    }
    if (initialPrice) {
      const q = Number(initialQty) || 1;
      const p = Number(initialPrice.replace(',', '.')) || 0;
      return String(Number((q * p).toFixed(2)));
    }
    return '';
  }, [docs.invoice_amount, initialPrice, initialQty]);

  const [sellers, setSellers] = useState<LegalEntityOption[]>([]);
  const [sellerId, setSellerId] = useState<string>(docs.invoice_seller_id || '');
  const [tplParts, setTplParts] = useState<InvoiceTemplateParts>(initialParts);
  const [description, setDescription] = useState<string>(
    docs.invoice_description?.trim() || formatInvoiceDescriptionFromParts(initialParts),
  );
  const [unit, setUnit] = useState<string>(docs.invoice_unit ?? '');
  const [qtyInput, setQtyInput] = useState<string>(initialQty);
  const [priceInput, setPriceInput] = useState<string>(initialPrice);
  const [amountInput, setAmountInput] = useState<string>(initialAmount);
  const [vatLabel, setVatLabel] = useState<string>(docs.invoice_vat_label || 'Без НДС.');

  const updateTemplateField = (field: keyof InvoiceTemplateParts, value: string) => {
    setTplParts((prev) => {
      const next = { ...prev, [field]: value };
      setDescription(formatInvoiceDescriptionFromParts(next));
      return next;
    });
  };

  useEffect(() => {
    let cancelled = false;
    fetch('/api/organization/legal-entities')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        const list: LegalEntityOption[] = Array.isArray(data.items)
          ? data.items
          : Array.isArray(data.legal_entities)
            ? data.legal_entities
            : Array.isArray(data.entities)
              ? data.entities
              : Array.isArray(data)
                ? data
                : [];
        const activeList = list.filter((e) => e.is_active !== false);
        const usable = activeList.length > 0 ? activeList : list;
        setSellers(usable);

        if (!docs.invoice_seller_id && usable.length > 0) {
          let storedForClient = '';
          let storedGlobal = '';
          try {
            if (sellerByClientKey) {
              storedForClient = window.localStorage.getItem(sellerByClientKey) || '';
            }
            storedGlobal = window.localStorage.getItem(LAST_SELLER_STORAGE_KEY) || '';
          } catch {
            // ignore storage errors
          }
          const matched =
            (storedForClient ? usable.find((e) => e.id === storedForClient) : null) ||
            (storedGlobal ? usable.find((e) => e.id === storedGlobal) : null) ||
            usable.find((e) => Boolean(e.bank_account && e.bik)) ||
            usable[0];
          if (matched) setSellerId(matched.id);
        }
      })
      .catch(() => {
        // Если нет прав на чтение списка юрлиц — сервер подставит активное юрлицо организации
      });

    return () => {
      cancelled = true;
    };
  }, [docs.invoice_seller_id, sellerByClientKey]);

  const selectedSeller = useMemo(
    () => sellers.find((s) => s.id === sellerId) || null,
    [sellers, sellerId],
  );

  const handleQtyChange = (val: string) => {
    setQtyInput(val);
    const q = Number(val.replace(',', '.'));
    const p = Number(priceInput.replace(/\s+/g, '').replace(',', '.'));
    if (Number.isFinite(q) && Number.isFinite(p)) {
      setAmountInput(String(Number((q * p).toFixed(2))));
    }
  };

  const handlePriceChange = (val: string) => {
    setPriceInput(val);
    const q = Number(qtyInput.replace(',', '.')) || 1;
    const p = Number(val.replace(/\s+/g, '').replace(',', '.'));
    if (Number.isFinite(p)) {
      setAmountInput(String(Number((q * p).toFixed(2))));
    }
  };

  const buildPayload = (): InvoiceFormDetails => {
    const qtyNum = Number(qtyInput.replace(',', '.'));
    const safeQty = Number.isFinite(qtyNum) && qtyNum > 0 ? qtyNum : 1;
    if (sellerId) {
      try {
        window.localStorage.setItem(LAST_SELLER_STORAGE_KEY, sellerId);
        if (sellerByClientKey) {
          window.localStorage.setItem(sellerByClientKey, sellerId);
        }
      } catch {
        // ignore
      }
    }
    if (clientStorageKey && tplParts.contract.trim()) {
      try {
        window.localStorage.setItem(clientStorageKey, tplParts.contract.trim());
      } catch {
        // ignore
      }
    }
    const fromVal = stripLeadingCityPrefix(tplParts.routeFrom);
    const toVal = stripLeadingCityPrefix(tplParts.routeTo);
    if (routeByClientKey && (fromVal || toVal)) {
      try {
        window.localStorage.setItem(routeByClientKey, JSON.stringify({ from: fromVal, to: toVal }));
      } catch {
        // ignore
      }
    }
    if (fromVal || toVal) {
      try {
        const raw = window.localStorage.getItem(RECENT_CITIES_STORAGE_KEY);
        const existing: string[] = raw ? JSON.parse(raw) : [];
        const next = Array.from(
          new Set([fromVal, toVal, ...(Array.isArray(existing) ? existing : [])].filter(Boolean)),
        ).slice(0, 20);
        window.localStorage.setItem(RECENT_CITIES_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
    }
    const tnVal = tplParts.tn.trim();
    if (tnVal) {
      saveMaxStoredNumber(LAST_TN_NUMBER_STORAGE_KEY, tnVal);
    }
    return {
      sellerId: sellerId || null,
      description: description.trim() || defaultDescription,
      waybillNumber: tnVal || undefined,
      unit: unit.trim(),
      quantity: safeQty,
      unitPrice: normalizeDecimalInput(priceInput || amountInput || '0'),
      amount: normalizeDecimalInput(amountInput || priceInput || '0'),
      vatLabel,
    };
  };

  const effectiveClientName =
    getOrderEffectiveClientName(order) || order.client?.name || 'Клиент не указан';

  return (
    <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 z-50">
      <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-4 shadow-xl space-y-3 text-xs max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between border-b border-slate-100 pb-2">
          <div className="font-bold text-slate-900 text-sm flex items-center gap-1.5 truncate">
            <span>🧾 Счёт на оплату:</span>
            <span className="text-indigo-600 font-black">
              {order.trip?.trip_number
                ? `Рейс № ${order.trip.trip_number}`
                : `Заявка № ${order.base_doc_number || order.order_number}`}
            </span>
            {order.base_doc_number &&
              (order.base_doc_number.includes('/') || order.base_doc_number.includes('\\')) && (
                <span className="px-1 py-0.2 bg-indigo-50 text-indigo-700 border border-indigo-200 rounded text-[9.5px] font-bold">
                  ЭПЭ {order.base_doc_number}
                </span>
              )}
          </div>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700 font-bold text-base cursor-pointer"
          >
            ✕
          </button>
        </div>

        <div className="text-[11px] text-slate-600 font-medium flex items-center justify-between gap-2 bg-slate-50 border border-slate-200/80 rounded-lg px-2.5 py-1.5">
          <span className="truncate font-semibold text-slate-800" title={effectiveClientName}>
            Покупатель: {effectiveClientName}
          </span>
          <span className="shrink-0 text-slate-500">
            Ставка:{' '}
            <strong className="text-slate-900">
              {order.price_without_vat
                ? `${Number(order.price_without_vat).toLocaleString('ru-RU')} ₽`
                : '—'}
            </strong>
          </span>
        </div>

        <div className="space-y-2.5">
          {sellers.length > 0 && (
            <div>
              <label className="text-[10.5px] font-bold text-slate-700 block mb-1">
                Продавец (юрлицо организации)
              </label>
              <select
                value={sellerId}
                onChange={(e) => setSellerId(e.target.value)}
                className="w-full bg-slate-50 border border-slate-300 rounded px-2.5 py-1.5 text-xs font-semibold text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              >
                {sellers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                    {s.inn ? ` (ИНН ${s.inn})` : ''}
                  </option>
                ))}
              </select>
              {selectedSeller && (!selectedSeller.bank_account || !selectedSeller.bik) && (
                <p className="text-[10.5px] text-amber-700 mt-1">
                  У выбранного юрлица не заполнены р/с или БИК — добавьте их в «Настройки →
                  Юридические лица».
                </p>
              )}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="text-[10.5px] font-bold text-slate-700 block mb-1">
                Номер счёта
              </label>
              <input
                type="text"
                autoFocus
                value={invoiceNumberInput}
                onChange={(e) => setInvoiceNumberInput(e.target.value)}
                placeholder="Например, 170"
                className="w-full bg-slate-50 border border-slate-300 rounded px-2.5 py-1.5 text-xs font-mono font-bold text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </div>
            <div>
              <label className="text-[10.5px] font-bold text-slate-700 block mb-1">
                Дата счёта
              </label>
              <input
                type="date"
                value={invoiceDateInput}
                onChange={(e) => setInvoiceDateInput(e.target.value)}
                className="w-full bg-slate-50 border border-slate-300 rounded px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </div>
          </div>

          <div className="space-y-2 bg-slate-50/80 border border-slate-200 rounded-lg p-2.5">
            <div className="flex items-center justify-between">
              <label className="text-[10.5px] font-bold text-slate-700">
                Шаблон «Наименования» (обязательные поля)
              </label>
              <button
                type="button"
                onClick={() => {
                  setTplParts(orderDefaultParts);
                  setDescription(defaultDescription);
                }}
                className="text-[10.5px] text-indigo-600 hover:underline font-semibold cursor-pointer"
              >
                Заполнить по рейсу
              </button>
            </div>

            <div className="grid grid-cols-12 gap-1.5 items-end">
              <div className="col-span-8">
                <label className="text-[10px] font-semibold text-slate-500 block mb-0.5">
                  1. Маршрут (Откуда — Куда)
                </label>
                <div className="flex items-center gap-1">
                  <CityComboInput
                    value={tplParts.routeFrom}
                    options={cityOptions}
                    placeholder="Погрузка (город)"
                    hasError={!tplParts.routeFrom.trim()}
                    onChange={(val) => updateTemplateField('routeFrom', val)}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setTplParts((prev) => {
                        const next = {
                          ...prev,
                          routeFrom: prev.routeTo,
                          routeTo: prev.routeFrom,
                        };
                        setDescription(formatInvoiceDescriptionFromParts(next));
                        return next;
                      });
                    }}
                    title="Поменять города местами"
                    className="px-1.5 py-1 bg-white border border-slate-300 hover:bg-slate-100 rounded text-[11px] font-bold text-slate-600 shrink-0 cursor-pointer"
                  >
                    ⇄
                  </button>
                  <CityComboInput
                    value={tplParts.routeTo}
                    options={cityOptions}
                    placeholder="Выгрузка (город)"
                    hasError={!tplParts.routeTo.trim()}
                    onChange={(val) => updateTemplateField('routeTo', val)}
                  />
                </div>
              </div>
              <div className="col-span-4">
                <label className="text-[10px] font-semibold text-slate-500 block mb-0.5">
                  2. ТН № (можно 2–3)
                </label>
                <input
                  type="text"
                  value={tplParts.tn}
                  onChange={(e) => updateTemplateField('tn', e.target.value)}
                  placeholder="272, 273, 274"
                  className={`w-full bg-white border rounded px-2 py-1 text-[11.5px] font-mono text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500 ${
                    !tplParts.tn.trim() ? 'border-amber-400' : 'border-slate-300'
                  }`}
                />
              </div>
            </div>

            <div className="grid grid-cols-12 gap-1.5">
              <div className="col-span-5">
                <label className="text-[10px] font-semibold text-slate-500 block mb-0.5">
                  3. а/м (марка и №)
                </label>
                <input
                  type="text"
                  list="invoice-vehicle-options"
                  value={tplParts.vehicle}
                  onChange={(e) => updateTemplateField('vehicle', e.target.value)}
                  placeholder="Валдай №О188ТА196"
                  className={`w-full bg-white border rounded px-2 py-1 text-[11.5px] text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500 ${
                    !tplParts.vehicle.trim() ? 'border-amber-400' : 'border-slate-300'
                  }`}
                />
                <datalist id="invoice-vehicle-options">
                  {vehicleOptions.map((v) => (
                    <option key={v} value={v} />
                  ))}
                </datalist>
              </div>
              <div className="col-span-4">
                <label className="text-[10px] font-semibold text-slate-500 block mb-0.5">
                  4. вод. (фамилия)
                </label>
                <input
                  type="text"
                  list="invoice-driver-options"
                  value={tplParts.driver}
                  onChange={(e) => updateTemplateField('driver', e.target.value)}
                  placeholder="Насртдинов"
                  className={`w-full bg-white border rounded px-2 py-1 text-[11.5px] text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500 ${
                    !tplParts.driver.trim() ? 'border-amber-400' : 'border-slate-300'
                  }`}
                />
                <datalist id="invoice-driver-options">
                  {driverOptions.map((d) => (
                    <option key={d} value={d} />
                  ))}
                </datalist>
              </div>
              <div className="col-span-3">
                <label className="text-[10px] font-semibold text-slate-500 block mb-0.5">
                  5. Договор №
                </label>
                <input
                  type="text"
                  value={tplParts.contract}
                  onChange={(e) => updateTemplateField('contract', e.target.value)}
                  placeholder="10676"
                  className={`w-full bg-white border rounded px-2 py-1 text-[11.5px] font-mono font-bold text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500 ${
                    !tplParts.contract.trim() ? 'border-amber-400' : 'border-slate-300'
                  }`}
                />
              </div>
            </div>

            <div>
              <label className="text-[10px] font-semibold text-slate-500 block mb-0.5">
                Итоговое наименование в счёте
              </label>
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Транспортные услуги по маршруту..."
                className="w-full bg-white border border-slate-300 rounded px-2.5 py-1.5 text-xs text-slate-900 leading-relaxed focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-4 gap-2">
            <div>
              <label className="text-[10.5px] font-bold text-slate-700 block mb-1">Ед. изм</label>
              <input
                type="text"
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
                placeholder="пусто"
                className="w-full bg-slate-50 border border-slate-300 rounded px-2 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </div>
            <div>
              <label className="text-[10.5px] font-bold text-slate-700 block mb-1">Кол-во</label>
              <input
                type="number"
                min="0.01"
                step="1"
                value={qtyInput}
                onChange={(e) => handleQtyChange(e.target.value)}
                className="w-full bg-slate-50 border border-slate-300 rounded px-2 py-1.5 text-xs font-mono text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </div>
            <div>
              <label className="text-[10.5px] font-bold text-slate-700 block mb-1">Цена, ₽</label>
              <input
                type="number"
                step="0.01"
                value={priceInput}
                onChange={(e) => handlePriceChange(e.target.value)}
                placeholder="25000"
                className="w-full bg-slate-50 border border-slate-300 rounded px-2 py-1.5 text-xs font-mono font-bold text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </div>
            <div>
              <label className="text-[10.5px] font-bold text-slate-700 block mb-1">Сумма, ₽</label>
              <input
                type="number"
                step="0.01"
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                placeholder="25000"
                className="w-full bg-slate-50 border border-slate-300 rounded px-2 py-1.5 text-xs font-mono font-bold text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </div>
          </div>

          <div>
            <label className="text-[10.5px] font-bold text-slate-700 block mb-1">
              Примечание НДС
            </label>
            <select
              value={vatLabel}
              onChange={(e) => setVatLabel(e.target.value)}
              className="w-full bg-slate-50 border border-slate-300 rounded px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
            >
              <option value="Без НДС.">Без НДС.</option>
              <option value="В т.ч. НДС 5%.">В т.ч. НДС 5%.</option>
              <option value="В т.ч. НДС 7%.">В т.ч. НДС 7%.</option>
              <option value="В т.ч. НДС 20%.">В т.ч. НДС 20%.</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-slate-100">
          <button
            type="button"
            onClick={() => onSave(false)}
            className="px-2 py-1 text-rose-600 hover:bg-rose-50 rounded text-xs font-bold cursor-pointer"
          >
            Снять счёт
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded text-xs font-bold cursor-pointer"
            >
              Отмена
            </button>
            <button
              type="button"
              onClick={() => {
                const payload = buildPayload();
                if (payload.description.includes('___')) {
                  alert(
                    'Заполните все обязательные поля шаблона: маршрут, ТН №, а/м, водитель и договор.',
                  );
                  return;
                }
                onSave(true, payload, false);
              }}
              className="px-3 py-1.5 bg-slate-800 hover:bg-slate-900 text-white rounded text-xs font-bold cursor-pointer"
            >
              Сохранить
            </button>
            <button
              type="button"
              onClick={() => {
                const payload = buildPayload();
                if (payload.description.includes('___')) {
                  alert(
                    'Заполните все обязательные поля шаблона: маршрут, ТН №, а/м, водитель и договор.',
                  );
                  return;
                }
                onSave(true, payload, true);
              }}
              className="px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded text-xs font-bold shadow-xs cursor-pointer"
            >
              🖨️ Сохранить и PDF
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function WaybillDocModal({
  order,
  waybillTypeInput,
  setWaybillTypeInput,
  waybillNumberInput,
  setWaybillNumberInput,
  waybillDeliveredInput,
  setWaybillDeliveredInput,
  onSave,
  onClose,
}: {
  order: OrderItem;
  waybillTypeInput: 'paper' | 'etrn';
  setWaybillTypeInput: (v: 'paper' | 'etrn') => void;
  waybillNumberInput: string;
  setWaybillNumberInput: (v: string) => void;
  waybillDeliveredInput: boolean;
  setWaybillDeliveredInput: (v: boolean) => void;
  onSave: (isReset: boolean) => void;
  onClose: () => void;
}) {
  return (
    <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 z-50">
      <div className="bg-white border border-slate-200 rounded-xl max-w-sm w-full p-4 shadow-xl space-y-3 text-xs">
        <div className="flex items-center justify-between border-b border-slate-100 pb-2">
          <div className="font-bold text-slate-900 text-sm flex items-center gap-1.5 truncate">
            <span>📄 Транспортная накладная:</span>
            <span className="text-indigo-600 font-black">
              {order.trip?.trip_number
                ? `Рейс № ${order.trip.trip_number}`
                : `Заявка № ${order.base_doc_number || order.order_number}`}
            </span>
          </div>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700 font-bold text-base cursor-pointer"
          >
            ✕
          </button>
        </div>

        <div className="text-[11px] text-slate-500 font-medium">
          {order.client?.name} • Авто: {order.vehicle?.reg_number || '—'}
        </div>

        <div className="space-y-2.5">
          <div>
            <label className="text-[10.5px] font-bold text-slate-700 block mb-1">
              Формат накладной (строго один)
            </label>
            <div className="grid grid-cols-2 gap-1.5 bg-slate-100 p-1 rounded-lg">
              <button
                type="button"
                onClick={() => setWaybillTypeInput('paper')}
                className={`py-1 rounded text-xs font-bold transition cursor-pointer ${
                  waybillTypeInput === 'paper'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                📄 Бумажная ТрН
              </button>
              <button
                type="button"
                onClick={() => setWaybillTypeInput('etrn')}
                className={`py-1 rounded text-xs font-bold transition cursor-pointer ${
                  waybillTypeInput === 'etrn'
                    ? 'bg-purple-600 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                ⚡ Электронная (ЭТрН)
              </button>
            </div>
          </div>

          <div>
            <label className="text-[10.5px] font-bold text-slate-700 block mb-1">
              Номер накладной (ТрН / ЭТрН)
            </label>
            <input
              type="text"
              value={waybillNumberInput}
              onChange={(e) => setWaybillNumberInput(e.target.value)}
              placeholder="Например, 1664 или ТрН-26/1664"
              className="w-full bg-slate-50 border border-slate-300 rounded px-2.5 py-1.5 text-xs font-mono font-bold text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
            />
          </div>

          <label className="flex items-center gap-2 p-2 bg-slate-50 border border-slate-200 rounded-lg cursor-pointer">
            <input
              type="checkbox"
              checked={waybillDeliveredInput}
              onChange={(e) => setWaybillDeliveredInput(e.target.checked)}
              className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
            />
            <span className="text-[11px] font-bold text-slate-800">
              {waybillTypeInput === 'paper'
                ? 'Оригинал ТрН сдан водителем'
                : 'ЭТрН подписана в ЭДО'}
            </span>
          </label>
        </div>

        <div className="flex items-center justify-between pt-2 border-t border-slate-100">
          <button
            type="button"
            onClick={() => onSave(true)}
            className="px-2 py-1 text-rose-600 hover:bg-rose-50 rounded text-xs font-bold cursor-pointer"
          >
            Снять отметку
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded text-xs font-bold cursor-pointer"
            >
              Отмена
            </button>
            <button
              type="button"
              onClick={() => onSave(false)}
              className="px-3.5 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded text-xs font-bold shadow-xs cursor-pointer"
            >
              Сохранить
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function EpeDocModal({
  order,
  epeNumberInput,
  setEpeNumberInput,
  epeReceivedInput,
  setEpeReceivedInput,
  onSave,
  onClose,
}: {
  order: OrderItem;
  epeNumberInput: string;
  setEpeNumberInput: (v: string) => void;
  epeReceivedInput: boolean;
  setEpeReceivedInput: (v: boolean) => void;
  onSave: (isReset: boolean) => void;
  onClose: () => void;
}) {
  return (
    <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 z-50">
      <div className="bg-white border border-slate-200 rounded-xl max-w-sm w-full p-4 shadow-xl space-y-3 text-xs">
        <div className="flex items-center justify-between border-b border-slate-100 pb-2">
          <div className="font-bold text-slate-900 text-sm flex items-center gap-1.5 truncate">
            <span>📥 ЭПЭ в ЭДО:</span>
            <span className="text-indigo-600 font-black">
              {order.trip?.trip_number
                ? `Рейс № ${order.trip.trip_number}`
                : `Заявка № ${order.order_number}`}
            </span>
          </div>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700 font-bold text-base cursor-pointer"
          >
            ✕
          </button>
        </div>

        <div className="text-[11px] text-slate-500 font-medium">
          {order.client?.name} • Электронное поручение экспедитору
        </div>

        <div className="space-y-2.5">
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-[10.5px] font-bold text-slate-700">Номер ЭПЭ</label>
              <button
                type="button"
                onClick={() => {
                  if (!epeNumberInput.includes('/2026') && !epeNumberInput.includes('\\2026')) {
                    setEpeNumberInput(epeNumberInput ? `${epeNumberInput}/2026` : '793/2026');
                  }
                }}
                className="text-[9.5px] text-indigo-600 hover:text-indigo-800 font-bold cursor-pointer"
              >
                + /2026
              </button>
            </div>
            <input
              type="text"
              value={epeNumberInput}
              onChange={(e) => setEpeNumberInput(e.target.value)}
              placeholder="Например, 793/2026"
              className="w-full bg-slate-50 border border-slate-300 rounded px-2.5 py-1.5 text-xs font-mono font-bold text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
            />
            <span className="text-[10px] text-slate-400 mt-1 block">
              Номер зафиксируется в заявке и отобразится во всех разделах.
            </span>
          </div>

          <label className="flex items-center gap-2 p-2 bg-emerald-50/70 border border-emerald-200 rounded-lg cursor-pointer">
            <input
              type="checkbox"
              checked={epeReceivedInput}
              onChange={(e) => setEpeReceivedInput(e.target.checked)}
              className="rounded border-emerald-400 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
            />
            <span className="text-[11px] font-bold text-emerald-900">
              ЭПЭ поступило и доступно в ЭДО
            </span>
          </label>
        </div>

        <div className="flex items-center justify-between pt-2 border-t border-slate-100">
          <button
            type="button"
            onClick={() => onSave(true)}
            className="px-2 py-1 text-rose-600 hover:bg-rose-50 rounded text-xs font-bold cursor-pointer"
          >
            Снять ЭПЭ
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded text-xs font-bold cursor-pointer"
            >
              Отмена
            </button>
            <button
              type="button"
              onClick={() => onSave(false)}
              className="px-3.5 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded text-xs font-bold shadow-xs cursor-pointer"
            >
              Сохранить
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
