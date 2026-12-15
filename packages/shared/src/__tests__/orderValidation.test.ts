import { describe, expect, it } from 'vitest';
import { isPrivateClientCounterparty, validateTripOrderInput } from '../index';

describe('isPrivateClientCounterparty', () => {
  it('detects private client variants case-insensitively', () => {
    expect(isPrivateClientCounterparty('Частный клиент')).toBe(true);
    expect(isPrivateClientCounterparty('Частное лицо (разовый заказ)')).toBe(true);
    expect(isPrivateClientCounterparty({ name: 'частный заказчик' })).toBe(true);
    expect(isPrivateClientCounterparty('ООО Ромашка')).toBe(false);
    expect(isPrivateClientCounterparty('')).toBe(false);
    expect(isPrivateClientCounterparty(null)).toBe(false);
  });
});

describe('validateTripOrderInput', () => {
  it('fails when counterparty is missing', () => {
    const res = validateTripOrderInput({
      counterpartyId: '',
      counterpartyName: '',
      amount: '5000',
      description: 'Доставка',
    });
    expect(res.valid).toBe(false);
    expect(res.field).toBe('counterparty');
  });

  it('fails when amount is empty, zero, or negative for regular clients', () => {
    for (const amount of ['', '0', 0, -100, null, undefined]) {
      const res = validateTripOrderInput({
        counterpartyId: 'cp-1',
        counterpartyName: 'ООО Ромашка',
        amount,
      });
      expect(res.valid).toBe(false);
      expect(res.field).toBe('amount');
    }
  });

  it('allows zero amount for internal company counterparty', () => {
    const res = validateTripOrderInput({
      counterpartyId: 'cp-int',
      counterpartyName: 'Наша компания',
      amount: '0',
    });
    expect(res.valid).toBe(true);
  });

  it('fails when private client has empty or whitespace-only description', () => {
    const res = validateTripOrderInput({
      counterpartyId: 'cp-priv',
      counterpartyName: 'Частный клиент',
      amount: '3500',
      description: '   ',
    });
    expect(res.valid).toBe(false);
    expect(res.field).toBe('description');
  });

  it('passes when private client has description and positive amount', () => {
    const res = validateTripOrderInput({
      counterpartyId: 'cp-priv',
      counterpartyName: 'Частный клиент',
      amount: '3500',
      description: 'Перевозка холодильника, ул. Ленина 12',
    });
    expect(res.valid).toBe(true);
  });

  it('passes for regular counterparty without description when amount > 0', () => {
    const res = validateTripOrderInput({
      counterpartyId: 'cp-1',
      counterpartyName: 'ООО Ромашка',
      amount: 12000,
      description: '',
    });
    expect(res.valid).toBe(true);
  });
});
