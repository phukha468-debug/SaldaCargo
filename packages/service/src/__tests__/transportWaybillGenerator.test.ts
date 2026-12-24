import { describe, expect, it } from 'vitest';
import {
  TN_REQUIRED_FIELDS,
  generateTransportWaybillHtml,
  getMissingRequiredWaybillFields,
  isWaybillFieldFilled,
  type TransportWaybillData,
} from '../orders/transportWaybillGenerator';

const sampleData: TransportWaybillData = {
  orderNumber: '101',
  orderDate: '2026-12-24',
  shipper: {
    name: 'ООО «Грузоотправитель»',
    inn: '6600000001',
    address: 'г. Екатеринбург, ул. Ленина, 1',
  },
  client: {
    name: 'ООО «Заказчик»',
    inn: '6600000002',
    address: 'г. Верхняя Салда, ул. Парковая, 1',
  },
  consignee: {
    name: 'ООО «Грузополучатель»',
    inn: '6600000003',
    address: 'г. Верхняя Салда, ул. Парковая, 1',
    deliveryAddress: 'г. Верхняя Салда, ул. Парковая, 1, склад 1',
  },
  cargo: {
    name: 'Металлопрокат',
    placesCount: 3,
    packagingType: 'паллеты',
    weightGrossKg: 500,
  },
  carrier: {
    name: 'ИП Перевозчик',
    inn: '6600000004',
    address: 'г. Верхняя Салда',
    phone: '+79000000000',
  },
  driver: {
    fio: 'Иванов И.И.',
  },
  vehicle: {
    regNumber: 'А123ВС196',
    brandName: 'Валдай',
    bodyType: 'Грузовой автомобиль',
    payloadTons: 3.1,
    capacityM3: 40,
  },
  loading: {
    orgName: 'ООО «Склад»',
    address: 'г. Екатеринбург, ул. Шефская, 3',
  },
  unloading: {
    address: 'г. Верхняя Салда, ул. Парковая, 1',
  },
  finance: {
    priceWithoutVat: 18000,
  },
};

describe('transportWaybillGenerator required fields', () => {
  it('defines the exact 13 required fields including only priceNoVat in section 12', () => {
    const fieldNames = TN_REQUIRED_FIELDS.map((item) => item.field);
    expect(fieldNames).toEqual([
      'shipperName',
      'clientName',
      'consigneeName',
      'cargoName',
      'cargoPlaces',
      'driverFio',
      'vehicleModel',
      'vehicleRegNumber',
      'loadingAddress',
      'driverSignFio',
      'unloadingAddress',
      'driverUnloadSign',
      'priceNoVat',
    ]);
    expect(fieldNames).not.toContain('priceTotal');
    expect(fieldNames).not.toContain('vatRate');
    expect(fieldNames).not.toContain('vatAmount');
  });

  it('treats empty strings, whitespace, &nbsp;, and NBSP as unfilled', () => {
    expect(isWaybillFieldFilled('')).toBe(false);
    expect(isWaybillFieldFilled('   \n\t  ')).toBe(false);
    expect(isWaybillFieldFilled('&nbsp;')).toBe(false);
    expect(isWaybillFieldFilled('\u00A0\u200B')).toBe(false);
    expect(isWaybillFieldFilled('18000')).toBe(true);
    expect(isWaybillFieldFilled('  Иванов И.И.  ')).toBe(true);
  });

  it('returns only missing required fields', () => {
    const complete: Record<string, string> = {};
    for (const item of TN_REQUIRED_FIELDS) {
      complete[item.field] = 'заполнено';
    }
    expect(getMissingRequiredWaybillFields(complete)).toEqual([]);

    const partial = { ...complete, cargoPlaces: '&nbsp;', priceNoVat: '  ' };
    expect(getMissingRequiredWaybillFields(partial).map((item) => item.field)).toEqual([
      'cargoPlaces',
      'priceNoVat',
    ]);
  });

  it('marks all 13 required fields in generated HTML and blocks printing until filled', () => {
    const html = generateTransportWaybillHtml(sampleData, { isEmpty: true });

    for (const item of TN_REQUIRED_FIELDS) {
      expect(html).toContain(`data-field="${item.field}" data-required="true"`);
    }

    // Optional fields must not be marked as required
    expect(html).not.toContain('data-field="priceTotal" data-required="true"');
    expect(html).not.toContain('data-field="vatRate" data-required="true"');
    expect(html).not.toContain('data-field="specialRoute" data-required="true"');

    // Screen highlight styles and print-blocking logic are present
    expect(html).toContain('.editable-field:not([data-required="true"]):hover');
    expect(html).toContain('.editable-field[data-required="true"].tn-required-empty');
    expect(html).toContain('body.tn-print-blocked .tn-page');
    expect(html).toContain('handlePrintClick()');
    expect(html).toContain("window.addEventListener('beforeprint'");
    expect(html).toContain('id="requiredStatusBtn"');
  });

  it('generates syntactically valid inline JavaScript', () => {
    const html = generateTransportWaybillHtml(sampleData);
    const match = html.match(/<script>([\s\S]*?)<\/script>/);
    const scriptBody = match?.[1] ?? '';
    expect(scriptBody.length).toBeGreaterThan(0);
    expect(() => new Function(scriptBody)).not.toThrow();
  });
});
