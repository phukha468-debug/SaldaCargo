/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';
import { createMiniappApiHandler } from '@/lib/api';
import {
  findUnlinkedExactExpenseMatch,
  invalidateWalletsCache,
  resolveOrganizationFinanceIds,
  syncLinkedTransactionsToBankWallet,
  type DuplicateExpenseCandidate,
} from '@saldacargo/domain-service';
import { toIdempotencyUuid } from '@saldacargo/shared';

const FALLBACK_BANK_ID = '10000000-0000-0000-0000-000000000001';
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
        target_pool: z.enum(['none', 'fuel_cube', 'fuel_card']).optional(),
        asset_id: z.string().uuid().optional().nullable(),
        fuel_liters: z.number().positive().optional().nullable(),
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
 * POST /api/admin/bank-debits/link
 * Привязка банковского списания к расходам / сплит / проведение комиссий из MiniApp.
 */
export const POST = createMiniappApiHandler(
  {
    routeName: 'miniapp:/api/admin/bank-debits/link',
    roles: ['admin', 'owner'],
    requiredModule: 'finance',
    bodySchema: RequestSchema,
  },
  async ({ body, auth }) => {
    const supabase = createAdminClient();
    const organizationId = auth.organizationId;
    const actorId = auth.userId;

    const financeIds = resolveOrganizationFinanceIds(auth.orgSettings);
    const bankWalletId = financeIds.bankId || FALLBACK_BANK_ID;

    if (body.mode === 'link_existing') {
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

      const { data: savedLinks, error: linkErr } = await (supabase.from('bank_debit_links') as any)
        .upsert(rows, { onConflict: 'organization_id,bank_operation_id,transaction_id' })
        .select('*');

      if (linkErr) {
        return NextResponse.json({ error: linkErr.message }, { status: 500 });
      }

      await syncLinkedTransactionsToBankWallet(supabase, {
        organizationId,
        bankWalletId,
        cashWalletId: financeIds.cashId,
        allocations: body.allocations,
      });

      invalidateWalletsCache(organizationId);
      return NextResponse.json({
        success: true,
        mode: 'link_existing',
        links: savedLinks ?? [],
      });
    }

    if (body.mode === 'create_and_link') {
      const txDate = body.bank_operation_date || new Date().toISOString();
      const createdTxs: any[] = [];
      const createdLinks: any[] = [];
      const matchedExistingIds = new Set<string>();
      const prematchedPayrollByIdx = new Map<number, DuplicateExpenseCandidate>();

      // Валидация обязательной привязки машины для прямых расходов на ГСМ и проверка organization_id
      const categoryIds = Array.from(
        new Set(body.items.map((it) => it.category_id).filter((id): id is string => Boolean(id))),
      );
      const categoryById = new Map<
        string,
        { id: string; code: string | null; name: string | null }
      >();
      if (categoryIds.length > 0) {
        const { data: catRows } = await supabase
          .from('transaction_categories')
          .select('id, code, name')
          .in('id', categoryIds);
        for (const c of catRows ?? []) {
          categoryById.set(c.id, c);
        }
      }

      const assetIdsToCheck = Array.from(
        new Set(body.items.map((it) => it.asset_id).filter((id): id is string => Boolean(id))),
      );
      const validAssetIds = new Set<string>();
      if (assetIdsToCheck.length > 0) {
        const { data: assetRows } = await supabase
          .from('assets')
          .select('id')
          .eq('organization_id', organizationId)
          .in('id', assetIdsToCheck);
        for (const a of assetRows ?? []) {
          validAssetIds.add(a.id);
        }
        for (const id of assetIdsToCheck) {
          if (!validAssetIds.has(id)) {
            return NextResponse.json(
              { error: 'Выбранная машина не найдена в вашей организации' },
              { status: 400 },
            );
          }
        }
      }

      for (const item of body.items) {
        const hasTargetPool = item.target_pool === 'fuel_cube' || item.target_pool === 'fuel_card';
        const cat = item.category_id ? categoryById.get(item.category_id) : null;
        const catName = (cat?.name || '').toLowerCase();
        const isFuelCat =
          cat?.code === 'FUEL' || catName.includes('гсм') || catName.includes('топлив');
        if (isFuelCat && !hasTargetPool && !item.asset_id) {
          return NextResponse.json(
            { error: 'Для расхода на ГСМ необходимо выбрать конкретную машину из парка' },
            { status: 400 },
          );
        }
      }

      for (let i = 0; i < body.items.length; i++) {
        const item = body.items[i]!;
        const hasTargetPool = item.target_pool === 'fuel_cube' || item.target_pool === 'fuel_card';
        if (hasTargetPool) continue;

        const matches = await findUnlinkedExactExpenseMatch(supabase, {
          organizationId,
          amount: item.amount,
          txDateIso: txDate,
          bankWalletId,
          cashWalletId: financeIds.cashId,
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
            ? financeIds.fuelCubeId
            : item.target_pool === 'fuel_card'
              ? financeIds.fuelCardId
              : null;

        let tx: any = null;
        const matchedPayroll = prematchedPayrollByIdx.get(i);
        if (matchedPayroll) {
          await syncLinkedTransactionsToBankWallet(supabase, {
            organizationId,
            bankWalletId,
            cashWalletId: financeIds.cashId,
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
              from_wallet_id: bankWalletId,
              to_wallet_id: targetPoolWallet,
              asset_id: item.asset_id ?? null,
              fuel_liters: item.fuel_liters ?? null,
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
      }

      invalidateWalletsCache();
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
        from_wallet_id: bankWalletId,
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

    invalidateWalletsCache();
    return NextResponse.json({
      success: true,
      mode: 'batch_commissions',
      created_count: createdCount,
    });
  },
);
