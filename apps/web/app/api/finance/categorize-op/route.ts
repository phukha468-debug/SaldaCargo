/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { createWebApiHandler } from '@/lib/api';
import { z } from 'zod';
import { findRecentDuplicateExpense, invalidateWalletsCache } from '@saldacargo/domain-service';
import { invalidateDailyBalanceCache } from '../daily-balance/route';
import fs from 'fs';
import path from 'path';

const BANK_ID = '10000000-0000-0000-0000-000000000001';
const FUEL_CARD_ID = '10000000-0000-0000-0000-000000000004';
const FUEL_CUBE_ID = '10000000-0000-0000-0000-000000000006';
const WALLET_TRANSFER_CAT = 'b9946a5e-4a33-4ed9-a272-5dee12d4ca93';
const LOAN_REPAYMENT_CAT = '00000000-0000-0000-0000-000000000020';
const ADVANCE_CATEGORY_ID = 'a0000000-0000-0000-0000-000000000001';
const FSSP_CATEGORY_ID = '460aa490-b39a-4a06-b8df-dd6aa94b443f';

function getLocalFilePath(filename: string): string {
  const inAppsWeb = path.join(process.cwd(), 'apps', 'web', 'data', filename);
  if (fs.existsSync(inAppsWeb)) return inAppsWeb;
  const inCwd = path.join(process.cwd(), 'data', filename);
  if (fs.existsSync(inCwd)) return inCwd;
  return inAppsWeb;
}

