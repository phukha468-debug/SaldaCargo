import {
  CUBE_FUEL_PRICE_PER_LITER,
  matchesAnyOrgPattern,
  type OrganizationSettings,
} from '@saldacargo/shared';
import { resolveOrganizationFinanceIds, type OrganizationFinanceIds } from '../organization';

export type BusinessExpenseGroupCode =
  | 'fuel'
  | 'payroll_linear'
  | 'payroll_office'
  | 'parts_repair'
  | 'loans_leasing'
  | 'tax'
  | 'advertising'
  | 'rent_office'
  | 'bank_commission'
  | 'other';

export interface ClassifiableCategory {
  id?: string;
  code?: string | null;
  name?: string | null;
}

export interface ClassifiableRelatedUser {
  id?: string;
  name?: string | null;
  roles?: string[] | null;
}

export interface ClassifiableTransaction {
  id?: string;
  amount?: string | number | null;
  direction?: string | null;
  description?: string | null;
  category_id?: string | null;
  from_wallet_id?: string | null;
  to_wallet_id?: string | null;
  trip_id?: string | null;
  trip_order_id?: string | null;
  service_order_id?: string | null;
  related_user_id?: string | null;
  lifecycle_status?: string | null;
  settlement_status?: string | null;
  fuel_liters?: string | number | null;
  category?: ClassifiableCategory | ClassifiableCategory[] | null;
  related_user?: ClassifiableRelatedUser | ClassifiableRelatedUser[] | null;
}

export function unwrapJoined<T>(val: T | T[] | null | undefined): T | null {
  if (!val) return null;
  return Array.isArray(val) ? (val[0] ?? null) : val;
}

const LINEAR_STAFF_ROLES = new Set([
  'driver',
  'loader',
  'mechanic',
  'mechanic_lead',
  'welder',
  'painter',
  'electrician',
]);

const OFFICE_ROLE_KEYWORDS =
  /директор|диспетчер|администратор|админ\b|бухгалтер|логист|управляющ|руководител|офис-менеджер|оклад\s+офис/i;

const BALANCE_ADJUSTMENT_RE = /корректировка остатка|корректировка баланса/i;

/**
 * Транзитная (агентская / pass-through) операция — например, когда деньги прошли
 * через расчётный счёт компании и полностью выплачены исполнителю без прибыли компании.
 * Участвует в сверке реального остатка счёта, но НЕ искажает доходы и расходы компании.
 */
export function isPassThroughTransaction(
  tx: Pick<ClassifiableTransaction, 'category' | 'description'>,
): boolean {
  const cat = unwrapJoined(tx.category);
  const code = (cat?.code ?? '').toUpperCase();
  if (code === 'PASS_THROUGH' || code === 'TRANSIT') return true;
  return /\[транзит\]|\[pass_through\]/i.test(tx.description ?? '');
}

/**
 * Проверяет, попадает ли дата операции (ISO или YYYY-MM-DD) в закрытый бухгалтерский период.
 */
export function isDateInLockedPeriod(
  txDateIso: string | null | undefined,
  orgSettings?: OrganizationSettings,
): boolean {
  const closedThrough = orgSettings?.finance?.closed_through_date;
  if (!closedThrough || !txDateIso) return false;
  const txYmd = txDateIso.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(txYmd)) return false;
  return txYmd <= closedThrough;
}

/**
 * Является ли кошелёк предоплаченным топливным пулом (Кубик ДТ или Топливная карта ТК).
 * Списания водителей ИЗ этих пулов уменьшают только натуральный/лимитный остаток пула,
 * но НЕ являются повторным кассовым расходом компании.
 */
export function isFuelPoolWallet(
  walletId: string | null | undefined,
  ids: OrganizationFinanceIds,
): boolean {
  if (!walletId) return false;
  return walletId === ids.fuelCardId || walletId === ids.fuelCubeId;
}

/**
 * Является ли кошелёк реальным денежным счётом компании (Р/С Банк, Сейф, Касса Гаража).
 */
