/* eslint-disable @typescript-eslint/no-explicit-any */
import { createAdminClient } from '@/lib/supabase/admin';
import { syncTBankBalance, fetchTBankStatement, TBankOperation } from '@/lib/tbank';
import { NextResponse } from 'next/server';
import { DEFAULT_ORGANIZATION_ID, getMaxBotEnv } from '@saldacargo/shared';
import {
  getIntegrationConfig,
  invalidateWalletsCache,
  type TBankIntegrationCredentials,
} from '@saldacargo/domain-service';
import { createWebApiHandler } from '@/lib/api';

const BANK_ID = '10000000-0000-0000-0000-000000000001';
const CASH_ID = '10000000-0000-0000-0000-000000000002';
const FUEL_CARD_ID = '10000000-0000-0000-0000-000000000004';
const FUEL_CUBE_ID = '10000000-0000-0000-0000-000000000006';
const CUBE_PRICE_PER_LITER = 60;
const CASH_COLLECT_CAT = '72f677d4-84af-4d0d-a845-a1b63c7ae607';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const dailyBalanceCache = new Map<string, { data: any; timestamp: number }>();
const DAILY_BALANCE_CACHE_TTL = 20000; // 20 секунд

export function invalidateDailyBalanceCache(date?: string) {
  if (date) {
    dailyBalanceCache.delete(date);
    dailyBalanceCache.delete(`${date}:day`);
    dailyBalanceCache.delete(`${date}:week`);
    dailyBalanceCache.delete(`${date}:month`);
    for (const k of dailyBalanceCache.keys()) {
      if (k.startsWith(date) || k.includes(date.slice(0, 7))) dailyBalanceCache.delete(k);
    }
  } else {
    dailyBalanceCache.clear();
  }
}

