import { describe, expect, it } from 'vitest';
import { parseOrganizationSettings } from '@saldacargo/shared';
import {
  classifyBusinessExpenseGroup,
  isCompanyCashExpense,
  isDateInLockedPeriod,
  isPassThroughTransaction,
} from '../finance/poolClassification';

describe('poolClassification — commercial advances vs staff payroll', () => {
  it('classifies fuel advance payments as fuel, never payroll', () => {
    const group = classifyBusinessExpenseGroup({
      amount: '1183.63',
      direction: 'expense',
      description: 'Оплата аванса за топливо, в т.ч. НДС 22%',
      category: { code: 'FUEL', name: 'ГСМ' },
      related_user_id: null,
    });
    expect(group).toBe('fuel');
  });

  it('classifies commercial supplier advance without employee as other, not payroll', () => {
    const group = classifyBusinessExpenseGroup({
      amount: '4000.00',
      direction: 'expense',
      description: 'Аванс за Щебёнку на Иве',
      category: { code: 'OTHER', name: 'Прочие расходы' },
      related_user_id: null,
    });
    expect(group).toBe('other');
  });

  it('classifies employee advance with ADVANCE_PAYMENT category or related_user_id as payroll', () => {
    const byCategory = classifyBusinessExpenseGroup({
      amount: '1000.00',
      direction: 'expense',
      description: 'Долг / Аванс: Шайдулин Вова',
      category: { code: 'ADVANCE_PAYMENT', name: 'Аванс сотруднику' },
      related_user_id: 'user-1',
    });
    expect(byCategory).toBe('payroll_linear');

    const byUser = classifyBusinessExpenseGroup({
      amount: '5000.00',
      direction: 'expense',
      description: 'Аванс водителю',
      category: { code: 'OTHER', name: 'Прочие расходы' },
      related_user_id: 'user-2',
    });
    expect(byUser).toBe('payroll_linear');
  });

  it('classifies truck parking as other, not rent_office', () => {
    const group = classifyBusinessExpenseGroup({
      amount: '10000.00',
      direction: 'expense',
      description: 'Стоянка Фусо',
      category: { code: 'OTHER_EXPENSE', name: 'Прочий расход' },
      related_user_id: null,
    });
    expect(group).toBe('other');
  });
});

describe('poolClassification — org-specific expense_keyword_rules', () => {
  it('does not match tenant-1 supplier names without orgSettings rules', () => {
    expect(
      classifyBusinessExpenseGroup({
        amount: '5000.00',
        direction: 'expense',
        description: 'Оплата ИП Дерябин',
        category: { code: 'OTHER_EXPENSE', name: 'Прочий расход' },
      }),
    ).toBe('other');

    expect(
      classifyBusinessExpenseGroup({
        amount: '3000.00',
        direction: 'expense',
        description: 'Счёт от Ромашин',
        category: { code: 'OTHER_EXPENSE', name: 'Прочий расход' },
      }),
    ).toBe('other');

    expect(
      classifyBusinessExpenseGroup({
        amount: '2500.00',
        direction: 'expense',
        description: 'Покупка у Новиков',
        category: { code: 'OTHER_EXPENSE', name: 'Прочий расход' },
      }),
    ).toBe('other');
  });

  it('matches supplier keywords from organization settings in DB', () => {
    const orgSettings = parseOrganizationSettings({
      finance: {
        expense_keyword_rules: {
          fuel: ['дерябин'],
          parts_repair: ['ромашин', 'новиков'],
        },
      },
    });

    expect(
      classifyBusinessExpenseGroup(
        {
          amount: '5000.00',
          direction: 'expense',
          description: 'Оплата ИП Дерябин',
          category: { code: 'OTHER_EXPENSE', name: 'Прочий расход' },
        },
        orgSettings,
      ),
    ).toBe('fuel');

    expect(
      classifyBusinessExpenseGroup(
        {
          amount: '3000.00',
          direction: 'expense',
          description: 'Счёт от Ромашин',
          category: { code: 'OTHER_EXPENSE', name: 'Прочий расход' },
        },
        orgSettings,
      ),
    ).toBe('parts_repair');

    expect(
      classifyBusinessExpenseGroup(
        {
          amount: '2500.00',
          direction: 'expense',
          description: 'Покупка у Новиков',
          category: { code: 'OTHER_EXPENSE', name: 'Прочий расход' },
        },
        orgSettings,
      ),
    ).toBe('parts_repair');
  });
});

describe('poolClassification — pass-through & period lock', () => {
  it('excludes PASS_THROUGH/TRANSIT or [транзит] operations from company cash expenses', () => {
    const byCode = {
      amount: '15000.00',
      direction: 'expense',
      description: 'Выплата за перевозку людей',
      category: { code: 'PASS_THROUGH', name: 'Транзит' },
      from_wallet_id: '10000000-0000-0000-0000-000000000001',
      lifecycle_status: 'approved',
      settlement_status: 'completed',
    };
    const byTag = {
      amount: '15000.00',
      direction: 'expense',
      description: 'Перевозка людей [транзит]',
      category: { code: 'OTHER_EXPENSE', name: 'Прочий расход' },
      from_wallet_id: '10000000-0000-0000-0000-000000000001',
      lifecycle_status: 'approved',
      settlement_status: 'completed',
    };

    expect(isPassThroughTransaction(byCode)).toBe(true);
    expect(isPassThroughTransaction(byTag)).toBe(true);
    expect(
      isCompanyCashExpense(byCode, {
        bankId: '10000000-0000-0000-0000-000000000001',
        cashId: '10000000-0000-0000-0000-000000000002',
        fuelCardId: '10000000-0000-0000-0000-000000000004',
        fuelCubeId: '10000000-0000-0000-0000-000000000006',
        garageId: '10000000-0000-0000-0000-000000000005',
        tripRevenueCat: '',
        payrollDriverCat: '',
        payrollLoaderCat: '',
        fuelCat: '',
        otherCat: '',
        cashCollectCat: '',
      }),
    ).toBe(false);
  });

  it('detects dates inside locked accounting period', () => {
    const orgSettings = parseOrganizationSettings({
      finance: { closed_through_date: '2026-11-30' },
    });

    expect(isDateInLockedPeriod('2026-11-30T10:00:00.000Z', orgSettings)).toBe(true);
    expect(isDateInLockedPeriod('2026-11-15', orgSettings)).toBe(true);
    expect(isDateInLockedPeriod('2026-12-01', orgSettings)).toBe(false);
    expect(isDateInLockedPeriod('2026-11-15', undefined)).toBe(false);
  });
});