export function isRealMoneyWallet(
  walletId: string | null | undefined,
  ids: OrganizationFinanceIds,
): boolean {
  if (!walletId) return false;
  return walletId === ids.bankId || walletId === ids.cashId || walletId === ids.garageId;
}

export function isBalanceAdjustmentTx(description: string | null | undefined): boolean {
  return BALANCE_ADJUSTMENT_RE.test(description ?? '');
}

/**
 * Пополнение топливного пула (покупка Кубика за 60 000 ₽ или вывод средств Директором на ТК)
 * с реального денежного счёта компании.
 * Отражается в финансовых отчётах компании РОВНО 1 РАЗ в момент ухода денег с Р/С или Сейфа.
 */
export function isPoolTopUpTransaction(
  tx: Pick<ClassifiableTransaction, 'direction' | 'from_wallet_id' | 'to_wallet_id'>,
  ids: OrganizationFinanceIds,
): boolean {
  if (tx.direction !== 'expense' && tx.direction !== 'transfer') return false;
  return isRealMoneyWallet(tx.from_wallet_id, ids) && isFuelPoolWallet(tx.to_wallet_id, ids);
}

/**
 * Внутреннее списание водителем топлива из уже оплаченного Кубика или ТК.
 * Учитывается в расходах конкретного АВТОМОБИЛЯ (через trip_expenses),
 * но исключается из финансовых отчётов и кассы компании (0 ₽ дублей).
 */
export function isPoolInternalWriteoff(
  tx: Pick<ClassifiableTransaction, 'from_wallet_id'>,
  ids: OrganizationFinanceIds,
): boolean {
  return isFuelPoolWallet(tx.from_wallet_id, ids);
}

/**
 * Перемещение собственных денег между реальными кошельками (Р/С ↔ Сейф, Инкассация).
 * Не является ни доходом, ни расходом компании.
 */
export function isInternalMoneyTransfer(
  tx: Pick<
    ClassifiableTransaction,
    'direction' | 'from_wallet_id' | 'to_wallet_id' | 'category_id'
  >,
  ids: OrganizationFinanceIds,
): boolean {
  if (tx.category_id === ids.cashCollectCat) return true;
  if (tx.direction !== 'transfer') return false;
  return !isPoolTopUpTransaction(tx, ids);
}

function isPayrollAccrualWithoutWallet(
  tx: Pick<ClassifiableTransaction, 'category_id' | 'from_wallet_id' | 'category' | 'description'>,
  ids: OrganizationFinanceIds,
): boolean {
  if (tx.from_wallet_id) return false;
  if (tx.category_id === ids.payrollDriverCat || tx.category_id === ids.payrollLoaderCat) {
    return true;
  }
  const cat = unwrapJoined(tx.category);
  const code = (cat?.code ?? '').toUpperCase();
  if (code.startsWith('PAYROLL_')) return true;
  const text = `${cat?.name ?? ''} ${tx.description ?? ''}`.toLowerCase();
  return /зп:|зарплат|начислен/i.test(text);
}

/**
 * Единый предикат реального финансового расхода компании (для P&L, ДДС, Суточного контроля и MiniApp):
 * - Утверждено и оплачено (approved + completed)
 * - НЕ корректировка остатка
 * - НЕ списание водителем из Кубика или ТК (`from_wallet_id ∈ {fuelCube, fuelCard}`)
 * - НЕ внутренний перевод между денежными счетами (`Bank ↔ Safe`, инкассация)
 * - НЕ безкошельковое начисление ЗП (считаются фактические выплаты/авансы с реальных кошельков)
 * - ВКЛЮЧАЕТ покупку Кубика и вывод на ТК с Р/С или Сейфа (в т.ч. исторические `transfer` Банк → ТК)
 * - ВКЛЮЧАЕТ наличные путевые расходы водителей (в т.ч. из подотчётной выручки рейса)
 */
