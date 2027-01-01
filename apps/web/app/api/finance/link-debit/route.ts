/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';
import { createWebApiHandler } from '@/lib/api';
import { FINANCIAL_WALLETS, toIdempotencyUuid } from '@saldacargo/shared';
import {
  checkBankOpAllocationLimit,
  findUnlinkedExactExpenseMatch,
  invalidateWalletsCache,
  syncLinkedTransactionsToBankWallet,
  type DuplicateExpenseCandidate,
} from '@saldacargo/domain-service';
import { invalidateDailyBalanceCache } from '../daily-balance/route';

const BANK_ID = FINANCIAL_WALLETS.BANK;
const CASH_ID = FINANCIAL_WALLETS.CASH;
const FUEL_CARD_ID = FINANCIAL_WALLETS.FUEL_CARD;
const FUEL_CUBE_ID = FINANCIAL_WALLETS.FUEL_CUBE;
const DEFAULT_OTHER_EXPENSE_CAT = 'df1022df-4ea6-46fc-b9aa-f3c9eb4e7f30';

const LinkExistingSchema = z.object({
  mode: z.literal('link_existing'),
  bank_operation_id: z.string().min(1),
  bank_operation_date: z.string().optional(),
  bank_operation_amount: z.number().positive(),
  bank_operation_desc: z.string().optional(),
  allocations: z
    .array(
      z.object({
        transaction_id: z.string().uuid(),
        allocated_amount: z.number().positive(),
      }),
    )
    .min(1),
});

const CreateAndLinkSchema = z.object({
  mode: z.literal('create_and_link'),
  bank_operation_id: z.string().min(1),
  bank_operation_date: z.string().optional(),
  bank_operation_amount: z.number().positive(),
  bank_operation_desc: z.string().optional(),
  force_create: z.boolean().optional().default(false),
  items: z
    .array(
      z.object({
        category_id: z.string().uuid().optional().nullable(),
        description: z.string().min(1),
        amount: z.number().positive(),
        obligation_id: z.string().optional().nullable(),
        target_pool: z.enum(['none', 'fuel_cube', 'fuel_card']).optional(),
      }),
    )
    .min(1),
});

const BatchCommissionsSchema = z.object({
  mode: z.literal('batch_commissions'),
  operations: z
    .array(
      z.object({
        operationId: z.string().min(1),
        operationDate: z.string().optional(),
        amount: z.number().positive(),
        description: z.string().optional(),
      }),
    )
    .min(1),
});

const RequestSchema = z.discriminatedUnion('mode', [
  LinkExistingSchema,
  CreateAndLinkSchema,
  BatchCommissionsSchema,
]);

/**
 * POST /api/finance/link-debit
 * Привязка банковского списания с Р/С к существующим расходам (без дублей),
 * создание/сплит новых расходов или пакетное проведение комиссий банка.
 */
