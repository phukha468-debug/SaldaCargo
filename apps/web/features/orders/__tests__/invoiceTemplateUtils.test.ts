import { describe, expect, it } from 'vitest';
import {
  computeNextSequentialNumber,
  extractMaxNumericPart,
  formatCityWithPrefix,
  formatInvoiceDescriptionFromParts,
  parseInvoiceDescriptionToParts,
  splitRouteEndpoints,
  stripLeadingCityPrefix,
} from '../invoiceTemplateUtils';

describe('invoiceTemplateUtils', () => {
  describe('formatCityWithPrefix', () => {
    it('adds "г. " before plain city names', () => {
      expect(formatCityWithPrefix('В.Салда')).toBe('г. В.Салда');
      expect(formatCityWithPrefix('Екатеринбург')).toBe('г. Екатеринбург');
      expect(formatCityWithPrefix('  Тюмень  ')).toBe('г. Тюмень');
    });

    it('does not duplicate existing prefixes', () => {
      expect(formatCityWithPrefix('г. В.Салда')).toBe('г. В.Салда');
      expect(formatCityWithPrefix('г.В.Салда')).toBe('г. В.Салда');
      expect(formatCityWithPrefix('г Тюмень')).toBe('г. Тюмень');
      expect(formatCityWithPrefix('пос. Сугат')).toBe('пос. Сугат');
      expect(formatCityWithPrefix('с. Никольское')).toBe('с. Никольское');
    });

    it('formats multi-stop arrow routes', () => {
      expect(formatCityWithPrefix('Тюмень ➔ Сугат ➔ Верхняя Пышма')).toBe(
        'г. Тюмень ➔ г. Сугат ➔ г. Верхняя Пышма',
      );
    });

    it('returns empty string for blank input', () => {
      expect(formatCityWithPrefix('   ')).toBe('');
    });
  });

  describe('stripLeadingCityPrefix', () => {
    it('strips leading "г." while preserving other settlement prefixes', () => {
      expect(stripLeadingCityPrefix('г. В.Салда')).toBe('В.Салда');
      expect(stripLeadingCityPrefix('г.Екатеринбург')).toBe('Екатеринбург');
      expect(stripLeadingCityPrefix('пос. Сугат')).toBe('пос. Сугат');
    });
  });

  describe('parseInvoiceDescriptionToParts', () => {
    const fallback = {
      routeFrom: '',
      routeTo: '',
      tn: '',
      vehicle: '',
      driver: '',
      contract: '10676',
    };

    it('does NOT match "тн" inside "Транспортные" (regression test)', () => {
      const desc =
        'Транспортные услуги по маршруту Тюмень ➔ Сугат ➔ Верхняя Пышма-Верхняя Салда. ТН №330, а/м Валдай №О188ТА196, вод. Насртдинов.';
      const parsed = parseInvoiceDescriptionToParts(desc, fallback);
      expect(parsed.tn).toBe('330');
      expect(parsed.vehicle).toBe('Валдай №О188ТА196');
      expect(parsed.driver).toBe('Насртдинов');
      expect(parsed.contract).toBe('10676');
    });

    it('parses formatted description with "г." prefix without duplicating it on round-trip', () => {
      const formatted = formatInvoiceDescriptionFromParts({
        routeFrom: 'В.Салда',
        routeTo: 'Екатеринбург',
        tn: '272, 273',
        vehicle: 'Валдай №О188ТА196',
        driver: 'Насртдинов',
        contract: '10676',
      });

      expect(formatted).toBe(
        'Транспортные услуги по маршруту г. В.Салда - г. Екатеринбург. ТН №272, 273, а/м Валдай №О188ТА196, вод. Насртдинов. Договор №10676',
      );

      const parsed = parseInvoiceDescriptionToParts(formatted, fallback);
      expect(parsed).toEqual({
        routeFrom: 'В.Салда',
        routeTo: 'Екатеринбург',
        tn: '272, 273',
        vehicle: 'Валдай №О188ТА196',
        driver: 'Насртдинов',
        contract: '10676',
      });
    });

    it('handles hyphenated city names like Каменск-Уральский', () => {
      expect(splitRouteEndpoints('г. Каменск-Уральский - г. Екатеринбург')).toEqual({
        from: 'Каменск-Уральский',
        to: 'Екатеринбург',
      });
    });
  });

  describe('extractMaxNumericPart & computeNextSequentialNumber', () => {
    it('extracts max number from plain, multi-TN, prefixed, and year-suffixed strings', () => {
      expect(extractMaxNumericPart('181')).toBe(181);
      expect(extractMaxNumericPart('272, 273, 274')).toBe(274);
      expect(extractMaxNumericPart('ТрН-26/1664')).toBe(1664);
      expect(extractMaxNumericPart('123/2026')).toBe(123);
      expect(extractMaxNumericPart('___')).toBeNull();
    });

    it('computes next sequential number from existing values and stored last number', () => {
      expect(computeNextSequentialNumber(['179', '181', '180'], '180')).toBe('182');
      expect(computeNextSequentialNumber(['179', '180'], '185')).toBe('186');
      expect(computeNextSequentialNumber(['272, 273', '330'], null)).toBe('331');
      expect(computeNextSequentialNumber([], null)).toBe('1');
    });
  });
});
