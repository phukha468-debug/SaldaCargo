'use client';

import React from 'react';
import type { ExpeditorLegalEntity, ExpeditorOrder } from '@/app/api/ati-expeditor/route';

interface ExpeditorPrintDocsProps {
  order: ExpeditorOrder;
  docType: 'order' | 'offer';
  legalEntity?: ExpeditorLegalEntity | null;
  onClose: () => void;
}

export const ExpeditorPrintDocs: React.FC<ExpeditorPrintDocsProps> = ({
  order,
  docType,
  legalEntity,
  onClose,
}) => {
  const expName = legalEntity?.name || 'Экспедитор (не выбрано юрлицо в настройках)';
  const expInn = legalEntity?.inn || '—';
  const expKpp = legalEntity?.kpp || '';
  const expOgrn = legalEntity?.ogrn || '—';
  const expAddress = legalEntity?.legal_address || '—';
  const expBank = legalEntity?.bank_name || '—';
  const expAccount = legalEntity?.bank_account || '—';
  const expCorr = legalEntity?.corr_account || '—';
  const expBik = legalEntity?.bik || '—';
  const expShortSign = legalEntity?.name || 'Экспедитор';
  const vatLabel =
    order.vat_rate && order.vat_rate !== 'none'
      ? `в т.ч. НДС ${order.vat_rate}% (${Number(order.vat_amount || 0).toLocaleString('ru-RU')} ₽)`
      : 'без НДС';

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/80 backdrop-blur-xs flex flex-col items-center justify-start overflow-y-auto p-4 sm:p-6 print:p-0 print:bg-white print:fixed print:inset-0">
      {/* Панель управления (не печатается) */}
      <div className="w-full max-w-4xl bg-slate-900 text-white rounded-2xl p-3 mb-4 flex items-center justify-between shadow-xl print:hidden">
        <div className="flex items-center gap-2">
          <span className="text-xl">🖨️</span>
          <div>
            <h3 className="font-bold text-sm">
              {docType === 'order'
                ? `Договор-Заявка ${order.order_number}`
                : `Договор-Оферта на перевозку (ред. ${order.order_date})`}
            </h3>
            <p className="text-xs text-slate-400">
              Официальный юридический документ со штампами и реквизитами Сторон
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={handlePrint}
            className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-black rounded-xl cursor-pointer shadow flex items-center gap-1.5 transition active:scale-95"
          >
            <span>Печать / Сохранить в PDF</span>
          </button>
          <button
            onClick={onClose}
            className="px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold rounded-xl cursor-pointer transition"
          >
            ✕ Закрыть
          </button>
        </div>
      </div>

      {/* Лист А4 документа */}
      <div className="w-full max-w-4xl bg-white text-slate-950 p-8 sm:p-12 shadow-2xl rounded-2xl print:shadow-none print:rounded-none print:p-6 font-serif text-[12px] leading-relaxed border border-slate-200 print:border-none">
        {docType === 'order' ? (
          /* =========================================================================
             ДОКУМЕНТ 1: ДОГОВОР-ЗАЯВКА НА ПЕРЕВОЗКУ ГРУЗА
             ========================================================================= */
          <div className="space-y-4">
            <div className="flex justify-between items-start border-b-2 border-slate-900 pb-2">
              <div>
                <h1 className="text-base sm:text-lg font-black font-sans uppercase tracking-tight">
                  ДОГОВОР-ЗАЯВКА НА ПЕРЕВОЗКУ ГРУЗА {order.order_number}
                </h1>
                <p className="text-[10px] text-slate-600 italic">
                  Неотъемлемая часть Договора-оферты на организацию перевозки грузов
                </p>
              </div>
              <div className="text-right text-[11px] font-sans">
                <div>
                  <strong>Дата:</strong> {order.order_date} г.
                </div>
                <div>
                  <strong>Место:</strong> г. Верхняя Салда
                </div>
              </div>
            </div>

            {/* Таблица разделов заявки */}
            <table className="w-full border-collapse border border-slate-900 text-[11px]">
              <tbody>
                {/* 1. ЭКСПЕДИТОР */}
                <tr className="border-b border-slate-900">
                  <td className="w-1/4 p-2 font-bold bg-slate-100 border-r border-slate-900 align-top uppercase">
                    1. ЭКСПЕДИТОР
                  </td>
                  <td className="p-2 align-top">
                    <div className="font-bold">{expName}</div>
                    <div>
                      ОГРН/ОГРНИП: {expOgrn} | ИНН: {expInn}
                      {expKpp ? ` | КПП: ${expKpp}` : ''}
                    </div>
                    <div>Адрес: {expAddress}</div>
                    <div>
                      Банк: {expBank}, Р/с {expAccount}, Корр. счет {expCorr}, БИК {expBik}
                    </div>
                    {order.contract_number && (
                      <div className="mt-1">
                        <strong>Основание:</strong> Договор № {order.contract_number}
                        {order.contract_date ? ` от ${order.contract_date}` : ''}
                      </div>
                    )}
                    <div className="mt-0.5 text-[10.5px]">
                      <strong>Налоговый режим / НДС по заявке:</strong> {vatLabel}
                    </div>
                  </td>
                </tr>

                {/* 1.1. ЗАКАЗЧИК ПЕРЕВОЗКИ */}
                <tr className="border-b border-slate-900 bg-sky-50/40">
                  <td className="p-2 font-bold bg-slate-100 border-r border-slate-900 align-top uppercase">
                    1.1. ЗАКАЗЧИК
                  </td>
                  <td className="p-2 align-top">
                    <div className="font-bold text-slate-950 text-[11.5px]">
                      {order.client_name || '—'}
                    </div>
                    {order.client_type === 'individual' ? (
                      <div className="space-y-0.5 mt-0.5">
                        <div>
                          <strong>Паспортные данные:</strong>{' '}
                          {order.client_passport_series && order.client_passport_number ? (
                            <>
                              серия {order.client_passport_series} № {order.client_passport_number},
                              выдан {order.client_passport_issued_by}{' '}
                              {order.client_passport_issued_date}, код подразделения{' '}
                              {order.client_passport_code}
                            </>
                          ) : (
                            order.client_passport || '—'
                          )}
                        </div>
                        {order.client_reg_address && (
                          <div>
                            <strong>Адрес регистрации:</strong> {order.client_reg_address}
                          </div>
                        )}
                        <div>
                          <strong>Телефон (мессенджер «MAX»):</strong>{' '}
                          <span className="font-mono font-bold text-slate-900">
                            {order.client_phone || '—'}
                          </span>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-0.5 mt-0.5">
                        <div>
                          <strong>ИНН:</strong> {order.client_inn || '—'}
                          {order.client_kpp ? ` | КПП: ${order.client_kpp}` : ''}
                          {order.client_ogrn ? ` | ОГРН: ${order.client_ogrn}` : ''}
                        </div>
                        {order.client_legal_address && (
                          <div>
                            <strong>Юр. адрес:</strong> {order.client_legal_address}
                          </div>
                        )}
                        {order.client_contact && (
                          <div>
                            <strong>Контактное лицо:</strong> {order.client_contact}
                          </div>
                        )}
                        <div>
                          <strong>Телефон:</strong> {order.client_phone || '—'}
                          {order.client_email ? ` | E-mail: ${order.client_email}` : ''}
                        </div>
                      </div>
                    )}
                  </td>
                </tr>

                {/* 2. ПЕРЕВОЗЧИК */}
                <tr className="border-b border-slate-900">
                  <td className="p-2 font-bold bg-slate-100 border-r border-slate-900 align-top uppercase">
                    2. ПЕРЕВОЗЧИК
                  </td>
                  <td className="p-2 align-top">
                    <div className="font-bold">{order.carrier_name || '—'}</div>
                    <div>
                      ИНН: {order.carrier_inn || '—'}
                      {order.carrier_ogrnip ? ` | ОГРН/ОГРНИП: ${order.carrier_ogrnip}` : ''}
                    </div>
                    {order.carrier_passport && <div>Паспорт: {order.carrier_passport}</div>}
                    {order.carrier_reg_address && (
                      <div>Адрес регистрации: {order.carrier_reg_address}</div>
                    )}
                    {(order.carrier_bank || order.carrier_account) && (
                      <div>
                        Банк: {order.carrier_bank || '—'}
                        {order.carrier_account ? `, Р/с ${order.carrier_account}` : ''}
                        {order.carrier_corr_account
                          ? `, Корр. счет ${order.carrier_corr_account}`
                          : ''}
                        {order.carrier_bik ? `, БИК ${order.carrier_bik}` : ''}
                      </div>
                    )}
                    <div>
                      Телефон: {order.carrier_phone || '—'}
                      {order.carrier_email ? ` | E-mail: ${order.carrier_email}` : ''}
                    </div>
                  </td>
                </tr>

                {/* 3. ТРАНСПОРТ И ВОДИТЕЛЬ */}
                <tr className="border-b border-slate-900">
                  <td className="p-2 font-bold bg-slate-100 border-r border-slate-900 align-top uppercase">
                    3. ТРАНСПОРТ И ВОДИТЕЛЬ
                  </td>
                  <td className="p-2 align-top">
                    <div>
                      <strong>Автомобиль:</strong> {order.carrier_vehicle || '—'}
                      {order.carrier_reg_number ? (
                        <>
                          , Гос. номер: <strong>{order.carrier_reg_number}</strong>
                        </>
                      ) : null}
                      {order.carrier_vin ? ` | VIN: ${order.carrier_vin}` : ''}
                    </div>
                    <div>
                      <strong>Водитель:</strong> {order.carrier_driver_name || '—'}
                      {order.carrier_driver_license ? ` | ${order.carrier_driver_license}` : ''}
                      {(order.carrier_driver_phone || order.carrier_phone) &&
                        ` | Тел: ${order.carrier_driver_phone || order.carrier_phone}`}
                    </div>
                    {order.passenger_in_cabin && (
                      <div className="mt-1 font-bold text-slate-900 bg-amber-50 p-1.5 border border-amber-300 rounded">
                        Пассажирское место в кабине: В кабине автомобиля совместно с водителем на
                        протяжении всего маршрута следует Заказчик перевозки (пассажирское место
                        закреплено и входит в условия рейса).
                      </div>
                    )}
                  </td>
                </tr>

                {/* 4. МАРШРУТ И АДРЕСА */}
                <tr className="border-b border-slate-900">
                  <td className="p-2 font-bold bg-slate-100 border-r border-slate-900 align-top uppercase">
                    4. МАРШРУТ И АДРЕСА
                  </td>
                  <td className="p-2 align-top">
                    <div>
                      <strong>Маршрут следования:</strong>{' '}
                      {order.pickup_route_title || order.pickup_address || '—'} —{' '}
                      {order.delivery_route_title || order.delivery_address || '—'}
                    </div>
                    <div className="mt-1">
                      <strong>Погрузка:</strong> {order.pickup_address || '—'}
                    </div>
                    <div className="mt-1">
                      <strong>Разгрузка:</strong> {order.delivery_address || '—'}
                    </div>
                  </td>
                </tr>

                {/* 5. СРОКИ И ГРАФИК ПОДАЧИ */}
                <tr className="border-b border-slate-900">
                  <td className="p-2 font-bold bg-slate-100 border-r border-slate-900 align-top uppercase">
                    5. СРОКИ И ГРАФИК ПОДАЧИ
                  </td>
                  <td className="p-2 align-top">
                    <div>
                      <strong>Точное время подачи автомобиля под погрузку:</strong>{' '}
                      {order.pickup_date_time || 'По согласованию'}
                    </div>
                    <div>
                      Планируемый срок прибытия на разгрузку:{' '}
                      {order.delivery_date || '«___» _________ 2026 г. к ___:___'}
                    </div>
                  </td>
                </tr>

                {/* 6. ХАРАКТЕР ГРУЗА И РАБОТЫ */}
                <tr className="border-b border-slate-900">
                  <td className="p-2 font-bold bg-slate-100 border-r border-slate-900 align-top uppercase">
                    6. ХАРАКТЕР ГРУЗА И РАБОТЫ
                  </td>
                  <td className="p-2 align-top">
                    <div>
                      <strong>Груз:</strong> {order.cargo_description || '—'}
                    </div>
                    {order.loading_conditions && (
                      <div className="mt-1">
                        <strong>Условия ПРР:</strong> {order.loading_conditions}
                      </div>
                    )}
                  </td>
                </tr>

                {/* 7. СТОИМОСТЬ И ПОРЯДОК ОПЛАТЫ */}
                <tr className="border-b border-slate-900">
                  <td className="p-2 font-bold bg-slate-100 border-r border-slate-900 align-top uppercase">
                    7. СТОИМОСТЬ И ПОРЯДОК ОПЛАТЫ
                  </td>
                  <td className="p-2 align-top space-y-1.5">
                    {order.total_client_price ? (
                      <div className="font-bold text-slate-950">
                        Общая стоимость услуг для Заказчика:{' '}
                        {order.total_client_price.toLocaleString('ru-RU')} рублей (НДС не
                        облагается).
                      </div>
                    ) : null}

                    {order.deposit_amount ? (
                      <div className="bg-emerald-50/80 border border-emerald-300 p-1 rounded text-emerald-950 font-sans">
                        <strong>Задаток:</strong> {order.deposit_amount.toLocaleString('ru-RU')}{' '}
                        рублей{' '}
                        {order.deposit_paid ? '(внесён Заказчиком Экспедитору)' : '(к оплате)'}.
                      </div>
                    ) : null}

                    <div className="font-bold text-slate-800">
                      Ставка Перевозчика (фрахт):{' '}
                      {order.carrier_freight_price.toLocaleString('ru-RU')} рублей (НДС не
                      облагается).
                    </div>

                    {order.payment_scheme === 'two_stage' ? (
                      <div className="space-y-1 pt-1 border-t border-slate-300">
                        <div>
                          <strong>
                            1 этап: {order.stage1_amount?.toLocaleString('ru-RU')} рублей
                          </strong>{' '}
                          —{' '}
                          {order.stage1_terms ||
                            'выплачивается Экспедитором наличными денежными средствами после завершения погрузки.'}
                        </div>
                        <div>
                          <strong>
                            2 этап: {order.stage2_amount?.toLocaleString('ru-RU')} рублей
                          </strong>{' '}
                          —{' '}
                          {order.stage2_terms ||
                            'оплачивается Заказчиком на конечной точке разгрузки.'}
                        </div>
                      </div>
                    ) : order.payment_scheme === 'full_prepay' ? (
                      <div>Оплата: 100% безналичная предоплата по счёту до начала перевозки.</div>
                    ) : (
                      <div>
                        Оплата: 100% безналичная постоплата по счёту / акту выполненных работ.
                      </div>
                    )}
                  </td>
                </tr>

                {/* 8. ШТРАФНЫЕ САНКЦИИ ЗА СРЫВ СРОКОВ */}
                <tr>
                  <td className="p-2 font-bold bg-slate-100 border-r border-slate-900 align-top uppercase">
                    8. ШТРАФНЫЕ САНКЦИИ ЗА СРЫВ СРОКОВ
                  </td>
                  <td className="p-2 align-top text-[10.5px]">
                    <div>
                      • <strong>Опоздание на погрузку:</strong> При подаче ТС позже назначенного
                      времени Перевозчик выплачивает штраф в размере{' '}
                      <strong>{order.penalty_delay_hourly || 1000} рублей</strong> за каждый полный
                      час просрочки.
                    </div>
                    <div className="mt-1">
                      • <strong>Неподача ТС:</strong> В случае непредоставления автомобиля более чем
                      на 24 часа с момента назначенного времени Экспедитор вправе в одностороннем
                      порядке отказаться от исполнения договора, а Перевозчик обязан уплатить штраф
                      в размере <strong>{order.penalty_cancellation || 24000} рублей</strong>.
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>

            {/* Блок фиксации инцидентов */}
            <div className="border border-slate-900 p-2 bg-slate-50 text-[10.5px]">
              <strong>Юридическая фиксация инцидентов:</strong> О любых задержках в пути,
              разногласиях, поломках или обстоятельствах, влияющих на исполнение рейса, Перевозчик
              обязан незамедлительно заявлять в момент их возникновения по официальному контакту
              Экспедитора для фиксации.
            </div>

            {/* Подписи и печати */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-6 border-t border-slate-400">
              <div className="space-y-1">
                <div className="font-bold uppercase text-[11px]">ЭКСПЕДИТОР</div>
                <div className="font-bold">{expName}</div>
                <div className="text-[10px] text-slate-600">
                  ИНН: {expInn}
                  {expKpp ? ` / КПП: ${expKpp}` : ''} / ОГРН: {expOgrn}
                </div>
                <div className="pt-8 flex items-end">
                  <div className="border-b border-slate-900 w-full text-center text-[10px] text-slate-500">
                    / {expShortSign} /
                  </div>
                  <div className="ml-1 text-[10px] text-slate-400">М.П.</div>
                </div>
              </div>

              <div className="space-y-1">
                <div className="font-bold uppercase text-[11px]">ПЕРЕВОЗЧИК</div>
                <div className="font-bold">{order.carrier_name || '—'}</div>
                <div className="text-[10px] text-slate-600">
                  ИНН: {order.carrier_inn || '—'}
                  {order.carrier_ogrnip ? ` / ОГРНИП: ${order.carrier_ogrnip}` : ''}
                </div>
                <div className="pt-8 flex items-end">
                  <div className="border-b border-slate-900 w-full text-center text-[10px] text-slate-500">
                    / {order.carrier_driver_name || order.carrier_name || 'Перевозчик'} /
                  </div>
                  <div className="ml-1 text-[10px] text-slate-400">М.П.</div>
                </div>
              </div>

              <div className="space-y-1 bg-slate-50 p-2 rounded border border-slate-300">
                <div className="font-bold uppercase text-[11px] text-slate-900">
                  ЗАКАЗЧИК ПЕРЕВОЗКИ
                </div>
                <div className="font-bold truncate">{order.client_name || '—'}</div>
                <div className="text-[10px] text-slate-600">
                  {order.client_type === 'legal'
                    ? `ИНН: ${order.client_inn || '—'}${order.client_kpp ? ` / КПП: ${order.client_kpp}` : ''}`
                    : order.client_passport_series && order.client_passport_number
                      ? `Паспорт ${order.client_passport_series} ${order.client_passport_number}`
                      : 'Паспорт гражданина РФ'}
                </div>
                <div className="pt-6 flex items-end">
                  <div className="border-b border-slate-900 w-full text-center text-[10px] text-slate-500">
                    / {(order.client_name || 'Заказчик').split(' ').slice(0, 2).join(' ')} /
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : (
          /* =========================================================================
             ДОКУМЕНТ 2: ДОГОВОР-ОФЕРТА НА ОРГАНИЗАЦИЮ ПЕРЕВОЗКИ ГРУЗОВ
             ========================================================================= */
          <div className="space-y-4 text-justify">
            <div className="flex justify-between items-start border-b-2 border-slate-900 pb-2">
              <div>
                <h1 className="text-base sm:text-lg font-black font-sans uppercase tracking-tight">
                  ДОГОВОР-ОФЕРТА НА ОРГАНИЗАЦИЮ ПЕРЕВОЗКИ ГРУЗОВ
                </h1>
                <p className="text-[10px] text-slate-600 italic">
                  Правила и юридические условия выполнения перевозок автомобильным транспортом
                </p>
              </div>
              <div className="text-right text-[11px] font-sans">
                <div>г. Верхняя Салда</div>
                <div>
                  <strong>Редакция от:</strong> {order.order_date} г.
                </div>
              </div>
            </div>

            <p className="text-[11px]">
              <strong>{expName}</strong> (ОГРН/ОГРНИП {expOgrn}, ИНН {expInn}
              {expKpp ? `, КПП ${expKpp}` : ''}), именуемый в дальнейшем «Экспедитор», адресует
              настоящую Оферту любому лицу (индивидуальному предпринимателю или юридическому лицу),
              имеющему намерение оказать услуги перевозки (далее — «Перевозчик»).
            </p>

            <div className="space-y-2 text-[11px]">
              <div>
                <strong>1. Порядок заключения и юридическая сила:</strong> Настоящий Договор
                регулируется нормами ст. 421, 434, 435, 438, 784–806 ГК РФ, ФЗ № 87-ФЗ, ФЗ № 259-ФЗ.
                Полным и безоговорочным акцептом (принятием) условий Оферты признается: подписание
                соответствующей Договора-заявки, письменное согласование в мессенджере «MAX» или по
                электронной почте, либо фактическая подача транспортного средства по адресу
                погрузки.
              </div>

              <div>
                <strong>2. Требования к подвижному составу и обязанности Перевозчика:</strong>
                <ul className="list-disc pl-5 mt-1 space-y-0.5">
                  <li>
                    Подать под загрузку технически исправный, сухой автотранспорт. Кузов
                    транспортного средства должен быть строго целым, без сквозных повреждений,
                    порезов тента, протечек и дефектов, способных привести к загрязнению, намоканию
                    или утрате груза.
                  </li>
                  <li>
                    Перевозчик обязан предоставить фото автомобиля сразу после подписания
                    Договора-заявки в мессенджере «MAX» в том фактическом состоянии (внешний вид,
                    состояние кузова изнутри и снаружи), в котором ТС будет непосредственно подано
                    на загрузку.
                  </li>
                  <li>
                    Перевозчик обеспечивает бережное размещение, надлежащую увязку груза ремнями и
                    несет полную материальную ответственность за сохранность вещей в пути.
                  </li>
                </ul>
              </div>

              <div>
                <strong>3. Категорический запрет догруза:</strong> В кузове автомобиля запрещается
                совместная перевозка сторонних грузов (догруз) без предварительного письменного
                согласования с Экспедитором в мессенджере «MAX». При нарушении штраф составляет{' '}
                <strong>100% от ставки перевозки</strong> с возмещением возникших убытков.
              </div>

              <div>
                <strong>4. Особый порядок расчетов и статус договоренностей:</strong>
                <ul className="list-disc pl-5 mt-1 space-y-0.5">
                  <li>
                    Основным регулирующим документом для каждой отдельной перевозки является
                    Договор-заявка, в которой согласованы индивидуальные ставки, адреса, даты и
                    порядок расчетов.
                  </li>
                  <li>
                    Любые дополнительные условия перевозки, изменения адресов, времени подачи,
                    графиков и поручений, не нашедшие прямого отражения в тексте Договора-заявки,
                    обговариваются и фиксируются Сторонами в мессенджере «MAX» с авторизованных
                    телефонных номеров:
                    <div className="pl-3 mt-0.5 font-sans">
                      • Номер Перевозчика ({order.carrier_name}):{' '}
                      <strong>{order.carrier_phone || '+7 (982) 360-02-56'}</strong>
                      <br />• Контакт Экспедитора ({expShortSign}):{' '}
                      <strong>по реквизитам договора</strong>
                    </div>
                  </li>
                  <li>
                    Все дополнительно обговорённые и письменно зафиксированные в мессенджере «MAX»
                    условия перевозки признаются обеими Сторонами юридически значимыми, имеют силу
                    простой электронной подписи и составляют неотъемлемую часть заключенного
                    договора.
                  </li>
                </ul>
              </div>

              <div>
                <strong>5. Защита коммерческих интересов:</strong> Перевозчику запрещается
                устанавливать прямые деловые контакты с клиентом (Заказчиком), озвучивать размер
                экспедиторского вознаграждения, вручать стороннюю рекламу либо заключать прямые
                контракты в течение 24 месяцев с даты перевозки. Штраф за нарушение —{' '}
                <strong>
                  {order.non_disclosure_penalty?.toLocaleString('ru-RU') || '200 000'} рублей
                </strong>
                .
              </div>

              <div>
                <strong>6. Разрешение разногласий:</strong> Досудебный претензионный порядок
                обязателен (срок ответа на претензию — 10 дней). При недостижении согласия спор
                рассматривается в Арбитражном суде Свердловской области.
              </div>
            </div>

            {/* Блок фиксации инцидентов */}
            <div className="border border-slate-900 p-2 bg-slate-50 text-[10.5px]">
              <strong>Юридическая фиксация инцидентов:</strong> Обо всех внештатных ситуациях,
              разногласиях или задержках Стороны обязаны незамедлительно направлять сообщения в
              мессенджер «MAX» по указанным официальным телефонным номерам. Фиксация в момент
              возникновения является основанием для урегулирования претензий.
            </div>

            {/* Подписи и реквизиты Сторон */}
            <div className="grid grid-cols-2 gap-4 pt-4 border-t border-slate-400 text-[11px]">
              <div className="space-y-1">
                <div className="font-bold uppercase">ЭКСПЕДИТОР</div>
                <div className="font-bold">{expName}</div>
                <div className="text-[10px] text-slate-600">
                  ИНН: {expInn}
                  {expKpp ? ` | КПП: ${expKpp}` : ''} | ОГРН: {expOgrn}
                </div>
                <div className="text-[10px] text-slate-600">Адрес: {expAddress}</div>
                <div className="pt-6 flex items-end">
                  <div className="border-b border-slate-900 w-48 text-center text-[10px] text-slate-500">
                    / {expShortSign} /
                  </div>
                  <div className="ml-2 text-[10px] text-slate-400">М.П.</div>
                </div>
              </div>

              <div className="space-y-1">
                <div className="font-bold uppercase">ПЕРЕВОЗЧИК</div>
                <div className="font-bold">{order.carrier_name}</div>
                <div className="text-[10px] text-slate-600">
                  ИНН: {order.carrier_inn} | ОГРНИП: {order.carrier_ogrnip}
                </div>
                <div>Тел.: {order.carrier_phone || '—'}</div>
                <div className="pt-6 flex items-end">
                  <div className="border-b border-slate-900 w-48 text-center text-[10px] text-slate-500">
                    / {order.carrier_driver_name || order.carrier_name || 'Перевозчик'} /
                  </div>
                  <div className="ml-2 text-[10px] text-slate-400">М.П.</div>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
