/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextResponse } from 'next/server';
import { createWebApiHandler } from '@/lib/api';
import { createAdminClient } from '@/lib/supabase/admin';
import {
  calculateVatIncluded,
  createExpeditorOrderSchema,
  getDefaultPaymentTerms,
  type ExpeditorCounterparty,
  type ExpeditorLegalEntity,
  type ExpeditorWallet,
} from './schemas';

export type { ExpeditorCounterparty, ExpeditorLegalEntity, ExpeditorWallet };

export type ExpeditorDocument = {
  id: string;
  category: 'client' | 'carrier' | 'vehicle' | 'finance';
  name: string;
  url?: string;
  created_at: string;
  notes?: string;
};

export type ExpeditorOrder = {
  id: string;
  organization_id?: string;
  legal_entity_id?: string | null;
  order_number: string;
  order_date: string;
  stage: number; // 1..6
  doc_type: 'etrn' | 'paper';
  client_type: 'individual' | 'legal';

  // Заказчик
  client_id?: string | null;
  client_name: string;
  client_inn?: string;
  client_kpp?: string;
  client_ogrn?: string;
  client_legal_address?: string;
  client_passport?: string;
  client_passport_series?: string;
  client_passport_number?: string;
  client_passport_issued_by?: string;
  client_passport_issued_date?: string;
  client_passport_code?: string;
  client_reg_address?: string;
  client_contact?: string;
  client_phone?: string;
  client_email?: string;
  client_ati_code?: string;
  passenger_in_cabin?: boolean;

  // Договор B2B
  contract_number?: string;
  contract_date?: string | null;

  // Перевозчик
  carrier_id?: string | null;
  carrier_name: string;
  carrier_inn?: string;
  carrier_ogrnip?: string;
  carrier_passport?: string;
  carrier_reg_address?: string;
  carrier_contact?: string;
  carrier_phone?: string;
  carrier_email?: string;
  carrier_ati_code?: string;
  carrier_account?: string;
  carrier_bank?: string;
  carrier_bik?: string;
  carrier_corr_account?: string;
  carrier_payment_method?: 'bank_transfer' | 'card_sbp' | 'cash';

  // Транспорт и водитель перевозчика
  carrier_vehicle?: string;
  carrier_reg_number?: string;
  carrier_vin?: string;
  carrier_driver_name?: string;
  carrier_driver_phone?: string;
  carrier_driver_license?: string;

  // Маршрут и груз
  pickup_route_title?: string;
  pickup_address: string;
  pickup_points?: string[];
  pickup_date_time: string;
  pickup_contact: string;
  cargo_description: string;
  cargo_weight_kg?: number | null;
  cargo_volume_m3?: number | null;
  cargo_places?: number | null;
  loading_conditions?: string;

  delivery_route_title?: string;
  delivery_address: string;
  delivery_points?: string[];
  delivery_date: string;
  delivery_contact: string;

  // Финансы
  total_client_price: number;
  carrier_freight_price: number;
  vat_rate?: 'none' | '5' | '7' | '20';
  vat_amount?: number;

  // Задаток и этапы
  deposit_amount?: number;
  deposit_paid?: boolean;
  deposit_paid_at?: string | null;
  deposit_terms?: string;

  payment_scheme: 'two_stage' | 'full_prepay' | 'full_postpay';
  stage1_amount?: number;
  stage1_terms?: string;
  stage1_paid?: boolean;
  stage1_paid_at?: string | null;

  stage2_amount?: number;
  stage2_terms?: string;
  stage2_paid?: boolean;
  stage2_paid_at?: string | null;

  penalty_delay_hourly?: number;
  penalty_cancellation?: number;
  non_disclosure_penalty?: number;

  documents?: ExpeditorDocument[];

  docs_signed?: boolean;
  loaded_confirmed?: boolean;
  delivered_confirmed?: boolean;

  // Проводка по финансовой базе
  client_receivable_id?: string | null;
  client_income_tx_id?: string | null;
  carrier_expense_tx_id?: string | null;
  posted_at?: string | null;
  posted_by?: string | null;
  posting_notes?: string | null;

  is_cancelled?: boolean;
  cancel_reason?: string;
  cancelled_at?: string | null;

  notes?: string;
  created_at: string;
  updated_at: string;
};

