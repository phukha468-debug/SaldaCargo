import { describe, expect, it } from 'vitest';
import { FINANCIAL_CATEGORIES, FINANCIAL_WALLETS, calcTrip } from '@saldacargo/shared';
import { resolveOrganizationFinanceIds } from '../organization';
import {
  aggregateCompanyCashExpenses,
  classifyBusinessExpenseGroup,
  extractFuelLiters,
  isCompanyCashExpense,
  reconcileBankFuelWithTrips,
  type ReportTransactionRow,
} from '../finance';

const ids = resolveOrganizationFinanceIds();

describe('Fuel Pools (Cube 60₽/L & Fuel Card) and Clean Business Reporting', () => {
  it('counts 60 000 ₽ Cube purchase ONCE and excludes all driver Cube write-offs from cash expenses', () => {
    const txs: ReportTransactionRow[] = [
      // 1. Покупка Кубика директором с Р/С: 60 000 ₽ -> пополняет пул FUEL_CUBE
      {
        id: 'tx-buy-cube',
        direction: 'expense',
        amount: '60000.00',
        category_id: FINANCIAL_CATEGORIES.FUEL,
        from_wallet_id: FINANCIAL_WALLETS.BANK,
        to_wallet_id: FINANCIAL_WALLETS.FUEL_CUBE,
        description: 'Покупка ДТ в Кубик (1 000 л × 60 ₽/л)',
        lifecycle_status: 'approved',
        settlement_status: 'completed',
      },
      // 2. Списания водителей из Кубика в рейсах (НЕ должны попадать в финотчёт компании!)
      {
        id: 'tx-driver-cube-1',
        direction: 'expense',
        amount: '12000.00',
        category_id: FINANCIAL_CATEGORIES.FUEL,
        from_wallet_id: FINANCIAL_WALLETS.FUEL_CUBE,
        to_wallet_id: null,
        trip_id: 'trip-1',
        description: 'Расход рейса №401: Заправка из кубика: 200 л',
        lifecycle_status: 'approved',
        settlement_status: 'completed',
      },
      {
        id: 'tx-driver-cube-2',
        direction: 'expense',
        amount: '8400.00',
        category_id: FINANCIAL_CATEGORIES.FUEL,
        from_wallet_id: FINANCIAL_WALLETS.FUEL_CUBE,
        to_wallet_id: null,
        trip_id: 'trip-2',
        description: 'Расход рейса №402: Заправка из кубика: 140 л',
        lifecycle_status: 'approved',
        settlement_status: 'completed',
      },
    ];

    expect(isCompanyCashExpense(txs[0]!, ids)).toBe(true);
    expect(isCompanyCashExpense(txs[1]!, ids)).toBe(false);
    expect(isCompanyCashExpense(txs[2]!, ids)).toBe(false);

    const report = aggregateCompanyCashExpenses(txs);
    expect(report.totalCashExpenses).toBe(60000);
    expect(report.byGroup.fuel).toBe(60000);
    expect(report.cleanItems).toHaveLength(1);
    expect(extractFuelLiters({ description: txs[1]!.description, amount: 12000 }, 60)).toBe(200);
  });

  it('counts multiple Fuel Card (ТК) top-ups during a week-long trip ONCE and ignores driver ТК report', () => {
    const txs: ReportTransactionRow[] = [
      // Пополнение 1 (новый формат expense с to_wallet_id = FUEL_CARD)
      {
        id: 'tk-topup-1',
        direction: 'expense',
        amount: '20000.00',
        category_id: FINANCIAL_CATEGORIES.FUEL,
        from_wallet_id: FINANCIAL_WALLETS.BANK,
        to_wallet_id: FINANCIAL_WALLETS.FUEL_CARD,
        description: 'Пополнение ТК (вт)',
        lifecycle_status: 'approved',
        settlement_status: 'completed',
      },
      // Пополнение 2 (исторический формат transfer из BANK на FUEL_CARD)
      {
        id: 'tk-topup-2',
        direction: 'transfer',
        amount: '30000.00',
        category_id: FINANCIAL_CATEGORIES.FUEL,
        from_wallet_id: FINANCIAL_WALLETS.BANK,
        to_wallet_id: FINANCIAL_WALLETS.FUEL_CARD,
        description: 'Перевод на топливную карту ОПТИ-24 (пт)',
        lifecycle_status: 'approved',
        settlement_status: 'completed',
      },
      // Через неделю машина вернулась из рейса — водитель указал расход по ТК 38 400 ₽
      {
        id: 'tk-driver-trip',
        direction: 'expense',
        amount: '38400.00',
        category_id: FINANCIAL_CATEGORIES.FUEL,
        from_wallet_id: FINANCIAL_WALLETS.FUEL_CARD,
        to_wallet_id: null,
        trip_id: 'trip-week-1',
        description: 'Расход рейса №419 (Топливная карта)',
        lifecycle_status: 'approved',
        settlement_status: 'completed',
      },
    ];

    const report = aggregateCompanyCashExpenses(txs);
    expect(report.totalCashExpenses).toBe(50000);
    expect(report.byGroup.fuel).toBe(50000);

    // При этом в экономике самого АВТОМОБИЛЯ (calcTrip) все заправки из Кубика и ТК учитываются на 100%!
    const vehicleTripMetrics = calcTrip({
      odometer_start: 100000,
      odometer_end: 102480,
      trip_orders: [
        {
          amount: '145000.00',
          driver_pay: '28000.00',
          loaders_data: [{ pay: '4000.00' }],
          lifecycle_status: 'approved',
          settlement_status: 'completed',
        },
      ],
      trip_expenses: [
        { amount: '38400.00', payment_method: 'fuel_card', description: 'ТК за неделю' },
        { amount: '8400.00', payment_method: 'cube', description: 'Кубик 140 л' },
      ],
    });

    expect(vehicleTripMetrics.mileage).toBe(2480);
    expect(vehicleTripMetrics.fuelExpense).toBe(46800); // 38400 + 8400
    expect(vehicleTripMetrics.loaderPay).toBe(4000);
    expect(vehicleTripMetrics.profit).toBe(145000 - 28000 - 4000 - 46800);
  });

  it('counts cash & driver_personal fuel expenses once, while ignoring Bank↔Safe transfers and balance adjustments', () => {
    const txs: ReportTransactionRow[] = [
      {
        id: 'cash-fuel',
        direction: 'expense',
        amount: '3200.00',
        category_id: FINANCIAL_CATEGORIES.FUEL,
        from_wallet_id: FINANCIAL_WALLETS.CASH,
        description: 'Заправка за наличные в рейсе',
        lifecycle_status: 'approved',
        settlement_status: 'completed',
      },
      {
        id: 'internal-transfer',
        direction: 'transfer',
        amount: '50000.00',
        from_wallet_id: FINANCIAL_WALLETS.BANK,
        to_wallet_id: FINANCIAL_WALLETS.CASH,
        description: 'Снятие наличных в сейф',
        lifecycle_status: 'approved',
        settlement_status: 'completed',
      },
      {
        id: 'adj-1',
        direction: 'expense',
        amount: '10000.00',
        from_wallet_id: FINANCIAL_WALLETS.CASH,
        description: 'Корректировка остатка сейфа',
        lifecycle_status: 'approved',
        settlement_status: 'completed',
      },
    ];

    const report = aggregateCompanyCashExpenses(txs);
    expect(report.totalCashExpenses).toBe(3200);
  });

  it('separates Office Payroll, Taxes, Ads, Rent, Loans and Unallocated Warehouse Parts for Review History without double-counting ТО', () => {
    const txs: ReportTransactionRow[] = [
      // Линейная ЗП водителя (НЕ должна попадать в reviewOverheadGroups, т.к. уже в ЗП рейсов!)
      {
        id: 'pay-driver',
        direction: 'expense',
        amount: '40000.00',
        category_id: FINANCIAL_CATEGORIES.PAYROLL_DRIVER,
        from_wallet_id: FINANCIAL_WALLETS.BANK,
        description: 'Выплата зарплаты: Иванов (Рейс №421)',
        related_user: { id: 'u1', name: 'Иванов', roles: ['driver'] },
        lifecycle_status: 'approved',
        settlement_status: 'completed',
      },
      // Офисная ЗП диспетчера и директора (ДОЛЖНА попадать в reviewOverheadGroups!)
      {
        id: 'pay-dispatcher',
        direction: 'expense',
        amount: '45000.00',
        from_wallet_id: FINANCIAL_WALLETS.BANK,
        description: 'ЗП Диспетчера за ноябрь',
        related_user: { id: 'u2', name: 'Анна', roles: ['admin'] },
        category: { code: 'PAYROLL_OFFICE', name: 'ЗП офиса и управления' },
        lifecycle_status: 'approved',
        settlement_status: 'completed',
      },
      {
        id: 'tax-ens',
        direction: 'expense',
        amount: '37000.00',
        from_wallet_id: FINANCIAL_WALLETS.BANK,
        description: 'Оплата ЕНС налоги',
        category: { code: 'TAX', name: 'Налоги' },
        lifecycle_status: 'approved',
        settlement_status: 'completed',
      },
      {
        id: 'ads-avito',
        direction: 'expense',
        amount: '15000.00',
        from_wallet_id: FINANCIAL_WALLETS.BANK,
        description: 'Реклама Авито продвижение',
        category: { code: 'ADVERTISING', name: 'Реклама и маркетинг' },
        lifecycle_status: 'approved',
        settlement_status: 'completed',
      },
      {
        id: 'rent-office',
        direction: 'expense',
        amount: '28000.00',
        from_wallet_id: FINANCIAL_WALLETS.BANK,
        description: 'Аренда офиса и базы',
        category: { code: 'RENT', name: 'Аренда' },
        lifecycle_status: 'approved',
        settlement_status: 'completed',
      },
      // Закупка запчастей на 50 000 ₽, из которых 30 000 ₽ уже списано в заказ-наряды ТО машин
      {
        id: 'parts-buy',
        direction: 'expense',
        amount: '50000.00',
        from_wallet_id: FINANCIAL_WALLETS.BANK,
        description: 'Закупка запчастей на склад',
        category: { code: 'REPAIR_PARTS', name: 'Запчасти' },
        lifecycle_status: 'approved',
        settlement_status: 'completed',
      },
    ];

    expect(classifyBusinessExpenseGroup(txs[0]!)).toBe('payroll_linear');
    expect(classifyBusinessExpenseGroup(txs[1]!)).toBe('payroll_office');

    const report = aggregateCompanyCashExpenses(txs, {
      allocatedServiceOrderPartsAndExternalRub: 30000,
    });

    // Кассовые расходы всего = 40к + 45к + 37к + 15к + 28к + 50к = 215 000 ₽
    expect(report.totalCashExpenses).toBe(215000);
    // Офис + Налоги + Реклама + Аренда = 45к + 37к + 15к + 28к = 125 000 ₽
    expect(report.overheadCashExpenses).toBe(125000);
    // Неразнесённый остаток запчастей на складе = 50 000 - 30 000 = 20 000 ₽ (без дубля с ТО!)
    expect(report.unallocatedPartsStockAmount).toBe(20000);
    // Итого для «Ревью → История» вне авто = 125 000 + 20 000 = 145 000 ₽
    expect(report.totalReviewBusinessOverhead).toBe(145000);
  });

  it('classifies T-Bank SBP and transfer fees into bank_commission instead of other', () => {
    const sbpFee: ReportTransactionRow = {
      id: 'tx-sbp-fee',
      direction: 'expense',
      amount: '42.00',
      from_wallet_id: FINANCIAL_WALLETS.BANK,
      description:
        'Плата за пополнение по операции СБП 2161983890. Терминал IP NIGAMEDYANOV ALEKSA',
      category: { code: 'OTHER_EXPENSE', name: 'Прочий расход' },
      lifecycle_status: 'approved',
      settlement_status: 'completed',
    };

    const commCatTx: ReportTransactionRow = {
      id: 'tx-bank-comm',
      direction: 'expense',
      amount: '17.00',
      from_wallet_id: FINANCIAL_WALLETS.BANK,
      description: 'Комиссия за внешний банковский перевод',
      category: { code: 'COMMISSION', name: 'Комиссия банка' },
      lifecycle_status: 'approved',
      settlement_status: 'completed',
    };

    expect(classifyBusinessExpenseGroup(sbpFee)).toBe('bank_commission');
    expect(classifyBusinessExpenseGroup(commCatTx)).toBe('bank_commission');

    const report = aggregateCompanyCashExpenses([sbpFee, commCatTx]);
    expect(report.byGroup.bank_commission).toBe(59);
    expect(report.byGroup.other).toBe(0);
  });

  it('reconciles T-Auto bank fuel charges against trip fuel expenses without double counting', () => {
    const res = reconcileBankFuelWithTrips(
      [
        // Совпадает с чеком водителя (2 664 ₽ в рейсе №1141) -> 0 дубля
        {
          id: 'bank-1',
          dateIso: '2026-12-07T17:00:56Z',
          amount: 2664.4,
          description: 'Оплата аванса за топливо, в т.ч. НДС 22%',
          tripId: null,
          walletLabel: 'Р/С',
        },
        // Уже явно привязано к рейсу -> 0 дубля
        {
          id: 'bank-2',
          dateIso: '2026-12-07T10:24:56Z',
          amount: 2000,
          description: 'Заправка газель 914',
          tripId: 'trip-1142',
          walletLabel: 'Р/С',
        },
        // Водитель НЕ внёс заправку в рейс -> попадает в unmatchedBankFuelRub
        {
          id: 'bank-3',
          dateIso: '2026-12-08T17:00:56Z',
          amount: 1183.63,
          description: 'Оплата аванса за топливо, в т.ч. НДС 22%',
          tripId: null,
          walletLabel: 'Р/С',
        },
      ],
      [
        {
          id: 'exp-1141',
          tripId: 'trip-1141',
          dateIso: '2026-12-07T12:00:00Z',
          amount: 2664,
          paymentMethod: 'fuel_card',
        },
        // Расход из Кубика не должен матчиться с Т-Авто списанием
        {
          id: 'exp-cube',
          tripId: 'trip-1144',
          dateIso: '2026-12-08T12:00:00Z',
          amount: 1183.63,
          paymentMethod: 'cube',
        },
      ],
    );

    expect(res.matchedBankFuelRub).toBe(4664.4);
    expect(res.unmatchedBankFuelRub).toBe(1183.63);
    expect(res.unmatchedBankFuelItems.map((i) => i.id)).toEqual(['bank-3']);
  });
});
