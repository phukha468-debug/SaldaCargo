import { describe, expect, it } from 'vitest';
import {
  WAYBILL_4C_REQUIRED_FIELDS,
  generateWaybill4cHtml,
  getMissingRequiredWaybill4cFields,
  isWaybill4cFieldFilled,
  type WaybillData,
} from '../orders/waybillGenerator';

const sampleWaybillData: WaybillData = {
  series: '9937',
  number: '258623',
  date: '2026-12-21',
  organization: {
    name: 'Нигамедьянов Александр Сергеевич',
    okpo: '32166580',
    address: '624760, Свердловская область, г. Верхняя Салда, ул. 25 Октября, 11',
    phone: '+79221800911',
  },
  vehicle: {
    brand: 'ГАЗ 3010 FD (Валдай)',
    regNumber: 'А096МВ196',
    garageNumber: '096',
    fuelType: 'ДТ',
    fuelCode: '03',
  },
  driver: {
    fio: 'Нигамедьянов Евгений Зеферович',
    tabNumber: '096',
    licenseSeries: '99 45',
    licenseNumber: '273920',
    licenseClass: 'B, C, CE',
  },
  assignment: {
    clientName: 'ООО "Геостройиндустрия"',
    loadingAddress: 'Шайтанка',
    unloadingAddress: 'Маминское',
    cargoName: 'Металлопрокат',
    weightTons: 3.1,
    tripsCount: 1,
    distanceKm: 250,
    arrivalPlanned: '09:30',
  },
  execution: {
    phase: 'completed',
    plannedDeparture: '08:00',
    plannedArrival: '18:00',
    actualDeparture: '2026-12-21T08:05:00+05:00',
    actualArrival: '2026-12-21T17:40:00+05:00',
    odometerStart: 120500,
    odometerEnd: 120750,
    fuelStartLiters: 150,
    fuelGivenLiters: 150,
    fuelEndLiters: 65,
  },
  dispatchAndControl: {
    dispatcherFio: 'Шахмаев А.О.',
    mechanicFio: 'Нигомедьянов Р.Р.',
    medicName: 'Шахмаева О.В.',
  },
  specialNotes: 'Тестовая заметка',
};

describe('waybillGenerator (Form 4-C)', () => {
  it('defines the exact 22 required fields matching the screenshot', () => {
    expect(WAYBILL_4C_REQUIRED_FIELDS.map((i) => i.field)).toEqual([
      'docSeries',
      'docNumber',
      'docDay',
      'docMonth',
      'docYear',
      'orgAddressPhone',
      'vehBrand',
      'vehReg',
      'driverFio',
      'driverLic',
      't1_dep_day',
      't1_dep_month',
      't1_dep_h',
      't1_dep_m',
      't2_fuelBrand',
      't2_fuelGiven',
      't2_fuelStart',
      't3_client_1',
      't3_arr_time_1',
      't3_load_addr_1',
      't3_unload_addr_1',
      'fuelGivenDisp',
    ]);
  });

  it('prefills ONLY the 22 required fields from trip/order data and leaves optional fields empty', () => {
    const html = generateWaybill4cHtml(sampleWaybillData);
    const match = html.match(/const initialValues = (\{[\s\S]*?\});/);
    const jsonRaw = match?.[1] ?? '';
    expect(jsonRaw.length).toBeGreaterThan(0);

    const values = JSON.parse(jsonRaw) as Record<string, string>;
    const requiredSet = new Set(WAYBILL_4C_REQUIRED_FIELDS.map((i) => i.field));

    for (const [key, val] of Object.entries(values)) {
      if (requiredSet.has(key)) {
        expect(isWaybill4cFieldFilled(val), `Expected required field "${key}" to be filled`).toBe(
          true,
        );
      } else {
        expect(val, `Expected optional field "${key}" to stay empty`).toBe('');
      }
    }
    expect(getMissingRequiredWaybill4cFields(values)).toEqual([]);
  });

  it('marks required fields with data-required, enables full-cell 1-click editing, and blocks printing when incomplete', () => {
    const html = generateWaybill4cHtml(sampleWaybillData, { isEmpty: true });

    for (const item of WAYBILL_4C_REQUIRED_FIELDS) {
      expect(html).toContain(`data-field="${item.field}" data-required="true"`);
    }

    expect(html).not.toContain('data-field="okpo" data-required="true"');
    expect(html).not.toContain('data-field="t3_cargo_1" data-required="true"');
    expect(html).not.toContain('data-field="dispFio" data-required="true"');

    // 1-click full-cell edit fix
    expect(html).toContain('table.pl-table td > .editable-field');
    expect(html).toContain('display: block;');
    expect(html).toContain("document.addEventListener('click'");

    // Print block & hover styling
    expect(html).toContain('.editable-field:not([data-required="true"]):hover');
    expect(html).toContain('.editable-field[data-required="true"].pl-required-empty');
    expect(html).toContain('body.pl-print-blocked .pl-page');
    expect(html).toContain('handlePrintClick()');
    expect(html).toContain("window.addEventListener('beforeprint'");
    expect(html).toContain('id="requiredStatusBtn"');
  });

  it('treats empty, whitespace, and &nbsp; as unfilled', () => {
    expect(isWaybill4cFieldFilled('')).toBe(false);
    expect(isWaybill4cFieldFilled('   ')).toBe(false);
    expect(isWaybill4cFieldFilled('&nbsp;')).toBe(false);
    expect(isWaybill4cFieldFilled('\u00A0')).toBe(false);
    expect(isWaybill4cFieldFilled('150')).toBe(true);
  });

  it('generates syntactically valid inline JavaScript', () => {
    const html = generateWaybill4cHtml(sampleWaybillData);
    const match = html.match(/<script>([\s\S]*?)<\/script>/);
    const scriptBody = match?.[1] ?? '';
    expect(scriptBody.length).toBeGreaterThan(0);
    expect(() => new Function(scriptBody)).not.toThrow();
  });
});
