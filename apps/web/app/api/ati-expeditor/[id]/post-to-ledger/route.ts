/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextResponse } from 'next/server';
import { findRecentDuplicateExpense, invalidateWalletsCache } from '@saldacargo/domain-service';
import { createWebApiHandler } from '@/lib/api';
import { createAdminClient } from '@/lib/supabase/admin';
import { normalizeExpeditorRow } from '../../route';
import { formatMoneyString, postExpeditorOrderSchema } from '../../schemas';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function ensureCategoryId(
  supabase: any,
  organizationId: string,
  code: string,
  name: string,
  direction: 'income' | 'expense',
): Promise<string> {
  const { data: existing } = await (supabase.from('transaction_categories') as any)
    .select('id')
    .eq('organization_id', organizationId)
    .eq('code', code)
    .maybeSingle();

  if (existing?.id) return existing.id;

  const { data: created, error } = await (supabase.from('transaction_categories') as any)
    .insert({
      organization_id: organizationId,
      code,
      name,
      direction,
      is_active: true,
    })
    .select('id')
    .single();

  if (error || !created?.id) {
    throw new Error(error?.message || `Не удалось создать категорию ${code}`);
  }
  return created.id;
}

export const POST = createWebApiHandler(
  {
    routeName: 'web:POST /api/ati-expeditor/[id]/post-to-ledger',
    roles: ['owner', 'admin'],
    bodySchema: postExpeditorOrderSchema,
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

    if (order.posted_at) {
      return NextResponse.json(
        {
          error: 'Этот рейс уже проведён по базе. Сначала отмените проводку, если нужно исправить.',
        },
        { status: 409 },
      );
    }

    const clientAmount = Number(order.total_client_price ?? 0);
    const carrierAmount = Number(order.carrier_freight_price ?? 0);

    if (clientAmount <= 0 && carrierAmount <= 0) {
      return NextResponse.json(
        { error: 'Заполните сумму заказчика или ставку перевозчика перед проводкой' },
        { status: 400 },
      );
    }

    if (body.client_mode === 'receivable' && clientAmount > 0 && !order.client_id) {
      return NextResponse.json(
        {
          error:
            'Для постановки счёта в дебиторку нужно выбрать заказчика из CRM (привязать контрагента).',
        },
        { status: 400 },
      );
    }

    const txDateIso = `${body.operation_date}T12:00:00.000Z`;
    const routeLabel = `${order.pickup_route_title || order.pickup_address || '—'} → ${order.delivery_route_title || order.delivery_address || '—'}`;
    const noteSuffix = body.notes?.trim() ? ` · ${body.notes.trim()}` : '';

    let createdReceivableId: string | null = null;
    let createdIncomeTxId: string | null = null;
    let createdCarrierTxId: string | null = null;

    try {
      // 1. Сторона заказчика: в дебиторку или прямой приход на кошелёк
      if (clientAmount > 0) {
        if (body.client_mode === 'receivable') {
          const { data: rec, error: recErr } = await (supabase.from('manual_receivables') as any)
            .insert({
              organization_id: orgId,
              counterparty_id: order.client_id,
              amount: formatMoneyString(clientAmount),
              date: body.operation_date,
              description: `Экспедирование ${order.order_number}: ${routeLabel}${noteSuffix}`,
              settled: false,
              created_by: auth.userId,
            })
            .select('id')
            .single();

          if (recErr || !rec?.id) {
            throw new Error(recErr?.message || 'Ошибка создания дебиторки');
          }
          createdReceivableId = rec.id;
        } else {
          const incomeCatId = await ensureCategoryId(
            supabase,
            orgId,
            'EXPEDITOR_INCOME',
            'Экспедиторские услуги (B2B)',
            'income',
          );
          const { data: incTx, error: incErr } = await (supabase.from('transactions') as any)
            .insert({
              organization_id: orgId,
              direction: 'income',
              amount: formatMoneyString(clientAmount),
              category_id: incomeCatId,
              to_wallet_id: body.client_wallet_id,
              counterparty_id: order.client_id || null,
              lifecycle_status: 'approved',
              settlement_status: 'completed',
              transaction_date: txDateIso,
              description: `Оплата клиента ${order.order_number} (${order.client_name}): ${routeLabel}${noteSuffix}`,
              idempotency_key: crypto.randomUUID(),
              created_by: auth.userId,
            })
            .select('id')
            .single();

          if (incErr || !incTx?.id) {
            throw new Error(incErr?.message || 'Ошибка создания прихода');
          }
          createdIncomeTxId = incTx.id;
        }
      }

      // 2. Сторона перевозчика: расход (оплачен / к оплате)
      if (carrierAmount > 0 && body.carrier_mode !== 'skip') {
        const expenseCatId = await ensureCategoryId(
          supabase,
          orgId,
          'EXPEDITOR_CARRIER',
          'Оплата перевозчику (экспедирование)',
          'expense',
        );
        const carrierDesc = `Перевозчик ${order.order_number} (${order.carrier_name || 'привлечённый транспорт'}): ${routeLabel}${noteSuffix}`;
        if (body.carrier_mode === 'paid' && body.carrier_wallet_id) {
          const dup = await findRecentDuplicateExpense(supabase, {
            organizationId: orgId,
            walletId: body.carrier_wallet_id,
            amount: carrierAmount,
            txDateIso,
          });
          if (dup) {
            return NextResponse.json(
              {
                error: `Расход на ${carrierAmount.toLocaleString('ru-RU')} ₽ с этого кошелька уже проведён («${dup.description}»). Проверьте, не привязана ли оплата перевозчику из выписки Т-Банка.`,
                code: 'DUPLICATE_EXPENSE_FOUND',
                duplicate_candidate: dup,
              },
              { status: 409 },
            );
          }
        }
        const { data: expTx, error: expErr } = await (supabase.from('transactions') as any)
          .insert({
            organization_id: orgId,
            direction: 'expense',
            amount: formatMoneyString(carrierAmount),
            category_id: expenseCatId,
            from_wallet_id: body.carrier_mode === 'paid' ? body.carrier_wallet_id : null,
            counterparty_id: order.carrier_id || null,
            lifecycle_status: 'approved',
            settlement_status: body.carrier_mode === 'paid' ? 'completed' : 'pending',
            transaction_date: txDateIso,
            description: carrierDesc,
            idempotency_key: crypto.randomUUID(),
            created_by: auth.userId,
          })
          .select('id')
          .single();

        if (expErr || !expTx?.id) {
          throw new Error(expErr?.message || 'Ошибка создания расхода перевозчику');
        }
        createdCarrierTxId = expTx.id;
      }

      // 3. Фиксируем проводку на самой заявке
      const nextStage =
        body.client_mode === 'paid' && body.carrier_mode === 'paid'
          ? 6
          : Math.max(Number(order.stage ?? 1), 5);

      const { data: updated, error: updErr } = await (supabase.from('expeditor_orders') as any)
        .update({
          client_receivable_id: createdReceivableId,
          client_income_tx_id: createdIncomeTxId,
          carrier_expense_tx_id: createdCarrierTxId,
          posted_at: new Date().toISOString(),
          posted_by: auth.userId,
          posting_notes: body.notes?.trim() || null,
          stage: nextStage,
          updated_at: new Date().toISOString(),
        })
        .eq('id', id)
        .eq('organization_id', orgId)
        .is('posted_at', null)
        .select('*')
        .single();

      if (updErr || !updated) {
        throw new Error(updErr?.message || 'Не удалось обновить статус проводки заявки');
      }

      invalidateWalletsCache(orgId);

      return NextResponse.json({
        success: true,
        order: normalizeExpeditorRow(updated),
        posted: {
          client_receivable_id: createdReceivableId,
          client_income_tx_id: createdIncomeTxId,
          carrier_expense_tx_id: createdCarrierTxId,
          margin: clientAmount - carrierAmount,
        },
      });
    } catch (err: any) {
      // Компенсирующий откат созданных записей, чтобы не оставить половинчатую проводку
      if (createdReceivableId) {
        await (supabase.from('manual_receivables') as any)
          .delete()
          .eq('id', createdReceivableId)
          .eq('organization_id', orgId);
      }
      if (createdIncomeTxId) {
        await (supabase.from('transactions') as any)
          .delete()
          .eq('id', createdIncomeTxId)
          .eq('organization_id', orgId);
      }
      if (createdCarrierTxId) {
        await (supabase.from('transactions') as any)
          .delete()
          .eq('id', createdCarrierTxId)
          .eq('organization_id', orgId);
      }
      return NextResponse.json(
        { error: err?.message || 'Ошибка при проводке рейса по базе' },
        { status: 500 },
      );
    }
  },
);
