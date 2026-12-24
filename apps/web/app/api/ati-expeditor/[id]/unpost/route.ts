/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextResponse } from 'next/server';
import { invalidateWalletsCache } from '@saldacargo/domain-service';
import { createWebApiHandler } from '@/lib/api';
import { createAdminClient } from '@/lib/supabase/admin';
import { normalizeExpeditorRow } from '../../route';
import { unpostExpeditorOrderSchema } from '../../schemas';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const POST = createWebApiHandler(
  {
    routeName: 'web:POST /api/ati-expeditor/[id]/unpost',
    roles: ['owner', 'admin'],
    bodySchema: unpostExpeditorOrderSchema,
  },
  async ({ body, auth, params }) => {
    const id = params.id;
    if (!id || !UUID_RE.test(id)) {
      return NextResponse.json({ error: 'Некорректный ID заявки' }, { status: 400 });
    }

    const supabase = createAdminClient();
    const orgId = auth.organizationId;

    const { data: order, error: fetchErr } = await (supabase.from('expeditor_orders') as any)
      .select('*')
      .eq('id', id)
      .eq('organization_id', orgId)
      .is('deleted_at', null)
      .maybeSingle();

    if (fetchErr || !order) {
      return NextResponse.json({ error: 'Заявка не найдена' }, { status: 404 });
    }

    if (!order.posted_at) {
      return NextResponse.json({ error: 'Заявка не была проведена по базе' }, { status: 400 });
    }

    const cancelReason = body.reason || 'Отмена проводки экспедиторского рейса';

    // Мягкая отмена транзакций (инвариант soft-delete для финансов)
    const txIds = [order.client_income_tx_id, order.carrier_expense_tx_id].filter(Boolean);
    if (txIds.length > 0) {
      await (supabase.from('transactions') as any)
        .update({
          lifecycle_status: 'cancelled',
          cancelled_reason: cancelReason,
          updated_at: new Date().toISOString(),
        })
        .in('id', txIds)
        .eq('organization_id', orgId);
    }

    // Удаление неоплаченной дебиторки, созданной этой проводкой
    if (order.client_receivable_id) {
      const { data: rec } = await (supabase.from('manual_receivables') as any)
        .select('id, settled')
        .eq('id', order.client_receivable_id)
        .eq('organization_id', orgId)
        .maybeSingle();

      if (rec?.settled) {
        return NextResponse.json(
          {
            error:
              'Дебиторка по этому рейсу уже погашена. Сначала отмените погашение в разделе «Дебиторка».',
          },
          { status: 409 },
        );
      }

      if (rec) {
        await (supabase.from('manual_receivables') as any)
          .delete()
          .eq('id', rec.id)
          .eq('organization_id', orgId);
      }
    }

    const { data: updated, error: updErr } = await (supabase.from('expeditor_orders') as any)
      .update({
        client_receivable_id: null,
        client_income_tx_id: null,
        carrier_expense_tx_id: null,
        posted_at: null,
        posted_by: null,
        posting_notes: cancelReason,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .eq('organization_id', orgId)
      .select('*')
      .single();

    if (updErr) {
      return NextResponse.json({ error: updErr.message }, { status: 500 });
    }

    invalidateWalletsCache(orgId);

    return NextResponse.json({
      success: true,
      order: normalizeExpeditorRow(updated),
    });
  },
);