function updateLocalSettlements(
  period: string,
  obligationId: string,
  paidAmount: number,
  walletId: string,
  paidAt: string,
) {
  try {
    const localSetPath = getLocalFilePath('payment_settlements.json');
    let settlementsMap: Record<string, Record<string, any>> = {};
    if (fs.existsSync(localSetPath)) {
      settlementsMap = JSON.parse(fs.readFileSync(localSetPath, 'utf-8'));
    }
    if (!settlementsMap[period]) settlementsMap[period] = {};
    settlementsMap[period][obligationId] = {
      paid_amount: paidAmount,
      paid_at: paidAt,
      wallet_id: walletId,
    };
    const dir = path.dirname(localSetPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(localSetPath, JSON.stringify(settlementsMap, null, 2), 'utf-8');
  } catch {
    // Ignore serverless write errors
  }
}

/**
 * POST /api/finance/categorize-op
 * Классификация, переименование расхода или банковской операции,
 * с поддержкой перемещения на топливную карту и автосвязки с Календарём платежей.
 */
const categorizeOpBodySchema = z
  .object({
    id: z.string().min(1, 'Не указан ID операции'),
    description: z.string().optional().nullable(),
    category_id: z.string().optional().nullable(),
    amount: z.union([z.string(), z.number()]).optional().nullable(),
    direction: z.enum(['income', 'expense', 'transfer']).optional(),
    to_wallet_id: z.string().optional().nullable(),
    from_wallet_id: z.string().optional().nullable(),
    transaction_date: z.string().optional().nullable(),
    obligation_id: z.string().optional().nullable(),
    related_user_id: z.string().optional().nullable(),
    trip_order_id: z.string().optional().nullable(),
    allow_duplicate: z.boolean().optional(),
    warehouse_enabled: z.boolean().optional(),
  })
  .passthrough();

export const POST = createWebApiHandler(
  {
    routeName: 'web:/api/finance/categorize-op',
    roles: ['admin', 'owner'],
    requiredModule: 'finance',
    bodySchema: categorizeOpBodySchema,
  },
  async ({ body, auth }) => {
    try {
      const {
        id,
        description,
        category_id,
        amount,
        to_wallet_id,
        from_wallet_id,
        transaction_date,
        obligation_id,
        related_user_id,
        warehouse_part,
        warehouse_parts,
        warehouse_enabled,
      } = body as any;

      const organizationId = auth.organizationId;
      const supabase = createAdminClient();
      const cleanId = String(id)
        .replace(/^tbank-deb-/, '')
        .replace(/^tbank-/, '');
      const numAmount = parseFloat(amount || '0') || 0;
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const rawTxDate = transaction_date || nowIso;
      const parsedTxMs = Date.parse(rawTxDate);
      // Защита от будущих меток времени (например, T12:00:00Z = 17:00 UTC+5 при вводе утром),
      // иначе последующая сверка сейфа в течение дня повторно спишет этот расход.
      const txDate = !Number.isNaN(parsedTxMs) && parsedTxMs <= nowMs ? rawTxDate : nowIso;

      // 1. Проверяем, существует ли уже такая транзакция в transactions
      // (по id или по idempotency_key = cleanId)
      const { data: existingTx } = await (supabase.from('transactions') as any)
        .select('id, idempotency_key, from_wallet_id, to_wallet_id, related_user_id')
        .or(`id.eq.${cleanId},idempotency_key.eq.${cleanId}`)
        .maybeSingle();

      // Находим админа для поля created_by только при вставке новой записи
      let adminUserId: string | null = null;
      if (!existingTx) {
        const { data: adminUser } = await (supabase.from('users') as any)
          .select('id')
          .or('roles.cs.{admin},roles.cs.{owner}')
          .limit(1)
          .single();
        adminUserId = adminUser?.id || null;
      }

      // Определение направления и кошельков
      let direction = body.direction || 'expense';
      let fromWallet =
        from_wallet_id !== undefined
          ? from_wallet_id
          : existingTx?.from_wallet_id || (direction === 'expense' ? BANK_ID : null);
      let toWallet =
        to_wallet_id !== undefined
          ? to_wallet_id
          : existingTx?.to_wallet_id || (direction === 'income' ? BANK_ID : null);

      const isFuelPoolTarget = toWallet === FUEL_CARD_ID || toWallet === FUEL_CUBE_ID;
      if (direction !== 'income') {
        if (category_id === WALLET_TRANSFER_CAT) {
          direction = 'transfer';
          if (!toWallet) toWallet = FUEL_CARD_ID;
          if (!fromWallet) fromWallet = BANK_ID;
        } else if (toWallet && !isFuelPoolTarget) {
          // Внутренний перевод между денежными счетами (Р/С ↔ Сейф)
          direction = 'transfer';
          if (!fromWallet) fromWallet = BANK_ID;
        } else if (isFuelPoolTarget) {
          // Покупка Кубика (60 000 ₽) или вывод средств на ТК:
          // остаётся реальным расходом компании (direction = 'expense') И пополняет пул (to_wallet_id)
          direction = 'expense';
          if (!fromWallet) fromWallet = BANK_ID;
        }
      }

      // Разрешение сотрудника (водителя): если передан явно или автопоиск по имени в описании
      let finalRelatedUserId: string | null =
        related_user_id !== undefined
          ? related_user_id || null
          : existingTx?.related_user_id || null;

      if (
        !finalRelatedUserId &&
        (category_id === ADVANCE_CATEGORY_ID || /аванс|суточн/i.test(description || ''))
      ) {
        const descLower = (description || '').toLowerCase();
        const { data: usersList } = await (supabase.from('users') as any)
          .select('id, name')
          .eq('is_active', true);
        if (Array.isArray(usersList)) {
          const matched = usersList.find((u: any) => {
            if (!u.name) return false;
            const words = u.name
              .toLowerCase()
              .split(/\s+/)
              .filter((w: string) => w.length >= 3);
            return words.some((w: string) => descLower.includes(w));
          });
          if (matched) {
            finalRelatedUserId = matched.id;
          }
        }
      }

      // Автоопределение статьи ФССП, если статья не указана или "Прочий расход"
      let resolvedCategoryId = category_id || null;
      const isFsspPattern = /фссп|исполнит|взп|пристав|судебн|удержан.*зарплат/i.test(
        description || '',
      );
      if (!resolvedCategoryId && isFsspPattern) {
        resolvedCategoryId = FSSP_CATEGORY_ID;
      }

      let savedTx: any = null;

      if (existingTx) {
        // Обновляем существующую транзакцию
        const updateData: Record<string, any> = {
          updated_at: new Date().toISOString(),
        };
        if (description !== undefined) updateData.description = String(description).trim();
        if (category_id !== undefined) {
          updateData.category_id = category_id || (isFsspPattern ? FSSP_CATEGORY_ID : null);
        } else if (isFsspPattern && !existingTx.category_id) {
          updateData.category_id = FSSP_CATEGORY_ID;
        }
        if (toWallet !== undefined) updateData.to_wallet_id = toWallet;
        if (fromWallet !== undefined) updateData.from_wallet_id = fromWallet;
        if (direction !== undefined) updateData.direction = direction;
        if (body.trip_order_id !== undefined) updateData.trip_order_id = body.trip_order_id;
        if (finalRelatedUserId !== undefined) updateData.related_user_id = finalRelatedUserId;

        const { data: updated, error: updErr } = await (supabase.from('transactions') as any)
          .update(updateData)
          .eq('id', existingTx.id)
          .select()
          .single();

        if (updErr) {
          return NextResponse.json({ error: updErr.message }, { status: 500 });
        }
        savedTx = updated;
      } else {
        // Защита от ручного задвоения: если пользователь пытается создать общую операцию по ФССП,
        // в то время как в базе на эту дату уже есть банковские списания ФССП
        if (isFsspPattern && numAmount > 0) {
          const txDay = txDate.slice(0, 10);
          const { data: dayFsspTxs } = await (supabase.from('transactions') as any)
            .select('id, amount, description')
            .eq('lifecycle_status', 'approved')
            .eq('settlement_status', 'completed')
            .gte('created_at', `${txDay}T00:00:00`)
            .lte('created_at', `${txDay}T23:59:59`);

          if (Array.isArray(dayFsspTxs)) {
            const fsspMatches = dayFsspTxs.filter((t: any) =>
              /фссп|исполнит|взп|пристав|удержан.*зарплат/i.test(t.description || ''),
            );
            const totalExistingFssp = fsspMatches.reduce(
              (s: number, t: any) => s + (parseFloat(t.amount) || 0),
              0,
            );
            if (fsspMatches.length >= 2 && Math.abs(totalExistingFssp - numAmount) < 1) {
              return NextResponse.json(
                {
                  error: `Платежи ФССП на общую сумму ${numAmount.toLocaleString('ru-RU')} ₽ уже загружены из банка отдельными операциями (${fsspMatches.map((t: any) => `${t.amount} ₽`).join(' + ')}). Ручной дубликат отменен.`,
                },
                { status: 400 },
              );
            }
          }
        }

        // Антидубль: если за ±96ч (по transaction_date ИЛИ created_at) уже проведён расход
        // с этого же реального кошелька (Р/С, Сейф или Карта) на точно эту же сумму — включая топливные пулы.
        if (
          direction === 'expense' &&
          fromWallet &&
          fromWallet !== FUEL_CARD_ID &&
          fromWallet !== FUEL_CUBE_ID &&
          numAmount > 0 &&
          !body.allow_duplicate
        ) {
          const dup = await findRecentDuplicateExpense(supabase, {
            organizationId,
            walletId: fromWallet,
            amount: numAmount,
            txDateIso: txDate,
          });
          if (dup) {
            return NextResponse.json(
              {
                error: `Расход на ${numAmount.toLocaleString('ru-RU')} ₽ с этого кошелька уже проведён («${dup.description}»). Чтобы избежать задвоения, операция заблокирована.`,
                code: 'DUPLICATE_EXPENSE_FOUND',
                duplicate_candidate: dup,
              },
              { status: 409 },
            );
          }
        }

        // Создаем новую запись транзакции для банковской операции или ручного ввода
        const insertData: Record<string, any> = {
          organization_id: organizationId,
          direction,
          amount: numAmount > 0 ? numAmount : 0,
          category_id: resolvedCategoryId,
          from_wallet_id: fromWallet,
          to_wallet_id: toWallet,
          description: description
            ? String(description).trim()
            : direction === 'income'
              ? 'Поступление'
              : 'Расход',
          lifecycle_status: 'approved',
          settlement_status: 'completed',
          transaction_date: txDate,
          created_at: txDate,
          idempotency_key: cleanId,
          created_by: adminUserId,
          trip_order_id: body.trip_order_id || null,
          related_user_id: finalRelatedUserId || null,
        };

        const { data: inserted, error: insErr } = await (supabase.from('transactions') as any)
          .insert(insertData)
          .select()
          .single();

        if (insErr) {
          return NextResponse.json({ error: insErr.message }, { status: 500 });
        }
        savedTx = inserted;
      }

      // 2. АВТОМАТИЧЕСКАЯ СИНХРОНИЗАЦИЯ С КАЛЕНДАРЁМ ПЛАТЕЖЕЙ
      let matchedOblId = obligation_id;

      if (matchedOblId === 'none') {
        matchedOblId = null;
      } else if (!matchedOblId && category_id === LOAN_REPAYMENT_CAT) {
        // Автоподбор активного кредита из таблицы loans
        const { data: loans } = await (supabase.from('loans') as any)
          .select('id, lender_name, monthly_payment, purpose')
          .eq('is_active', true);

        if (Array.isArray(loans) && loans.length > 0) {
          const descLower = (description || '').toLowerCase();
          // 1. Поиск по сумме или по номеру/назначению кредита
          const match =
            loans.find(
              (l: any) =>
                (descLower.includes('19к') ||
                  descLower.includes('19000') ||
                  descLower.includes('19 000')) &&
                Math.abs(parseFloat(l.monthly_payment || '0') - 19310) < 1000,
            ) ||
            loans.find(
              (l: any) =>
                (descLower.includes('32к') ||
                  descLower.includes('32000') ||
                  descLower.includes('32 000')) &&
                Math.abs(parseFloat(l.monthly_payment || '0') - 32300) < 1000,
            ) ||
            loans.find(
              (l: any) =>
                (descLower.includes('55к') ||
                  descLower.includes('55000') ||
                  descLower.includes('55 000')) &&
                Math.abs(parseFloat(l.monthly_payment || '0') - 55000) < 1000,
            ) ||
            loans.find(
              (l: any) => l.purpose && descLower.includes(String(l.purpose).toLowerCase()),
            ) ||
            loans.find(
              (l: any) => Math.abs(parseFloat(l.monthly_payment || '0') - numAmount) <= 1000,
            ) ||
            loans.find((l: any) => descLower.includes((l.lender_name || '').toLowerCase())) ||
            loans[0];

          if (match) {
            matchedOblId = `loan-${match.id}`;
          }
        }
      }

      if (matchedOblId) {
        const period = txDate.slice(0, 7); // YYYY-MM
        const overrideId = `${period}:${matchedOblId}`;
        const payAmount = numAmount > 0 ? numAmount : parseFloat(savedTx?.amount || '0');
        const txIdRef = savedTx?.id || cleanId;

        // Сохраняем отметку об оплате в payment_calendar_overrides
        await (supabase.from('payment_calendar_overrides') as any).upsert({
          organization_id: organizationId,
          id: overrideId,
          period,
          obligation_id: matchedOblId,
          paid_amount: payAmount,
          paid_at: txDate,
          wallet_id: fromWallet,
          custom_notes: `Оплачено через Р/С [tx:${txIdRef}]`,
          updated_at: new Date().toISOString(),
        });

        // Обновляем локальный JSON резерв
        updateLocalSettlements(period, matchedOblId, payAmount, fromWallet, txDate);
      }

      // 3. АВТОМАТИЧЕСКАЯ СИНХРОНИЗАЦИЯ СО СКЛАДОМ ЗАПЧАСТЕЙ (ГАРАЖ)
      const isUUID = (str: any) =>
        typeof str === 'string' &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str);
      const validTxId = savedTx?.id && isUUID(savedTx.id) ? savedTx.id : null;

      let savedPartMovements: any[] = [];

      // Формируем список позиций для оприходования на склад
      let partsToProcess: Array<{
        part_id?: string | null;
        brand: string;
        client_car_model?: string | null;
        name: string;
        article?: string | null;
        quantity: number;
        unit_price: number;
      }> = [];

      if (Array.isArray(warehouse_parts) && warehouse_parts.length > 0) {
        partsToProcess = warehouse_parts
          .filter((p: any) => p && p.name && String(p.name).trim().length > 0)
          .map((p: any) => ({
            part_id: p.part_id || null,
            brand: p.brand || 'canter',
            client_car_model: p.client_car_model ? String(p.client_car_model).trim() : null,
            name: String(p.name).trim(),
            article: p.article ? String(p.article).trim() : null,
            quantity: Math.max(1, Number(p.quantity) || 1),
            unit_price:
              p.unit_price !== undefined && p.unit_price !== null && p.unit_price !== ''
                ? Number(p.unit_price)
                : 0,
          }));
      } else if (warehouse_part && warehouse_part.enabled && warehouse_part.name?.trim()) {
        partsToProcess = [
          {
            part_id: warehouse_part.part_id || null,
            brand: warehouse_part.brand || 'canter',
            client_car_model: warehouse_part.client_car_model
              ? String(warehouse_part.client_car_model).trim()
              : null,
            name: String(warehouse_part.name).trim(),
            article: warehouse_part.article ? String(warehouse_part.article).trim() : null,
            quantity: Math.max(1, Number(warehouse_part.quantity) || 1),
            unit_price:
              warehouse_part.unit_price !== undefined &&
              warehouse_part.unit_price !== null &&
              warehouse_part.unit_price !== ''
                ? Number(warehouse_part.unit_price)
                : Math.round(numAmount / Math.max(1, Number(warehouse_part.quantity) || 1)),
          },
        ];
      }

      if (partsToProcess.length > 0) {
        let actorId = adminUserId;
        if (!actorId) {
          const { data: anyUser } = await (supabase.from('users') as any)
            .select('id')
            .limit(1)
            .single();
          actorId = anyUser?.id || 'e9a1c980-eb1e-5c87-9f6d-c7f67eb28a1d';
        }

        // Сначала удаляем старые движения этой транзакции, чтобы избежать дублей при перезаписи
        if (validTxId) {
          await (supabase.from('part_movements') as any).delete().eq('transaction_id', validTxId);
        }

        for (const item of partsToProcess) {
          const brand = item.brand || 'canter';
          let finalPartName = item.name;
          if (brand === 'client' && item.client_car_model) {
            const modelLower = item.client_car_model.toLowerCase();
            if (!finalPartName.toLowerCase().includes(modelLower)) {
              finalPartName = `[${item.client_car_model}] ${finalPartName}`;
            }
          }

          const article = item.article || null;
          const quantity = item.quantity;
          const unitPrice = item.unit_price;

          let targetPartId = item.part_id || null;

          if (!targetPartId) {
            // Ищем существующую деталь по бренду и наименованию
            const { data: matchedPart } = await (supabase.from('parts') as any)
              .select('id, name, purchase_price')
              .eq('category', brand)
              .ilike('name', finalPartName)
              .limit(1)
              .maybeSingle();

            if (matchedPart) {
              targetPartId = matchedPart.id;
              if (unitPrice > 0) {
                await (supabase.from('parts') as any)
                  .update({
                    purchase_price: unitPrice,
                    article: article || undefined,
                    updated_at: new Date().toISOString(),
                  })
                  .eq('id', matchedPart.id);
              }
            } else {
              // Создаём новую позицию в номенклатуре склада
              const clientPrice = Math.round(unitPrice * 1.3);
              const { data: newPart, error: newPartErr } = await (supabase.from('parts') as any)
                .insert({
                  organization_id: organizationId,
                  name: finalPartName,
                  article,
                  category: brand,
                  unit: 'шт',
                  purchase_price: unitPrice,
                  client_price: clientPrice,
                  min_stock: 1,
                  is_active: true,
                })
                .select('id')
                .single();

              if (!newPartErr && newPart) {
                targetPartId = newPart.id;
              } else {
                console.error('Error creating warehouse part:', newPartErr);
              }
            }
          }

          if (targetPartId) {
            const { data: insertedMv, error: mvInsertErr } = await (
              supabase.from('part_movements') as any
            )
              .insert({
                organization_id: organizationId,
                part_id: targetPartId,
                direction: 'in',
                quantity,
                unit_price: unitPrice,
                transaction_id: validTxId,
                notes: `Оприходовано из расхода: ${description || 'Запчасти'} (${finalPartName})`,
                created_by: actorId,
              })
              .select('id, part_id, quantity, unit_price, part:parts(id, name, category, article)')
              .single();

            if (mvInsertErr) {
              console.error('Error inserting part_movement:', mvInsertErr);
            } else if (insertedMv) {
              savedPartMovements.push(insertedMv);
            }
          }
        }
      } else if (
        (warehouse_enabled === false || (warehouse_part && warehouse_part.enabled === false)) &&
        validTxId
      ) {
        // Пользователь снял отметку оприходования со склада
        await (supabase.from('part_movements') as any).delete().eq('transaction_id', validTxId);
      }

      // Сбрасываем кэш daily-balance, чтобы новые категории и переименования
      // отображались мгновенно без 20-секундной задержки
      invalidateDailyBalanceCache(txDate.slice(0, 10));
      invalidateDailyBalanceCache();
      invalidateWalletsCache();

      return NextResponse.json({
        success: true,
        transaction: savedTx,
        matched_obligation_id: matchedOblId || null,
        warehouse_movement: savedPartMovements[0] || null,
        warehouse_movements: savedPartMovements,
      });
    } catch (err: any) {
      console.error('Error in POST /api/finance/categorize-op:', err);
      return NextResponse.json({ error: err?.message ?? 'Ошибка сервера' }, { status: 500 });
    }
  },
);
