import { describe, expect, it } from 'vitest';
import { classifyBusinessExpenseGroup } from '../finance/poolClassification';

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