export function isCompanyCashExpense(
  tx: ClassifiableTransaction,
  ids: OrganizationFinanceIds,
): boolean {
  if (tx.lifecycle_status && tx.lifecycle_status !== 'approved') return false;
  if (tx.settlement_status && tx.settlement_status !== 'completed') return false;
  if (isBalanceAdjustmentTx(tx.description)) return false;
  if (isPassThroughTransaction(tx)) return false;
  if (isPoolInternalWriteoff(tx, ids)) return false;
  if (isInternalMoneyTransfer(tx, ids)) return false;

  if (isPoolTopUpTransaction(tx, ids)) {
    return true;
  }

  if (tx.direction !== 'expense') return false;
  if (isPayrollAccrualWithoutWallet(tx, ids)) return false;

  if (tx.from_wallet_id) return true;

  // Наличный расход водителя из несданной выручки рейса (trip_id заполнен, не ЗП)
  return Boolean(tx.trip_id);
}

/**
 * Извлекает литраж топлива из поля `fuel_liters`, текста описания («140 л»)
 * либо вычисляет по расчётной цене (для Кубика — 60 ₽/л по умолчанию).
 */
export function extractFuelLiters(
  item: {
    fuel_liters?: string | number | null;
    description?: string | null;
    amount?: string | number | null;
  },
  fallbackPricePerLiter?: number,
): number {
  if (item.fuel_liters !== null && item.fuel_liters !== undefined && item.fuel_liters !== '') {
    const direct = Number(item.fuel_liters);
    if (Number.isFinite(direct) && direct > 0) {
      return Math.round(direct * 10) / 10;
    }
  }
  const desc = item.description ?? '';
  const match = desc.match(/(\d+(?:[.,]\d+)?)\s*(?:л\b|литр)/i);
  if (match?.[1]) {
    const parsed = parseFloat(match[1].replace(',', '.'));
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.round(parsed * 10) / 10;
    }
  }
  if (fallbackPricePerLiter && fallbackPricePerLiter > 0) {
    const amt = parseFloat(String(item.amount ?? '0')) || 0;
    if (amt > 0) {
      return Math.round((amt / fallbackPricePerLiter) * 10) / 10;
    }
  }
  return 0;
}

/**
 * Классифицирует реальный кассовый расход компании по управленческим статьям без пересечений.
 * Отделяет линейный ФОТ (водители/грузчики/механики) от ФОТ офиса (директор/диспетчер/админ/логист).
 */
