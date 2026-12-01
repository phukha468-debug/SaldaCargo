import { describe, expect, it } from 'vitest';
import { buildDailyExpenses, buildDailyIncomes } from '../buildDailyItems';
import {
  BANK_ID,
  CASH_ID,
  FUEL_CARD_ID,
  FUEL_CUBE_ID,
  type DailyBalanceData,
  type LinkableOrderItem,
} from '../types';
import {
  cleanExpenseDescription,
  detectBrandFromText,
  getFilteredCategories,
  getWeekDates,
  pickBestLinkableOrders,
  resolveExpenseCategory,
} from '../utils';

describe('daily-control utils', () => {
  it('computes Monday-Sunday week bounds for a Sunday date', () => {
    expect(getWeekDates('2026-11-22')).toEqual({
      weekStart: '2026-11-16',
      weekEnd: '2026-11-22',
    });
  });

  it('cleans bank noise and classifies expense categories', () => {
    expect(cleanExpenseDescription('Оплата ГСМ, НДС не облагается ИНН 6607000001')).toBe(
      'Оплата ГСМ',
    );
    expect(cleanExpenseDescription('Комиссия банка за входящий перевод')).toBe('Комиссия банка');
    expect(resolveExpenseCategory('Оплата топлива АЗС Лукойл', 'Прочие расходы')).toBe(
      'ГСМ / Топливо',
    );
    expect(resolveExpenseCategory('Любой текст', 'Запчасти')).toBe('Запчасти');
  });

  it('collapses multiple payroll categories into one ФОТ entry for expenses', () => {
    const res = getFilteredCategories(
      [
        { id: '1', name: 'Выручка', code: 'REV', direction: 'income' },
        { id: '2', name: 'ЗП водителям', code: 'PAYROLL_DRIVER', direction: 'expense' },
        { id: '3', name: 'ЗП механикам', code: 'PAYROLL_MECHANIC', direction: 'expense' },
        { id: '4', name: 'Запчасти', code: 'PARTS', direction: 'expense' },
      ],
      'expense',
      '3',
    );
    expect(res).toEqual([
      { id: '3', name: 'Зарплата (ФОТ)' },
      { id: '4', name: 'Запчасти' },
    ]);
  });

  it('detects vehicle brand from description text', () => {
    expect(detectBrandFromText('Рессора на Валдай')).toBe('valday');
    expect(detectBrandFromText('Колодки Газель Next')).toBe('gazelle');
    expect(detectBrandFromText('Масло моторное 10W40')).toBe('consumables');
    expect(detectBrandFromText('Фильтр Fuso Canter')).toBe('consumables');
    expect(detectBrandFromText('Сцепление Fuso Canter')).toBe('canter');
  });

  it('picks exact single or pair sum when auto-matching linkable orders', () => {
    const orders: LinkableOrderItem[] = [
      {
        id: 'o1',
        trip_id: 't1',
        amount: '1000',
        payment_method: 'invoice',
        settlement_status: 'pending',
        lifecycle_status: 'approved',
        created_at: '2026-11-20T10:00:00Z',
        counterparty: { id: 'c1', name: 'Альфа' },
      },
      {
        id: 'o2',
        trip_id: 't2',
        amount: '1500',
        payment_method: 'invoice',
        settlement_status: 'pending',
        lifecycle_status: 'approved',
        created_at: '2026-11-20T11:00:00Z',
        counterparty: { id: 'c1', name: 'Альфа' },
      },
    ];
    expect(pickBestLinkableOrders(orders, 1500)).toEqual(['o2']);
    expect(pickBestLinkableOrders(orders, 2500)).toEqual(['o1', 'o2']);
  });

  it('deduplicates summary FSSP row matching sum of detailed FSSP rows', () => {
    const data: DailyBalanceData = {
      date: '2026-11-20',
      is_today: false,
      wallets: {
        bank: {
          id: BANK_ID,
          name: 'Банк',
          account_number: '40802',
          api_synced: true,
          morning: 0,
          inflow: 0,
          outflow: 0,
          evening: 0,
        },
        cash: { id: 'c', name: 'Сейф', morning: 0, inflow: 0, outflow: 0, evening: 0 },
        fuel_card: { id: 'f', name: 'Топливо', morning: 0, inflow: 0, outflow: 0, evening: 0 },
      },
      audit: null,
      transactions: [
        {
          id: 'summary',
          amount: '3000',
          direction: 'expense',
          description: 'ФССП удержание из зарплаты',
          created_at: '2026-11-20T10:00:00Z',
          from_wallet_id: BANK_ID,
          to_wallet_id: null,
          category: null,
          counterparty: null,
          related_user: null,
        },
        {
          id: 'part-1',
          amount: '1000',
          direction: 'expense',
          description: '//ВЗП// ФССП ИП 1',
          created_at: '2026-11-20T10:01:00Z',
          from_wallet_id: BANK_ID,
          to_wallet_id: null,
          category: null,
          counterparty: null,
          related_user: null,
        },
        {
          id: 'part-2',
          amount: '2000',
          direction: 'expense',
          description: '//ВЗП// ФССП ИП 2',
          created_at: '2026-11-20T10:02:00Z',
          from_wallet_id: BANK_ID,
          to_wallet_id: null,
          category: null,
          counterparty: null,
          related_user: null,
        },
      ],
      trip_orders: [],
      cash_collections: [],
      categories: [],
    };

    const items = buildDailyExpenses({
      data,
      calendarItems: [],
      activeWallet: 'all',
      period: 'day',
      selectedDate: '2026-11-20',
    });
    expect(items).toHaveLength(1);
    expect(items[0]?.amount).toBe(3000);
    expect(items[0]?.subItems).toHaveLength(2);
  });

  it('counts Cube & TK top-ups once in company cash view while excluding driver pool write-offs and internal transfers', () => {
    const data: DailyBalanceData = {
      date: '2026-11-21',
      is_today: false,
      wallets: {
        bank: {
          id: BANK_ID,
          name: 'Банк',
          account_number: '40802',
          api_synced: false,
          morning: 0,
          inflow: 0,
          outflow: 0,
          evening: 0,
        },
        cash: { id: CASH_ID, name: 'Сейф', morning: 0, inflow: 0, outflow: 0, evening: 0 },
        fuel_card: {
          id: FUEL_CARD_ID,
          name: 'Топливо',
          morning: 0,
          inflow: 0,
          outflow: 0,
          evening: 0,
        },
        fuel_cube: {
          id: FUEL_CUBE_ID,
          name: 'Кубик ДТ',
          morning: 0,
          inflow: 60000,
          outflow: 7200,
          evening: 52800,
          liters: 880,
          price_per_liter: 60,
        },
      },
      audit: null,
      transactions: [
        {
          id: 'cube-buy',
          amount: '60000',
          direction: 'expense',
          description: 'Закупка ДТ в кубик 1000 л',
          created_at: '2026-11-21T08:00:00Z',
          from_wallet_id: BANK_ID,
          to_wallet_id: FUEL_CUBE_ID,
          category: { id: 'cat-fuel', name: 'ГСМ / Топливо', code: 'FUEL' },
          counterparty: null,
          related_user: null,
        },
        {
          id: 'cube-driver',
          amount: '7200',
          direction: 'expense',
          description: '[Рейс №101] ДТ из кубика 120 л',
          created_at: '2026-11-21T12:00:00Z',
          from_wallet_id: FUEL_CUBE_ID,
          to_wallet_id: null,
          category: { id: 'cat-fuel', name: 'ГСМ / Топливо', code: 'FUEL' },
          counterparty: null,
          related_user: { id: 'u1', name: 'Иванов' },
        },
        {
          id: 'tk-driver',
          amount: '9500',
          direction: 'expense',
          description: '[Рейс №102] АЗС Газпромнефть по ТК',
          created_at: '2026-11-21T13:00:00Z',
          from_wallet_id: FUEL_CARD_ID,
          to_wallet_id: null,
          category: { id: 'cat-fuel', name: 'ГСМ / Топливо', code: 'FUEL' },
          counterparty: null,
          related_user: { id: 'u2', name: 'Петров' },
        },
        {
          id: 'bank-to-safe',
          amount: '20000',
          direction: 'transfer',
          description: 'Снятие наличных в сейф',
          created_at: '2026-11-21T14:00:00Z',
          from_wallet_id: BANK_ID,
          to_wallet_id: CASH_ID,
          category: null,
          counterparty: null,
          related_user: null,
        },
        {
          id: 'cash-fuel',
          amount: '1800',
          direction: 'expense',
          description: '[Рейс №103] Долив ДТ за наличные',
          created_at: '2026-11-21T15:00:00Z',
          from_wallet_id: CASH_ID,
          to_wallet_id: null,
          category: { id: 'cat-fuel', name: 'ГСМ / Топливо', code: 'FUEL' },
          counterparty: null,
          related_user: { id: 'u3', name: 'Сидоров' },
        },
      ],
      trip_orders: [],
      cash_collections: [],
      categories: [],
    };

    const allExpenses = buildDailyExpenses({
      data,
      calendarItems: [],
      activeWallet: 'all',
      period: 'day',
      selectedDate: '2026-11-21',
    });

    const allSubIds = allExpenses
      .flatMap((e) => (e.subItems ? e.subItems.map((s) => s.id) : [e.id]))
      .sort();
    expect(allSubIds).toEqual(['cash-fuel', 'cube-buy']);
    expect(allExpenses.reduce((sum, e) => sum + e.amount, 0)).toBe(61800);

    const cubeIncomes = buildDailyIncomes({
      data,
      activeWallet: 'fuel_cube',
      period: 'day',
      selectedDate: '2026-11-21',
    });
    expect(cubeIncomes.map((i) => i.id)).toEqual(['cube-buy']);
    expect(cubeIncomes[0]?.amount).toBe(60000);

    const cubeExpenses = buildDailyExpenses({
      data,
      calendarItems: [],
      activeWallet: 'fuel_cube',
      period: 'day',
      selectedDate: '2026-11-21',
    });
    const cubeOutIds = cubeExpenses.flatMap((e) =>
      e.subItems ? e.subItems.map((s) => s.id) : [e.id],
    );
    expect(cubeOutIds).toEqual(['cube-driver']);
    expect(cubeExpenses.reduce((sum, e) => sum + e.amount, 0)).toBe(7200);
  });
});