export const POST = createWebApiHandler(
  {
    routeName: 'web:/api/finance/link-debit',
    roles: ['admin', 'owner'],
    requiredModule: 'finance',
    bodySchema: RequestSchema,
  },
  async ({ body, auth }) => {
    try {
      const supabase = createAdminClient();
      const organizationId = auth.organizationId;

      const actorId: string | null = auth.userId ?? null;

      if (body.mode === 'link_existing') {
        const requestedTotal = body.allocations.reduce((sum, a) => sum + a.allocated_amount, 0);
        const excludeTxIds = new Set(body.allocations.map((a) => a.transaction_id));
        const limitCheck = await checkBankOpAllocationLimit(supabase, {
          organizationId,
          bankOperationId: body.bank_operation_id,
          bankOperationAmount: body.bank_operation_amount,
          requestedAmount: requestedTotal,
          excludeTransactionIds: excludeTxIds,
        });
        if (!limitCheck.allowed) {
          return NextResponse.json(
            {
              error: `Превышена сумма банковской операции: уже привязано ${limitCheck.existingAllocated.toLocaleString('ru-RU')} ₽ из ${limitCheck.bankOperationAmount.toLocaleString('ru-RU')} ₽. Попытка добавить ещё ${limitCheck.requestedAllocated.toLocaleString('ru-RU')} ₽ заблокирована.`,
              code: 'BANK_OP_OVER_ALLOCATED',
              allocation_limit: limitCheck,
            },
            { status: 409 },
          );
        }

        const rows = body.allocations.map((a) => ({
          organization_id: organizationId,
          bank_operation_id: body.bank_operation_id,
          bank_operation_date: body.bank_operation_date || new Date().toISOString(),
          bank_operation_amount: body.bank_operation_amount.toFixed(2),
          bank_operation_desc: body.bank_operation_desc || null,
          transaction_id: a.transaction_id,
          allocated_amount: a.allocated_amount.toFixed(2),
          created_by: actorId,
        }));

        const { data: savedLinks, error: linkErr } = await (
          supabase.from('bank_debit_links') as any
        )
          .upsert(rows, { onConflict: 'organization_id,bank_operation_id,transaction_id' })
          .select('*');

        if (linkErr) {
          return NextResponse.json({ error: linkErr.message }, { status: 500 });
        }

        // Если привязанный расход был по ошибке проведён из Сейфа — переводим его на Р/С
        await syncLinkedTransactionsToBankWallet(supabase, {
          organizationId,
          bankWalletId: BANK_ID,
          cashWalletId: CASH_ID,
          allocations: body.allocations,
        });

        invalidateWalletsCache(organizationId);
        invalidateDailyBalanceCache();
        return NextResponse.json({
          success: true,
          mode: 'link_existing',
          links: savedLinks ?? [],
        });
      }

      if (body.mode === 'create_and_link') {
        const txDate = body.bank_operation_date || new Date().toISOString();
        const requestedTotal = body.items.reduce((sum, item) => sum + item.amount, 0);
        const limitCheck = await checkBankOpAllocationLimit(supabase, {
          organizationId,
          bankOperationId: body.bank_operation_id,
          bankOperationAmount: body.bank_operation_amount,
          requestedAmount: requestedTotal,
        });
        if (!limitCheck.allowed) {
          return NextResponse.json(
            {
              error: `Превышена сумма банковской операции: уже привязано ${limitCheck.existingAllocated.toLocaleString('ru-RU')} ₽ из ${limitCheck.bankOperationAmount.toLocaleString('ru-RU')} ₽. Попытка создать расход ещё на ${limitCheck.requestedAllocated.toLocaleString('ru-RU')} ₽ заблокирована.`,
              code: 'BANK_OP_OVER_ALLOCATED',
              allocation_limit: limitCheck,
            },
            { status: 409 },
          );
        }

        const createdTxs: any[] = [];
        const createdLinks: any[] = [];
        const matchedExistingIds = new Set<string>();
        const prematchedPayrollByIdx = new Map<number, DuplicateExpenseCandidate>();

        // Антидубль (предпроверка до вставки, чтобы не создавать частичный сплит):
        // если за ±96ч (по transaction_date ИЛИ created_at) уже есть непривязанный расход
        // на точно эту сумму (включая пополнение топливных пулов):
        // - для «Выплата зарплаты...» бесшовно привязываем к существующей выплате;
        // - для прочих расходов (если не передан force_create) блокируем 409 Conflict.
        for (let i = 0; i < body.items.length; i++) {
          const item = body.items[i]!;

          const matches = await findUnlinkedExactExpenseMatch(supabase, {
            organizationId,
            amount: item.amount,
            txDateIso: txDate,
            bankWalletId: BANK_ID,
            cashWalletId: CASH_ID,
            excludeTxIds: matchedExistingIds,
          });

          const payrollMatch = matches.find((m) => m.is_payroll);
          if (payrollMatch) {
            matchedExistingIds.add(payrollMatch.id);
            prematchedPayrollByIdx.set(i, payrollMatch);
            continue;
          }

          if (matches.length > 0 && !body.force_create) {
            const first = matches[0]!;
            return NextResponse.json(
              {
                error: `Уже есть непривязанный расход на ${item.amount.toLocaleString('ru-RU')} ₽ («${first.description}»). Привяжите списание к существующему расходу, чтобы избежать задвоения.`,
                code: 'DUPLICATE_EXPENSE_FOUND',
                duplicate_candidates: matches,
              },
              { status: 409 },
            );
          }
        }

        for (let i = 0; i < body.items.length; i++) {
          const item = body.items[i]!;
          const idempKey = crypto.randomUUID();
          const targetPoolWallet =
            item.target_pool === 'fuel_cube'
              ? FUEL_CUBE_ID
              : item.target_pool === 'fuel_card'
                ? FUEL_CARD_ID
                : null;

          let tx: any = null;
          const matchedPayroll = prematchedPayrollByIdx.get(i);
          if (matchedPayroll) {
            await syncLinkedTransactionsToBankWallet(supabase, {
              organizationId,
              bankWalletId: BANK_ID,
              cashWalletId: CASH_ID,
              allocations: [{ transaction_id: matchedPayroll.id, allocated_amount: item.amount }],
            });
            tx = matchedPayroll;
          }

          if (!tx) {
            const { data: insertedTx, error: txErr } = await (supabase.from('transactions') as any)
              .insert({
                organization_id: organizationId,
                direction: 'expense',
                amount: item.amount.toFixed(2),
                category_id: item.category_id || DEFAULT_OTHER_EXPENSE_CAT,
                from_wallet_id: BANK_ID,
                to_wallet_id: targetPoolWallet,
                description: item.description.trim(),
                lifecycle_status: 'approved',
                settlement_status: 'completed',
                transaction_date: txDate,
                created_at: txDate,
                idempotency_key: idempKey,
                created_by: actorId,
              })
              .select('*')
              .single();

            if (txErr || !insertedTx) {
              return NextResponse.json(
                { error: txErr?.message || 'Ошибка создания транзакции' },
                { status: 500 },
              );
            }
            tx = insertedTx;
          }
          createdTxs.push(tx);

          const { data: linkRow, error: linkErr } = await (supabase.from('bank_debit_links') as any)
            .insert({
              organization_id: organizationId,
              bank_operation_id: body.bank_operation_id,
              bank_operation_date: txDate,
              bank_operation_amount: body.bank_operation_amount.toFixed(2),
              bank_operation_desc: body.bank_operation_desc || null,
              transaction_id: tx.id,
              allocated_amount: item.amount.toFixed(2),
              created_by: actorId,
            })
            .select('*')
            .single();

          if (linkErr) {
            return NextResponse.json({ error: linkErr.message }, { status: 500 });
          }
          createdLinks.push(linkRow);

          if (item.obligation_id && item.obligation_id !== 'none') {
            const period = txDate.slice(0, 7);
            await (supabase.from('payment_calendar_overrides') as any).upsert({
              id: `${period}:${item.obligation_id}`,
              organization_id: organizationId,
              period,
              obligation_id: item.obligation_id,
              paid_amount: item.amount,
              paid_at: txDate,
              wallet_id: BANK_ID,
              custom_notes: `Оплачено через Р/С [tx:${tx.id}]`,
              updated_at: new Date().toISOString(),
            });
          }
        }

        invalidateDailyBalanceCache();
        invalidateWalletsCache(organizationId);
        return NextResponse.json({
          success: true,
          mode: 'create_and_link',
          transactions: createdTxs,
          links: createdLinks,
        });
      }

      // mode === 'batch_commissions'
      const { data: commCat } = await (supabase.from('transaction_categories') as any)
        .select('id, name')
        .or('code.eq.COMMISSION,name.ilike.%банковск%,name.ilike.%комисси%')
        .limit(1)
        .maybeSingle();

      const categoryId: string = commCat?.id || DEFAULT_OTHER_EXPENSE_CAT;
      let createdCount = 0;

      for (const op of body.operations) {
        const txDate = op.operationDate || new Date().toISOString();
        const opIdempKey = toIdempotencyUuid(op.operationId);
        const { data: existing } = await (supabase.from('transactions') as any)
          .select('id')
          .eq('organization_id', organizationId)
          .eq('idempotency_key', opIdempKey)
          .maybeSingle();

        if (existing) continue;

        const { error: insErr } = await (supabase.from('transactions') as any).insert({
          organization_id: organizationId,
          direction: 'expense',
          amount: op.amount.toFixed(2),
          category_id: categoryId,
          from_wallet_id: BANK_ID,
          to_wallet_id: null,
          description: (op.description || 'Комиссия Т-Банка').trim(),
          lifecycle_status: 'approved',
          settlement_status: 'completed',
          transaction_date: txDate,
          created_at: txDate,
          idempotency_key: opIdempKey,
          created_by: actorId,
        });

        if (!insErr) createdCount++;
      }

      invalidateDailyBalanceCache();
      return NextResponse.json({
        success: true,
        mode: 'batch_commissions',
        created_count: createdCount,
      });
    } catch (err: any) {
      console.error('Error in POST /api/finance/link-debit:', err);
      return NextResponse.json({ error: err?.message ?? 'Ошибка сервера' }, { status: 500 });
    }
  },
);