export const GET = createWebApiHandler(
  {
    routeName: 'web:/api/finance/daily-balance:GET',
    roles: ['admin', 'owner'],
    requiredModule: 'finance',
  },
  async ({ request, auth }) => {
    try {
      const { searchParams } = new URL(request.url);
      const TIMEZONE_OFFSET_HOURS = 5; // Верхняя Салда (UTC+5 / Asia/Yekaterinburg)
      const nowLocal = new Date(Date.now() + TIMEZONE_OFFSET_HOURS * 3600 * 1000);
      const todayYmd = nowLocal.toISOString().slice(0, 10);

      const date = searchParams.get('date') || todayYmd; // YYYY-MM-DD
      const period = (searchParams.get('period') as 'day' | 'week' | 'month') || 'day';
      const forceRefresh = searchParams.get('force') === '1';

      const cacheKey = `${date}:${period}`;
      if (!forceRefresh) {
        const cached = dailyBalanceCache.get(cacheKey);
        if (cached && Date.now() - cached.timestamp < DAILY_BALANCE_CACHE_TTL) {
          return NextResponse.json(cached.data, {
            headers: {
              'Cache-Control': 'public, max-age=10, stale-while-revalidate=20',
              'X-Cache': 'HIT',
            },
          });
        }
      }

      let rangeStart = '';
      let rangeEnd = '';
      let displayRangeStart = date;
      let displayRangeEnd = date;

      if (period === 'day') {
        const parts = date.split('-').map(Number);
        const y = parts[0] ?? 2026;
        const m = parts[1] ?? 1;
        const d = parts[2] ?? 1;
        const startUtc = new Date(Date.UTC(y, m - 1, d, -TIMEZONE_OFFSET_HOURS, 0, 0, 0));
        const endUtc = new Date(Date.UTC(y, m - 1, d, 23 - TIMEZONE_OFFSET_HOURS, 59, 59, 999));
        rangeStart = startUtc.toISOString();
        rangeEnd = endUtc.toISOString();
      } else if (period === 'week') {
        const parts = date.split('-').map(Number);
        const y = parts[0] ?? 2026;
        const m = parts[1] ?? 1;
        const d = parts[2] ?? 1;
        const mid = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
        const day = mid.getUTCDay();
        const diffToMon = day === 0 ? -6 : 1 - day;
        const mon = new Date(mid);
        mon.setUTCDate(mid.getUTCDate() + diffToMon);
        const sun = new Date(mon);
        sun.setUTCDate(mon.getUTCDate() + 6);

        displayRangeStart = mon.toISOString().slice(0, 10);
        displayRangeEnd = sun.toISOString().slice(0, 10);

        const startUtc = new Date(
          Date.UTC(
            mon.getUTCFullYear(),
            mon.getUTCMonth(),
            mon.getUTCDate(),
            -TIMEZONE_OFFSET_HOURS,
            0,
            0,
            0,
          ),
        );
        const endUtc = new Date(
          Date.UTC(
            sun.getUTCFullYear(),
            sun.getUTCMonth(),
            sun.getUTCDate(),
            23 - TIMEZONE_OFFSET_HOURS,
            59,
            59,
            999,
          ),
        );
        rangeStart = startUtc.toISOString();
        rangeEnd = endUtc.toISOString();
      } else if (period === 'month') {
        const y = parseInt(date.slice(0, 4), 10);
        const m = parseInt(date.slice(5, 7), 10);
        const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
        displayRangeStart = `${date.slice(0, 7)}-01`;
        displayRangeEnd = `${date.slice(0, 7)}-${String(lastDay).padStart(2, '0')}`;

        const startUtc = new Date(Date.UTC(y, m - 1, 1, -TIMEZONE_OFFSET_HOURS, 0, 0, 0));
        const endUtc = new Date(
          Date.UTC(y, m - 1, lastDay, 23 - TIMEZONE_OFFSET_HOURS, 59, 59, 999),
        );
        rangeStart = startUtc.toISOString();
        rangeEnd = endUtc.toISOString();
      }

      const supabase = createAdminClient();
      const organizationId = auth.organizationId;

      // 1. Fetch live T-Bank balance and bank statement operations
      let apiBalance: number | null = null;
      let isApiSynced = false;
      let tbankAccountNum = '';
      let bankStatementOps: TBankOperation[] = [];
      let afterPeriodBankOps: TBankOperation[] = [];
      const isCurrentPeriod =
        period === 'day'
          ? date === todayYmd
          : new Date() >= new Date(rangeStart) && new Date() <= new Date(rangeEnd);

      const fromIso = rangeStart.replace('.000Z', 'Z');
      // Всегда запрашиваем выписку от начала периода до текущего момента (без жёсткого `to`),
      // чтобы: (1) корректно поймать клиринг выходных дней, и (2) для прошлых периодов
      // точно восстановить реальный остаток Р/С на конец/начало периода от живого баланса Т-Банка.
      try {
        const tbankIntegration = await getIntegrationConfig<TBankIntegrationCredentials>(
          supabase,
          organizationId,
          'tbank',
        ).catch(() => null);

        const tbankToken = tbankIntegration?.isEnabled
          ? tbankIntegration.credentials.token || undefined
          : undefined;
        const tbankAcc =
          tbankIntegration?.credentials.account_number ||
          (typeof tbankIntegration?.config.account_number === 'string'
            ? tbankIntegration.config.account_number
            : undefined);

        const syncPromise = syncTBankBalance(forceRefresh, {
          token: tbankToken,
          accountNumber: tbankAcc,
          cacheKey: organizationId,
          allowEnvFallback: organizationId === DEFAULT_ORGANIZATION_ID,
        });
        const statementPromise = fetchTBankStatement(
          fromIso,
          undefined,
          tbankToken,
          tbankAcc,
          forceRefresh,
        );
        const timeoutPromise = new Promise<null>((resolve) =>
          setTimeout(() => resolve(null), 6000),
        );

        const [syncResult, statementResult] = await Promise.all([
          Promise.race([syncPromise, timeoutPromise]) as any,
          Promise.race([statementPromise, timeoutPromise]) as any,
        ]);

        if (syncResult?.success && typeof syncResult.balance === 'number') {
          apiBalance = syncResult.balance;
          isApiSynced = true;
          tbankAccountNum = syncResult.accountNumber || '';
        }

        if (Array.isArray(statementResult)) {
          // Фильтруем операции строго по реальной локальной дате авторизации клиентом (authorizationDate в UTC+5)
          const getOpLocalDate = (op: any) => {
            const raw = op.authorizationDate || op.operationDate || op.trxnPostDate;
            if (!raw) return '';
            return new Date(new Date(raw).getTime() + TIMEZONE_OFFSET_HOURS * 3600 * 1000)
              .toISOString()
              .slice(0, 10);
          };

          if (period === 'day') {
            bankStatementOps = statementResult.filter((op: any) => getOpLocalDate(op) === date);
            if (!isCurrentPeriod) {
              afterPeriodBankOps = statementResult.filter((op: any) => getOpLocalDate(op) > date);
            }
          } else {
            bankStatementOps = statementResult.filter((op: any) => {
              const opDate = getOpLocalDate(op);
              return opDate >= displayRangeStart && opDate <= displayRangeEnd;
            });
            if (!isCurrentPeriod) {
              afterPeriodBankOps = statementResult.filter(
                (op: any) => getOpLocalDate(op) > displayRangeEnd,
              );
            }
          }
        }
      } catch (e) {
        console.error('TBank auto-sync/statement error in daily-balance:', e);
      }

      // 2. Fetch all transactions for this period
      const txSelect =
        'id, amount, direction, description, created_at, transaction_date, from_wallet_id, to_wallet_id, category_id, counterparty_id, related_user_id, trip_order_id, trip_id, idempotency_key, ' +
        'category:transaction_categories(id, name, code), ' +
        'counterparty:counterparties(id, name), ' +
        'related_user:users!transactions_related_user_id_fkey(id, name)';

      const [
        { data: dayTxs },
        { data: dayTripOrders },
        { data: dayCollections },
        { data: auditRow },
        { data: categoriesList },
        { data: calendarOverrides },
        bankDebitLinksRes,
      ] = await Promise.all([
        // Transactions of the period
        (supabase.from('transactions') as any)
          .select(txSelect)
          .eq('lifecycle_status', 'approved')
          .eq('settlement_status', 'completed')
          .or('from_wallet_id.not.is.null,to_wallet_id.not.is.null')
          .or('description.is.null,description.neq.Корректировка остатка')
          .or(
            `and(transaction_date.gte.${rangeStart},transaction_date.lte.${rangeEnd}),and(transaction_date.is.null,created_at.gte.${rangeStart},created_at.lte.${rangeEnd})`,
          )
          .order('created_at', { ascending: false }),

        // All Trip orders of this period with Bank/QR payment (только подтвержденные и оплаченные поступления!)
        (supabase.from('trip_orders') as any)
          .select(
            'id, amount, created_at, payment_method, description, settlement_status, lifecycle_status, counterparty:counterparties(id, name), trip:trips!inner(id, trip_number, driver_id, driver:users!trips_driver_id_fkey(id, name))',
          )
          .in('payment_method', ['bank_invoice', 'qr'])
          .eq('settlement_status', 'completed')
          .eq('lifecycle_status', 'approved')
          .gte('created_at', rangeStart)
          .lte('created_at', rangeEnd)
          .order('created_at', { ascending: false }),

        // Cash collections settled in this period (Safe income)
        (supabase.from('cash_collections') as any)
          .select(
            'id, amount, created_at, note, driver:users!cash_collections_driver_id_fkey(name)',
          )
          .gte('created_at', rangeStart)
          .lte('created_at', rangeEnd),

        // Audit status for this date
        (supabase.from('daily_finance_audits') as any).select('*').eq('date', date).maybeSingle(),

        // Available categories for editing
        (supabase.from('transaction_categories') as any)
          .select('id, name, code, direction')
          .order('name', { ascending: true }),

        // Payment calendar overrides for the month to match paid obligations
        (supabase.from('payment_calendar_overrides') as any)
          .select('*')
          .eq('period', date.slice(0, 7)),

        // Привязки банковских списаний к расходам (без дублей)
        (supabase.from('bank_debit_links') as any)
          .select('id, bank_operation_id, transaction_id, allocated_amount, bank_operation_amount')
          .gte('created_at', new Date(Date.now() - 45 * 24 * 3600 * 1000).toISOString()),
      ]);
      const bankDebitLinks = bankDebitLinksRes?.error ? [] : (bankDebitLinksRes?.data ?? []);

      // 3. Последний подтвержденный аудит ДО начала текущего периода (displayRangeStart)
      // и последний подтвержденный аудит ВНУТРИ текущего периода (для корректного итога недели/месяца)
      const [{ data: priorAudit }, { data: latestAuditInPeriod }] = await Promise.all([
        (supabase.from('daily_finance_audits') as any)
          .select('*')
          .eq('status', 'confirmed')
          .lt('date', displayRangeStart)
          .order('date', { ascending: false })
          .order('audited_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
        (supabase.from('daily_finance_audits') as any)
          .select('*')
          .eq('status', 'confirmed')
          .gte('date', displayRangeStart)
          .lte('date', displayRangeEnd)
          .order('date', { ascending: false })
          .order('audited_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);

      const auditCutoff =
        priorAudit?.audited_at ||
        (priorAudit ? `${priorAudit.date}T19:00:00Z` : '2026-10-14T09:57:13Z');
      const baseAuditCash = Number(priorAudit?.safe_cash_actual ?? 29000);
      const baseAuditFuel = Math.max(0, Number(priorAudit?.fuel_card_balance ?? 926.13));

      let priorColQuery = (supabase.from('cash_collections') as any)
        .select('amount, note')
        .lt('created_at', rangeStart);
      if (priorAudit) priorColQuery = priorColQuery.gt('created_at', auditCutoff);

      let priorCashInQuery = (supabase.from('transactions') as any)
        .select('amount')
        .eq('to_wallet_id', CASH_ID)
        .eq('lifecycle_status', 'approved')
        .eq('settlement_status', 'completed')
        .neq('category_id', CASH_COLLECT_CAT)
        .lt('created_at', rangeStart);
      if (priorAudit) priorCashInQuery = priorCashInQuery.gt('created_at', auditCutoff);

      let priorCashOutQuery = (supabase.from('transactions') as any)
        .select('amount')
        .eq('from_wallet_id', CASH_ID)
        .eq('lifecycle_status', 'approved')
        .eq('settlement_status', 'completed')
        .lt('created_at', rangeStart);
      if (priorAudit) priorCashOutQuery = priorCashOutQuery.gt('created_at', auditCutoff);

      let priorFuelInQuery = (supabase.from('transactions') as any)
        .select('amount')
        .eq('to_wallet_id', FUEL_CARD_ID)
        .eq('lifecycle_status', 'approved')
        .eq('settlement_status', 'completed')
        .lt('created_at', rangeStart);
      if (priorAudit) priorFuelInQuery = priorFuelInQuery.gt('created_at', auditCutoff);

      let priorFuelOutQuery = (supabase.from('transactions') as any)
        .select('amount')
        .eq('from_wallet_id', FUEL_CARD_ID)
        .eq('lifecycle_status', 'approved')
        .eq('settlement_status', 'completed')
        .lt('created_at', rangeStart);
      if (priorAudit) priorFuelOutQuery = priorFuelOutQuery.gt('created_at', auditCutoff);

      const [
        { data: priorBankOrders },
        { data: priorCollections },
        { data: priorBankIn },
        { data: priorBankOut },
        { data: priorCashIn },
        { data: priorCashOut },
        { data: priorFuelIn },
        { data: priorFuelOut },
        { data: priorCubeIn },
        { data: priorCubeOut },
      ] = await Promise.all([
        (supabase.from('trip_orders') as any)
          .select('amount')
          .in('payment_method', ['bank_invoice', 'qr'])
          .eq('settlement_status', 'completed')
          .eq('lifecycle_status', 'approved')
          .lt('created_at', rangeStart),

        priorColQuery,

        (supabase.from('transactions') as any)
          .select('amount, trip_order_id')
          .eq('to_wallet_id', BANK_ID)
          .eq('lifecycle_status', 'approved')
          .eq('settlement_status', 'completed')
          .lt('created_at', rangeStart),

        (supabase.from('transactions') as any)
          .select('amount')
          .eq('from_wallet_id', BANK_ID)
          .eq('lifecycle_status', 'approved')
          .eq('settlement_status', 'completed')
          .lt('created_at', rangeStart),

        priorCashInQuery,
        priorCashOutQuery,
        priorFuelInQuery,
        priorFuelOutQuery,

        (supabase.from('transactions') as any)
          .select('amount')
          .eq('to_wallet_id', FUEL_CUBE_ID)
          .eq('lifecycle_status', 'approved')
          .eq('settlement_status', 'completed')
          .lt('created_at', rangeStart),

        (supabase.from('transactions') as any)
          .select('amount')
          .eq('from_wallet_id', FUEL_CUBE_ID)
          .eq('lifecycle_status', 'approved')
          .eq('settlement_status', 'completed')
          .lt('created_at', rangeStart),
      ]);

      const sumArr = (arr: any[]) =>
        (arr ?? []).reduce((s, r) => s + parseFloat(r.amount ?? '0'), 0);

      // Исключаем взаимозачёты из инкассаций сейфа (деньги не сдавались в сейф, а оставались у сотрудников)
      const cleanDayCollections = ((dayCollections ?? []) as any[]).filter(
        (c: any) => !/взаимозач/i.test(c.note || ''),
      );
      const cleanPriorCollections = ((priorCollections ?? []) as any[]).filter(
        (c: any) => !/взаимозач/i.test(c.note || ''),
      );

      const priorBankInClean = (priorBankIn ?? [])
        .filter((r: any) => !r.trip_order_id)
        .reduce((s: number, r: any) => s + parseFloat(r.amount ?? '0'), 0);

      const morningBank =
        sumArr(priorBankOrders ?? []) + priorBankInClean - sumArr(priorBankOut ?? []);
      const morningCash =
        (priorAudit ? baseAuditCash : 0) +
        sumArr(cleanPriorCollections) +
        sumArr(priorCashIn ?? []) -
        sumArr(priorCashOut ?? []);
      const morningFuel = Math.max(
        0,
        (priorAudit ? baseAuditFuel : 0) + sumArr(priorFuelIn ?? []) - sumArr(priorFuelOut ?? []),
      );
      const morningCube = Math.max(0, sumArr(priorCubeIn ?? []) - sumArr(priorCubeOut ?? []));

      // 4. Compute day's movements per wallet
      // Дедупликация: исключаем сводные дубликаты ручных операций (например общая запись ФССП,
      // когда в тот же день уже есть детальные списания из банка, сумма которых точно совпадает)
      const filteredDayTxs = ((dayTxs ?? []) as any[]).filter((tx, _, arr) => {
        const isFssp = /фссп|исполнит|взп|пристав|удержан.*зарплат/i.test(
          `${tx.description || ''} ${tx.category?.name || ''}`,
        );
        if (!isFssp) return true;

        const amt = parseFloat(tx.amount ?? '0');
        const otherFssp = arr.filter(
          (o: any) =>
            o.id !== tx.id &&
            /фссп|исполнит|взп|пристав|удержан.*зарплат/i.test(
              `${o.description || ''} ${o.category?.name || ''}`,
            ),
        );
        if (otherFssp.length >= 2) {
          const sumOthers = otherFssp.reduce(
            (s: number, o: any) => s + parseFloat(o.amount ?? '0'),
            0,
          );
          if (Math.abs(sumOthers - amt) < 1) {
            return false;
          }
        }
        return true;
      });

      // From day trip orders
      let bankDayIn = (dayTripOrders ?? []).reduce(
        (s: number, o: any) => s + parseFloat(o.amount ?? '0'),
        0,
      );
      let bankDayOut = 0;

      let cashDayIn = cleanDayCollections.reduce(
        (s: number, c: any) => s + parseFloat(c.amount ?? '0'),
        0,
      );
      let cashDayOut = 0;

      let fuelDayIn = 0;
      let fuelDayOut = 0;
      let cubeDayIn = 0;
      let cubeDayOut = 0;

      for (const tx of filteredDayTxs) {
        const amt = parseFloat(tx.amount ?? '0');
        if (tx.direction === 'income') {
          if (tx.to_wallet_id === BANK_ID && !tx.trip_order_id) bankDayIn += amt;
          else if (tx.to_wallet_id === CASH_ID && tx.category_id !== CASH_COLLECT_CAT)
            cashDayIn += amt;
          else if (tx.to_wallet_id === FUEL_CARD_ID) fuelDayIn += amt;
          else if (tx.to_wallet_id === FUEL_CUBE_ID) cubeDayIn += amt;
        } else if (tx.direction === 'expense') {
          if (tx.from_wallet_id === BANK_ID) bankDayOut += amt;
          else if (tx.from_wallet_id === CASH_ID) cashDayOut += amt;
          else if (tx.from_wallet_id === FUEL_CARD_ID) fuelDayOut += amt;
          else if (tx.from_wallet_id === FUEL_CUBE_ID) cubeDayOut += amt;

          // Покупка Кубика или вывод средств на ТК через expense с to_wallet_id пополняет пул!
          if (tx.to_wallet_id === FUEL_CARD_ID) fuelDayIn += amt;
          else if (tx.to_wallet_id === FUEL_CUBE_ID) cubeDayIn += amt;
        } else if (tx.direction === 'transfer') {
          if (tx.from_wallet_id === BANK_ID) bankDayOut += amt;
          else if (tx.from_wallet_id === CASH_ID) cashDayOut += amt;
          else if (tx.from_wallet_id === FUEL_CARD_ID) fuelDayOut += amt;
          else if (tx.from_wallet_id === FUEL_CUBE_ID) cubeDayOut += amt;

          if (tx.to_wallet_id === BANK_ID) bankDayIn += amt;
          else if (tx.to_wallet_id === CASH_ID && tx.category_id !== CASH_COLLECT_CAT)
            cashDayIn += amt;
          else if (tx.to_wallet_id === FUEL_CARD_ID) fuelDayIn += amt;
          else if (tx.to_wallet_id === FUEL_CUBE_ID) cubeDayIn += amt;
        }
      }

      // Если подключена и получена живая выписка Т-Банка через API — это 100% точный источник правды по Р/С
      if (bankStatementOps && bankStatementOps.length > 0) {
        const apiOpIn = bankStatementOps
          .filter((op: any) => op.typeOfOperation === 'Credit')
          .reduce((s: number, op: any) => s + (op.operationAmount || op.rubleAmount || 0), 0);
        const apiOpOut = bankStatementOps
          .filter((op: any) => op.typeOfOperation === 'Debit')
          .reduce((s: number, op: any) => s + (op.operationAmount || op.rubleAmount || 0), 0);

        bankDayIn = apiOpIn;
        bankDayOut = apiOpOut;
      }

      const afterPeriodBankIn = afterPeriodBankOps
        .filter((op: any) => op.typeOfOperation === 'Credit')
        .reduce((s: number, op: any) => s + (op.operationAmount || op.rubleAmount || 0), 0);
      const afterPeriodBankOut = afterPeriodBankOps
        .filter((op: any) => op.typeOfOperation === 'Debit')
        .reduce((s: number, op: any) => s + (op.operationAmount || op.rubleAmount || 0), 0);

      const eveningBankCalc = morningBank + bankDayIn - bankDayOut;
      // Если есть живой баланс Т-Банка — всегда считаем реальные остатки от него
      // (для текущего периода напрямую, для прошлого — вычитая движения после конца периода).
      const actualEveningBank =
        apiBalance !== null
          ? isCurrentPeriod
            ? apiBalance
            : apiBalance - afterPeriodBankIn + afterPeriodBankOut
          : eveningBankCalc;
      const actualMorningBank =
        apiBalance !== null ? actualEveningBank - bankDayIn + bankDayOut : morningBank;

      // Честный расчет остатков Сейфа и Топливной карты:
      // Начало периода = аудит до displayRangeStart + движения до rangeStart.
      // Конец периода = если внутри периода был подтвержденный аудит (например, сверка сейфа 5 дек),
      // считаем от последнего подтвержденного аудита + движения строго после audited_at.
      const actualMorningCash = morningCash;
      let actualEveningCash = morningCash + cashDayIn - cashDayOut;

      const actualMorningFuel = Math.max(0, morningFuel);
      const actualMorningCube = Math.max(0, morningCube);
      const actualEveningCube = Math.max(0, morningCube + cubeDayIn - cubeDayOut);
      const cubeLiters = Math.round(actualEveningCube / CUBE_PRICE_PER_LITER);
      let actualEveningFuel = Math.max(0, morningFuel + fuelDayIn - fuelDayOut);

      const effectiveEndAudit =
        auditRow?.status === 'confirmed' ? auditRow : latestAuditInPeriod || null;

      if (effectiveEndAudit) {
        const endAuditMs = effectiveEndAudit.audited_at
          ? Date.parse(effectiveEndAudit.audited_at)
          : Date.parse(`${effectiveEndAudit.date}T19:00:00Z`);

        let cashAfterIn = 0;
        let cashAfterOut = 0;
        let fuelAfterIn = 0;
        let fuelAfterOut = 0;

        for (const c of cleanDayCollections) {
          if (Date.parse(c.created_at) > endAuditMs) {
            cashAfterIn += parseFloat(c.amount ?? '0');
          }
        }
        for (const tx of filteredDayTxs) {
          const txMs = Date.parse(tx.created_at);
          if (!Number.isFinite(txMs) || txMs <= endAuditMs) continue;
          const amt = parseFloat(tx.amount ?? '0');
          if (tx.direction === 'income') {
            if (tx.to_wallet_id === CASH_ID && tx.category_id !== CASH_COLLECT_CAT)
              cashAfterIn += amt;
            else if (tx.to_wallet_id === FUEL_CARD_ID) fuelAfterIn += amt;
          } else if (tx.direction === 'expense') {
            if (tx.from_wallet_id === CASH_ID) cashAfterOut += amt;
            else if (tx.from_wallet_id === FUEL_CARD_ID) fuelAfterOut += amt;
            if (tx.to_wallet_id === FUEL_CARD_ID) fuelAfterIn += amt;
          } else if (tx.direction === 'transfer') {
            if (tx.from_wallet_id === CASH_ID) cashAfterOut += amt;
            else if (tx.from_wallet_id === FUEL_CARD_ID) fuelAfterOut += amt;
            if (tx.to_wallet_id === CASH_ID && tx.category_id !== CASH_COLLECT_CAT)
              cashAfterIn += amt;
            else if (tx.to_wallet_id === FUEL_CARD_ID) fuelAfterIn += amt;
          }
        }

        if (
          effectiveEndAudit.safe_cash_actual !== undefined &&
          effectiveEndAudit.safe_cash_actual !== null
        ) {
          actualEveningCash =
            Number(effectiveEndAudit.safe_cash_actual) + cashAfterIn - cashAfterOut;
        }
        if (
          effectiveEndAudit.fuel_card_balance !== undefined &&
          effectiveEndAudit.fuel_card_balance !== null
        ) {
          actualEveningFuel = Math.max(
            0,
            Number(effectiveEndAudit.fuel_card_balance) + fuelAfterIn - fuelAfterOut,
          );
        }
      }

      // Привязанные движения по складу запчастей (Гараж)
      const dayTxIds = filteredDayTxs.map((t: any) => t.id).filter(Boolean);
      const movementsMap = new Map<string, any>();
      const movementsListMap = new Map<string, any[]>();
      if (dayTxIds.length > 0) {
        try {
          const { data: mvs } = await (supabase.from('part_movements') as any)
            .select(
              'id, transaction_id, part_id, quantity, unit_price, part:parts(id, name, category, article)',
            )
            .in('transaction_id', dayTxIds);

          if (Array.isArray(mvs)) {
            for (const m of mvs) {
              if (m.transaction_id) {
                const item = {
                  movement_id: m.id,
                  part_id: m.part_id,
                  name: m.part?.name || 'Запчасть',
                  brand: m.part?.category || 'canter',
                  article: m.part?.article || null,
                  quantity: Number(m.quantity) || 1,
                  unit_price: Number(m.unit_price) || 0,
                };
                if (!movementsMap.has(m.transaction_id)) {
                  movementsMap.set(m.transaction_id, item);
                }
                const list = movementsListMap.get(m.transaction_id) || [];
                list.push(item);
                movementsListMap.set(m.transaction_id, list);
              }
            }
          }
        } catch (mvErr) {
          console.error('Error fetching warehouse movements in daily-balance:', mvErr);
        }
      }

      const result = {
        date,
        period,
        range_start: displayRangeStart,
        range_end: displayRangeEnd,
        is_today: isCurrentPeriod,
        wallets: {
          bank: {
            id: BANK_ID,
            name: 'Р/С Банк',
            account_number: tbankAccountNum,
            api_synced: isApiSynced,
            morning: actualMorningBank,
            inflow: bankDayIn,
            outflow: bankDayOut,
            evening: actualEveningBank,
          },
          cash: {
            id: CASH_ID,
            name: 'Сейф (Наличные)',
            morning: actualMorningCash,
            inflow: cashDayIn,
            outflow: cashDayOut,
            evening: actualEveningCash,
          },
          fuel_card: {
            id: FUEL_CARD_ID,
            name: 'Топливная карта',
            morning: actualMorningFuel,
            inflow: fuelDayIn,
            outflow: fuelDayOut,
            evening: actualEveningFuel,
          },
          fuel_cube: {
            id: FUEL_CUBE_ID,
            name: 'Кубик ДТ (База)',
            morning: actualMorningCube,
            inflow: cubeDayIn,
            outflow: cubeDayOut,
            evening: actualEveningCube,
            liters: cubeLiters,
            price_per_liter: CUBE_PRICE_PER_LITER,
          },
        },
        audit: auditRow || null,
        transactions: filteredDayTxs.map((t: any) => ({
          ...t,
          warehouse_part: movementsMap.get(t.id) || null,
          warehouse_parts: movementsListMap.get(t.id) || [],
        })),
        trip_orders: dayTripOrders ?? [],
        cash_collections: cleanDayCollections,
        bank_operations: bankStatementOps,
        bank_debit_links: bankDebitLinks,
        categories: categoriesList ?? [],
        calendar_overrides: calendarOverrides ?? [],
      };

      if (isApiSynced) {
        dailyBalanceCache.set(cacheKey, { data: result, timestamp: Date.now() });
      }

      return NextResponse.json(result, {
        headers: {
          'Cache-Control': 'public, max-age=10, stale-while-revalidate=20',
          'X-Cache': 'MISS',
        },
      });
    } catch (err: any) {
      console.error('Error in daily-balance route:', err);
      return NextResponse.json({ error: err?.message ?? 'Ошибка сервера' }, { status: 500 });
    }
  },
);

export const POST = createWebApiHandler(
  {
    routeName: 'web:/api/finance/daily-balance',
    roles: ['admin', 'owner'],
    requiredModule: 'finance',
  },
  async ({ request, auth }) => {
    const body = await request.json();
    const {
      date,
      safe_cash_actual,
      safe_cash_expected,
      bank_balance,
      fuel_card_balance,
      notes,
      audited_by,
    } = body;

    if (!date) return NextResponse.json({ error: 'Дата обязательна' }, { status: 400 });

    const organizationId = auth.organizationId || DEFAULT_ORGANIZATION_ID;
    const supabase = createAdminClient();
    const actual = parseFloat(safe_cash_actual ?? '0');
    const expected = parseFloat(safe_cash_expected ?? '0');
    const discrepancy = actual - expected;
    const status = Math.abs(discrepancy) < 0.01 ? 'confirmed' : 'discrepancy';

    const auditId = organizationId === DEFAULT_ORGANIZATION_ID ? date : `${organizationId}:${date}`;
    const payload = {
      id: auditId,
      organization_id: organizationId,
      date,
      audited_at: new Date().toISOString(),
      audited_by: audited_by || 'Директор',
      safe_cash_actual: actual,
      safe_cash_expected: expected,
      safe_discrepancy: discrepancy,
      bank_balance: parseFloat(bank_balance ?? '0'),
      fuel_card_balance: parseFloat(fuel_card_balance ?? '0'),
      status,
      notes: notes || '',
      updated_at: new Date().toISOString(),
    };

    const { data, error } = await (supabase.from('daily_finance_audits') as any)
      .upsert(payload, { onConflict: 'organization_id,date' })
      .select()
      .single();

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    invalidateWalletsCache(organizationId);
    invalidateDailyBalanceCache(date);

    // 2. Отправка отчёта руководителю в мессенджер MAX
    const maxToken = getMaxBotEnv()?.token;

    const sign = discrepancy >= 0 ? '+' : '';
    const statusEmoji = status === 'confirmed' ? '✅' : '⚠️ РАСХОЖДЕНИЕ!';
    const msg =
      `🔒 СУТОЧНЫЙ АУДИТ КАССЫ — ${date}\n` +
      `Статус: ${statusEmoji}\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      `💼 Сейф (факт): ${actual.toLocaleString('ru-RU')} ₽\n` +
      `📋 Сейф (по учету): ${expected.toLocaleString('ru-RU')} ₽\n` +
      `⚖️ Расхождение: ${sign}${discrepancy.toLocaleString('ru-RU')} ₽\n` +
      `🏦 Р/С Банк: ${parseFloat(bank_balance ?? '0').toLocaleString('ru-RU')} ₽\n` +
      `⛽ Топливная карта: ${parseFloat(fuel_card_balance ?? '0').toLocaleString('ru-RU')} ₽\n` +
      `👤 Проверил: ${audited_by || 'Директор'}\n` +
      (notes ? `💬 Примечание: ${notes}\n` : '') +
      `━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      `🔗 https://salda-cargo.ru/finance?tab=daily`;

    if (maxToken) {
      try {
        const { data: adminUsers } = await (supabase
          .from('users')
          .select('id, name, max_user_id, roles') as any);

        const recipients = (adminUsers ?? [])
          .filter(
            (u: any) =>
              u.max_user_id &&
              (u.roles?.includes('admin') ||
                u.roles?.includes('owner') ||
                u.roles?.includes('director') ||
                u.roles?.includes('dispatcher')),
          )
          .map((u: any) => u.max_user_id);

        const uniqueRecipients = Array.from(new Set([...recipients, '56628256', '76489387']));

        await Promise.allSettled(
          uniqueRecipients.map(async (userId) => {
            try {
              await fetch(`https://botapi.max.ru/messages?user_id=${userId}`, {
                method: 'POST',
                headers: {
                  Authorization: maxToken,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({ text: msg }),
              });
            } catch (e) {
              console.error(`Failed to send MAX audit notification to ${userId}:`, e);
            }
          }),
        );
      } catch (maxErr) {
        console.error('MAX Bot audit notification error:', maxErr);
      }
    }

    return NextResponse.json({ ok: true, audit: data });
  },
);