export function normalizeExpeditorRow(row: any): ExpeditorOrder {
  return {
    ...row,
    stage: Number(row.stage ?? 1),
    total_client_price: Number(row.total_client_price ?? 0),
    carrier_freight_price: Number(row.carrier_freight_price ?? 0),
    vat_rate: row.vat_rate || 'none',
    vat_amount: Number(row.vat_amount ?? 0),
    deposit_amount: Number(row.deposit_amount ?? 0),
    stage1_amount: Number(row.stage1_amount ?? 0),
    stage2_amount: Number(row.stage2_amount ?? 0),
    penalty_delay_hourly: Number(row.penalty_delay_hourly ?? 1000),
    penalty_cancellation: Number(row.penalty_cancellation ?? 24000),
    non_disclosure_penalty: Number(row.non_disclosure_penalty ?? 200000),
    cargo_weight_kg:
      row.cargo_weight_kg === null || row.cargo_weight_kg === undefined
        ? null
        : Number(row.cargo_weight_kg),
    cargo_volume_m3:
      row.cargo_volume_m3 === null || row.cargo_volume_m3 === undefined
        ? null
        : Number(row.cargo_volume_m3),
    cargo_places:
      row.cargo_places === null || row.cargo_places === undefined ? null : Number(row.cargo_places),
    documents: Array.isArray(row.documents) ? row.documents : [],
    pickup_points: Array.isArray(row.pickup_points) ? row.pickup_points : [],
    delivery_points: Array.isArray(row.delivery_points) ? row.delivery_points : [],
  };
}

