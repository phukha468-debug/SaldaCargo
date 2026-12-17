import { NextResponse } from 'next/server';
import { createWebApiHandler } from '@/lib/api';
import { createAdminClient } from '@/lib/supabase/admin';
import {
  buildDefaultInvoiceDescription,
  generateInvoiceHtml,
  type InvoicePartyDetails,
} from '@saldacargo/domain-service';
import type { BillingDocsWorkflow } from '@/features/orders/types';

interface CounterpartyRow {
  name?: string | null;
  legal_address?: string | null;
  inn?: string | null;
  kpp?: string | null;
  bank_account?: string | null;
  corr_account?: string | null;
  bik?: string | null;
  bank_name?: string | null;
  default_contract_number?: string | null;
}

interface LegalEntityRow {
  id: string;
  name: string;
  legal_address: string | null;
  inn: string | null;
  kpp: string | null;
  bank_account: string | null;
  corr_account: string | null;
  bik: string | null;
  bank_name: string | null;
  tax_regime: string | null;
  is_active: boolean | null;
}

interface OrderDocRow {
  id: string;
  organization_id: string;
  order_number: number;
  base_doc_number: string | null;
  waybill_number: string | null;
  price_without_vat: number | string | null;
  raw_parser_payload: {
    billing_docs?: BillingDocsWorkflow;
    detected_route_summary?: string;
    routes?: Array<{
      loading_city?: string;
      loadingCity?: string;
      unloading_city?: string;
      unloadingCity?: string;
    }>;
  } | null;
  loading_address_json: { city?: string; raw?: string; address?: string } | null;
  unloading_address_json: { city?: string; raw?: string; address?: string } | null;
  client: CounterpartyRow | null;
  vehicle: {
    reg_number?: string | null;
    short_name?: string | null;
  } | null;
  driver: { name?: string | null } | null;
}

function buildRouteTextFromOrder(order: OrderDocRow): string {
  const detected = order.raw_parser_payload?.detected_route_summary?.trim();
  if (detected) return detected;

  const firstRoute = order.raw_parser_payload?.routes?.[0];
  const from =
    firstRoute?.loading_city ||
    firstRoute?.loadingCity ||
    order.loading_address_json?.city ||
    order.loading_address_json?.raw ||
    '';
  const to =
    firstRoute?.unloading_city ||
    firstRoute?.unloadingCity ||
    order.unloading_address_json?.city ||
    order.unloading_address_json?.raw ||
    '';

  if (from && to) return `${from} - ${to}`;
  return from || to || '';
}

function normalizeMoneyString(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '0.00';
  const num =
    typeof value === 'number' ? value : Number(String(value).replace(/\s+/g, '').replace(',', '.'));
  if (!Number.isFinite(num)) return '0.00';
  return num.toFixed(2);
}

export const GET = createWebApiHandler<undefined, Record<string, string>, { id: string }>(
  {
    requireAuth: true,
    routeName: 'GET /api/orders/[id]/docs/invoice',
  },
  async ({ auth, params, query }) => {
    const orderId = params?.id;
    if (!orderId) {
      return NextResponse.json({ error: 'Не указан ID заявки' }, { status: 400 });
    }

    const querySellerId = query?.sellerId || null;
    const supabase = createAdminClient();

    const { data: orderData, error: orderErr } = await supabase
      .from('orders')
      .select(
        `
        id,
        organization_id,
        order_number,
        base_doc_number,
        waybill_number,
        price_without_vat,
        raw_parser_payload,
        loading_address_json,
        unloading_address_json,
        client:counterparties!orders_client_id_fkey(
          name, legal_address, inn, kpp, bank_account, corr_account, bik, bank_name
        ),
        vehicle:assets(reg_number, short_name),
        driver:users!orders_assigned_driver_id_fkey(name)
      `,
      )
      .eq('id', orderId)
      .eq('organization_id', auth.organizationId)
      .single();

    if (orderErr || !orderData) {
      if (orderErr) {
        console.error('[GET /api/orders/[id]/docs/invoice] order lookup error:', orderErr.message);
      }
      return NextResponse.json({ error: 'Заявка не найдена' }, { status: 404 });
    }

    const order = orderData as unknown as OrderDocRow;
    const docs = order.raw_parser_payload?.billing_docs || {};

    const { data: legalEntities } = await supabase
      .from('legal_entities')
      .select(
        'id, name, legal_address, inn, kpp, bank_account, corr_account, bik, bank_name, tax_regime, is_active',
      )
      .eq('organization_id', auth.organizationId)
      .order('is_active', { ascending: false })
      .order('name', { ascending: true });

    const entities = (legalEntities || []) as unknown as LegalEntityRow[];
    const targetSellerId = querySellerId || docs.invoice_seller_id || null;
    const selectedSeller =
      (targetSellerId ? entities.find((e) => e.id === targetSellerId) : null) ||
      entities.find((e) => e.is_active !== false && Boolean(e.bank_account && e.bik)) ||
      entities.find((e) => e.is_active !== false) ||
      entities[0] ||
      null;

    const seller: InvoicePartyDetails = {
      name: selectedSeller?.name || '',
      address: selectedSeller?.legal_address || '',
      inn: selectedSeller?.inn || '',
      kpp: selectedSeller?.kpp || '',
      bankAccount: selectedSeller?.bank_account || '',
      corrAccount: selectedSeller?.corr_account || '',
      bik: selectedSeller?.bik || '',
      bankName: selectedSeller?.bank_name || '',
    };

    const buyer: InvoicePartyDetails = {
      name: order.client?.name || '',
      address: order.client?.legal_address || '',
      inn: order.client?.inn || '',
      kpp: order.client?.kpp || '',
      bankAccount: order.client?.bank_account || '',
      corrAccount: order.client?.corr_account || '',
      bik: order.client?.bik || '',
      bankName: order.client?.bank_name || '',
    };

    const todayIso = new Date().toISOString().slice(0, 10);
    const invoiceNumber =
      docs.invoice_number?.trim() || order.base_doc_number?.trim() || String(order.order_number);
    const invoiceDate = docs.invoice_date?.trim() || todayIso;

    const defaultDescription = buildDefaultInvoiceDescription({
      routeText: buildRouteTextFromOrder(order),
      waybillNumber: docs.waybill_number || order.waybill_number || null,
      vehicleBrand: order.vehicle?.short_name || null,
      vehicleRegNumber: order.vehicle?.reg_number || null,
      driverName: order.driver?.name || null,
      contractNumber: order.client?.default_contract_number || null,
    });

    const description = docs.invoice_description?.trim() || defaultDescription;
    const quantity =
      typeof docs.invoice_qty === 'number' &&
      Number.isFinite(docs.invoice_qty) &&
      docs.invoice_qty > 0
        ? docs.invoice_qty
        : 1;
    const basePrice = normalizeMoneyString(docs.invoice_price ?? order.price_without_vat);
    const baseAmount = normalizeMoneyString(
      docs.invoice_amount ?? (Number(basePrice) * quantity).toFixed(2),
    );

    const html = generateInvoiceHtml({
      invoiceNumber,
      invoiceDate,
      seller,
      buyer,
      items: [
        {
          description,
          unit: docs.invoice_unit ?? '',
          quantity,
          unitPrice: basePrice,
          amount: baseAmount,
        },
      ],
      vatLabel: docs.invoice_vat_label ?? 'Без НДС.',
    });

    return new Response(html, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  },
);