export function classifyBusinessExpenseGroup(
  tx: ClassifiableTransaction,
  orgSettings?: OrganizationSettings,
): BusinessExpenseGroupCode {
  const ids = resolveOrganizationFinanceIds(orgSettings);
  const kwRules = orgSettings?.finance?.expense_keyword_rules;
  const cat = unwrapJoined(tx.category);
  const relUser = unwrapJoined(tx.related_user);
  const catCode = (cat?.code ?? '').toUpperCase();
  const catName = (cat?.name ?? '').toLowerCase();
  const desc = (tx.description ?? '').toLowerCase();
  const combined = `${catName} ${desc}`;

  if (
    isPoolTopUpTransaction(tx, ids) ||
    tx.category_id === ids.fuelCat ||
    catCode.startsWith('FUEL') ||
    /гсм|топлив|дизел|бензин|азс|кубик|опти-?24|лукойл|газпромнефт|татнефт/i.test(combined) ||
    matchesAnyOrgPattern(combined, kwRules?.fuel ?? [])
  ) {
    return 'fuel';
  }

  if (
    catCode === 'COMMISSION' ||
    /комисси|плата за обслуживание|плата за пополнение|пополнение по операции сбп|плата за перевод|за входящий перевод|тариф банк|обслуживан.*счет|оповещени.*операц|смс-информирован|эквайринг/i.test(
      combined,
    ) ||
    matchesAnyOrgPattern(combined, kwRules?.bank_commission ?? [])
  ) {
    return 'bank_commission';
  }

  if (
    catCode === 'LOAN_REPAYMENT' ||
    /кредит|лизинг|займ|заём/i.test(combined) ||
    matchesAnyOrgPattern(combined, kwRules?.loans_leasing ?? [])
  ) {
    return 'loans_leasing';
  }

  if (
    catCode === 'ADVERTISING' ||
    /реклам|маркетинг|авито|яндекс\.?директ|продвижен|таргет|сайт|подписк.*ати\b/i.test(combined) ||
    matchesAnyOrgPattern(combined, kwRules?.advertising ?? [])
  ) {
    return 'advertising';
  }

  if (
    catCode === 'TAX' ||
    catCode === 'INSURANCE' ||
    /налог|енс\b|усн\b|патент|взнос|фнс|фссп|пристав|исполнит|взп\b|осаго|каско|страхов/i.test(
      combined,
    ) ||
    matchesAnyOrgPattern(combined, kwRules?.tax ?? [])
  ) {
    return 'tax';
  }

  // Проверка ФОТ идёт ДО аренды офиса, чтобы «ЗП офиса и управления» не попадала в «Аренда офиса».
  // Коммерческие авансы поставщикам («Аванс за щебёнку», «Оплата аванса за ...») без сотрудника НЕ считаются ФОТ.
  const isStaffAdvanceByText =
    /аванс\s+(сотрудник|водител|механик|грузчик|в\s+сч[её]т\s+зп)|выдача\s+аванса|долг\s*\/\s*аванс|зач[её]т\s+аванса/i.test(
      combined,
    ) ||
    (Boolean(tx.related_user_id) && /аванс/i.test(combined));

  const isOfficePayrollByRule = matchesAnyOrgPattern(combined, kwRules?.payroll_office ?? []);
  const isLinearPayrollByRule = matchesAnyOrgPattern(combined, kwRules?.payroll_linear ?? []);

  const isAnyPayroll =
    catCode === 'PAYROLL_OFFICE' ||
    catCode.startsWith('PAYROLL_') ||
    catCode === 'ADVANCE_PAYMENT' ||
    tx.category_id === ids.payrollDriverCat ||
    tx.category_id === ids.payrollLoaderCat ||
    isStaffAdvanceByText ||
    isOfficePayrollByRule ||
    isLinearPayrollByRule ||
    /зарплат|фот\b|зп\b|оклад|выплата\s+сотрудник|преми/i.test(combined);

  if (isAnyPayroll) {
    if (
      catCode === 'PAYROLL_OFFICE' ||
      isOfficePayrollByRule ||
      OFFICE_ROLE_KEYWORDS.test(combined)
    ) {
      return 'payroll_office';
    }
    if (isLinearPayrollByRule) {
      return 'payroll_linear';
    }
    const roles = relUser?.roles ?? [];
    if (roles.length > 0) {
      const hasLinearRole = roles.some((r) => LINEAR_STAFF_ROLES.has(r));
      if (!hasLinearRole) {
        return 'payroll_office';
      }
    }
    return 'payroll_linear';
  }

  if (
    catCode === 'RENT' ||
    catCode === 'OFFICE_COMMS' ||
    /аренд|офис|база|связь|интернет|телефон|wialon|виалон|глонасс|1с\b|эдо|контур|сбис/i.test(
      combined,
    ) ||
    matchesAnyOrgPattern(combined, kwRules?.rent_office ?? [])
  ) {
    return 'rent_office';
  }

  if (
    catCode === 'REPAIR_PARTS' ||
    catCode === 'REPAIR_EXTERNAL' ||
    Boolean(tx.service_order_id) ||
    /запчаст|ремонт|шиномонтаж|автосервис|детал|фильтр|масл|кпп|двигател|колодк|резин|шин[ыа]/i.test(
      combined,
    ) ||
    matchesAnyOrgPattern(combined, kwRules?.parts_repair ?? [])
  ) {
    return 'parts_repair';
  }

  return 'other';
}

export function getCubePricePerLiter(orgSettings?: OrganizationSettings): number {
  return orgSettings?.finance?.cube_fuel_price_per_liter ?? CUBE_FUEL_PRICE_PER_LITER;
}