export function invalidateExpCache() {
  // Таблица expeditor_orders читается напрямую без in-memory кэша, чтобы проводки были сразу видны.
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const GET = createWebApiHandler(
  {
    routeName: 'web:GET /api/ati-expeditor',
    roles: ['owner', 'admin'],
  },
  async ({ auth }) => {
    const supabase = createAdminClient();
    const orgId = auth.organizationId;

    const [ordersRes, counterpartiesRes, legalEntitiesRes, walletsRes] = await Promise.all([
      (supabase.from('expeditor_orders') as any)
        .select('*')
        .eq('organization_id', orgId)
        .is('deleted_at', null)
        .order('created_at', { ascending: false }),

      (supabase.from('counterparties') as any)
        .select(
          'id, name, type, client_role, phone, email, is_legal_entity, inn, kpp, ogrn, legal_address, actual_address, ati_code, contact_person, bank_name, bank_account, bik, corr_account',
        )
        .eq('organization_id', orgId)
        .eq('is_active', true)
        .order('name'),

      (supabase.from('legal_entities') as any)
        .select(
          'id, name, type, inn, kpp, ogrn, tax_regime, legal_address, bank_name, bik, bank_account, corr_account, edo_id, is_active',
        )
        .eq('organization_id', orgId)
        .eq('is_active', true)
        .order('created_at', { ascending: true }),

      (supabase.from('wallets') as any)
        .select('id, name, type, is_active')
        .eq('organization_id', orgId)
        .eq('is_active', true)
        .order('name'),
    ]);

    if (ordersRes.error) {
      return NextResponse.json({ error: ordersRes.error.message }, { status: 500 });
    }

    const orders = (ordersRes.data || []).map(normalizeExpeditorRow);

    return NextResponse.json({
      success: true,
      orders,
      counterparties: (counterpartiesRes.data || []) as ExpeditorCounterparty[],
      legal_entities: (legalEntitiesRes.data || []) as ExpeditorLegalEntity[],
      wallets: (walletsRes.data || []) as ExpeditorWallet[],
    });
  },
);

export const POST = createWebApiHandler(
  {
    routeName: 'web:POST /api/ati-expeditor',
    roles: ['owner', 'admin'],
    bodySchema: createExpeditorOrderSchema,
  },
  async ({ body, auth }) => {
    const supabase = createAdminClient();
    const orgId = auth.organizationId;

    // Проверка идемпотентности при повторной отправке формы
    if (body.idempotency_key) {
      const { data: existing } = await (supabase.from('expeditor_orders') as any)
        .select('*')
        .eq('organization_id', orgId)
        .eq('idempotency_key', body.idempotency_key)
        .is('deleted_at', null)
        .maybeSingle();

      if (existing) {
        return NextResponse.json({
          success: true,
          order: normalizeExpeditorRow(existing),
          idempotent: true,
        });
      }
    }

    const clientType = body.client_type || 'legal';
    const paymentScheme =
      body.payment_scheme || (clientType === 'legal' ? 'full_postpay' : 'two_stage');
    const defaultTerms = getDefaultPaymentTerms(paymentScheme, clientType);
    const vatRate = body.vat_rate || 'none';
    const totalClientPrice = Number(body.total_client_price || 0);
    const vatAmount =
      body.vat_amount !== undefined
        ? Number(body.vat_amount)
        : calculateVatIncluded(totalClientPrice, vatRate);

    const insertPayload = {
      organization_id: orgId,
      legal_entity_id: body.legal_entity_id || null,
      idempotency_key: body.idempotency_key || null,
      order_number:
        body.order_number ||
        `№ ${Date.now().toString().slice(-3)} от ${new Date().toLocaleDateString('ru-RU')}`,
      order_date: body.order_date || new Date().toISOString().slice(0, 10),
      stage: 1,
      doc_type: body.doc_type || 'paper',
      client_type: clientType,

      client_id: body.client_id && UUID_RE.test(body.client_id) ? body.client_id : null,
      client_name: body.client_name,
      client_inn: body.client_inn || '',
      client_kpp: body.client_kpp || '',
      client_ogrn: body.client_ogrn || '',
      client_legal_address: body.client_legal_address || '',
      client_passport: body.client_passport || '',
      client_passport_series: body.client_passport_series || '',
      client_passport_number: body.client_passport_number || '',
      client_passport_issued_by: body.client_passport_issued_by || '',
      client_passport_issued_date: body.client_passport_issued_date || '',
      client_passport_code: body.client_passport_code || '',
      client_reg_address: body.client_reg_address || '',
      client_contact: body.client_contact || '',
      client_phone: body.client_phone || '',
      client_email: body.client_email || '',
      client_ati_code: body.client_ati_code || '',
      passenger_in_cabin: clientType === 'individual' ? Boolean(body.passenger_in_cabin) : false,

      contract_number: body.contract_number || '',
      contract_date: body.contract_date || null,

      carrier_id: body.carrier_id && UUID_RE.test(body.carrier_id) ? body.carrier_id : null,
      carrier_name: body.carrier_name || '',
      carrier_inn: body.carrier_inn || '',
      carrier_ogrnip: body.carrier_ogrnip || '',
      carrier_passport: body.carrier_passport || '',
      carrier_reg_address: body.carrier_reg_address || '',
      carrier_contact: body.carrier_contact || '',
      carrier_phone: body.carrier_phone || '',
      carrier_email: body.carrier_email || '',
      carrier_ati_code: body.carrier_ati_code || '',
      carrier_account: body.carrier_account || '',
      carrier_bank: body.carrier_bank || '',
      carrier_bik: body.carrier_bik || '',
      carrier_corr_account: body.carrier_corr_account || '',
      carrier_payment_method: body.carrier_payment_method || 'bank_transfer',

      carrier_vehicle: body.carrier_vehicle || '',
      carrier_reg_number: body.carrier_reg_number || '',
      carrier_vin: body.carrier_vin || '',
      carrier_driver_name: body.carrier_driver_name || '',
      carrier_driver_phone: body.carrier_driver_phone || '',
      carrier_driver_license: body.carrier_driver_license || '',

      pickup_route_title: body.pickup_route_title || body.pickup_address || '',
      pickup_address: body.pickup_address || '',
      pickup_points: body.pickup_points || [],
      pickup_date_time: body.pickup_date_time || '',
      pickup_contact: body.pickup_contact || '',
      cargo_description: body.cargo_description || '',
      cargo_weight_kg: body.cargo_weight_kg ?? null,
      cargo_volume_m3: body.cargo_volume_m3 ?? null,
      cargo_places: body.cargo_places ?? null,
      loading_conditions: body.loading_conditions || '',

      delivery_route_title: body.delivery_route_title || body.delivery_address || '',
      delivery_address: body.delivery_address || '',
      delivery_points: body.delivery_points || [],
      delivery_date: body.delivery_date || '',
      delivery_contact: body.delivery_contact || '',

      total_client_price: totalClientPrice.toFixed(2),
      carrier_freight_price: Number(body.carrier_freight_price || 0).toFixed(2),
      vat_rate: vatRate,
      vat_amount: vatAmount.toFixed(2),

      deposit_amount:
        paymentScheme === 'two_stage' ? Number(body.deposit_amount || 0).toFixed(2) : '0.00',
      deposit_paid: paymentScheme === 'two_stage' ? Boolean(body.deposit_paid) : false,
      deposit_paid_at:
        paymentScheme === 'two_stage' && body.deposit_paid
          ? body.deposit_paid_at || new Date().toISOString()
          : null,
      deposit_terms: body.deposit_terms ?? defaultTerms.depositTerms,

      payment_scheme: paymentScheme,
      stage1_amount:
        paymentScheme === 'two_stage' ? Number(body.stage1_amount || 0).toFixed(2) : '0.00',
      stage1_terms: body.stage1_terms ?? defaultTerms.stage1Terms,
      stage1_paid: false,

      stage2_amount:
        paymentScheme === 'two_stage' ? Number(body.stage2_amount || 0).toFixed(2) : '0.00',
      stage2_terms: body.stage2_terms ?? defaultTerms.stage2Terms,
      stage2_paid: false,

      penalty_delay_hourly: Number(body.penalty_delay_hourly || 1000).toFixed(2),
      penalty_cancellation: Number(body.penalty_cancellation || 24000).toFixed(2),
      non_disclosure_penalty: Number(body.non_disclosure_penalty || 200000).toFixed(2),

      documents: [],
      notes: body.notes || '',
    };

    const { data: inserted, error } = await (supabase.from('expeditor_orders') as any)
      .insert(insertPayload)
      .select('*')
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json(
      {
        success: true,
        order: normalizeExpeditorRow(inserted),
      },
      { status: 201 },
    );
  },
);
