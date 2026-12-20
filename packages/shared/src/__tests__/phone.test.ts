import { describe, it, expect } from 'vitest';
import { formatPhone, formatPhoneInput, normalizePhone, normalizePhoneOrNull } from '../phone';

describe('phone utilities', () => {
  describe('formatPhone', () => {
    it('formats E.164, 8-prefixed, and 10-digit Russian numbers into +7 (XXX) XXX-XX-XX', () => {
      expect(formatPhone('+79991234567')).toBe('+7 (999) 123-45-67');
      expect(formatPhone('89991234567')).toBe('+7 (999) 123-45-67');
      expect(formatPhone('79991234567')).toBe('+7 (999) 123-45-67');
      expect(formatPhone('9991234567')).toBe('+7 (999) 123-45-67');
      expect(formatPhone('+7 (999) 123-45-67')).toBe('+7 (999) 123-45-67');
    });

    it('preserves short landline numbers and handles empty values safely', () => {
      expect(formatPhone('6-44-26')).toBe('6-44-26');
      expect(formatPhone('')).toBe('');
      expect(formatPhone(null)).toBe('');
      expect(formatPhone(undefined)).toBe('');
    });
  });

  describe('formatPhoneInput', () => {
    it('applies progressive mask while typing Russian mobile numbers', () => {
      expect(formatPhoneInput('')).toBe('');
      expect(formatPhoneInput('8')).toBe('+7');
      expect(formatPhoneInput('7')).toBe('+7');
      expect(formatPhoneInput('9')).toBe('+7 (9');
      expect(formatPhoneInput('922')).toBe('+7 (922');
      expect(formatPhoneInput('9221')).toBe('+7 (922) 1');
      expect(formatPhoneInput('9221234')).toBe('+7 (922) 123-4');
      expect(formatPhoneInput('922123456')).toBe('+7 (922) 123-45-6');
      expect(formatPhoneInput('89221234567')).toBe('+7 (922) 123-45-67');
    });

    it('caps Russian mobile numbers at 11 digits on paste', () => {
      expect(formatPhoneInput('+7 (922) 123-45-67999')).toBe('+7 (922) 123-45-67');
    });

    it('preserves local landline and foreign numbers without corruption', () => {
      expect(formatPhoneInput('6-44-26')).toBe('6-44-26');
      expect(formatPhoneInput('+375291234567')).toBe('+375291234567');
    });
  });

  describe('normalizePhone & normalizePhoneOrNull', () => {
    it('normalizes masked or raw Russian phones to E.164 +7XXXXXXXXXX', () => {
      expect(normalizePhone('+7 (999) 123-45-67')).toBe('+79991234567');
      expect(normalizePhone('8 999 123 45 67')).toBe('+79991234567');
      expect(normalizePhone('9991234567')).toBe('+79991234567');
      expect(normalizePhone('6-44-26')).toBe('6-44-26');
    });

    it('returns null for empty/whitespace values in normalizePhoneOrNull', () => {
      expect(normalizePhoneOrNull('')).toBeNull();
      expect(normalizePhoneOrNull('   ')).toBeNull();
      expect(normalizePhoneOrNull(null)).toBeNull();
      expect(normalizePhoneOrNull('+7 (999) 123-45-67')).toBe('+79991234567');
    });
  });
});
