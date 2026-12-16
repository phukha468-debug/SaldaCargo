'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Suspense, useState } from 'react';
import { cn } from '@saldacargo/ui';
import type { SaldaModule } from '@saldacargo/shared';
import { SafeAdjustmentModal } from '@/components/SafeAdjustmentModal';
import { hasAnyOrgModule, hasOrgModule, useOrganizationContext } from '@/lib/organization';

interface NavItem {
  href: string;
  label: string;
  icon: string;
  modules?: readonly SaldaModule[];
  adminOnly?: boolean;
}

const navItems: readonly NavItem[] = [
  { href: '/', label: 'Главная', icon: 'dashboard' },
  {
    href: '/ati',
    label: 'Заявки Грузовики',
    icon: 'local_shipping',
    modules: ['transport', 'expeditor'],
  },
  {
    href: '/send-docs',
    label: 'Отправить документы',
    icon: 'send',
    modules: ['transport', 'expeditor'],
  },
  { href: '/review', label: 'Ревью рейсов', icon: 'rate_review', modules: ['transport'] },
  {
    href: '/finance',
    label: 'Финансы / P&L',
    icon: 'account_balance_wallet',
    modules: ['finance'],
  },
  { href: '/fleet', label: 'Автопарк', icon: 'directions_car', modules: ['transport'] },
  { href: '/garage', label: 'Гараж / СТО', icon: 'build', modules: ['garage'] },
  {
    href: '/counterparties',
    label: 'Контрагенты',
    icon: 'corporate_fare',
    modules: ['transport', 'finance', 'expeditor'],
  },
  { href: '/staff', label: 'Персонал', icon: 'badge', modules: ['payroll', 'transport'] },
  { href: '/retro', label: 'Ретро-ввод', icon: 'history', modules: ['transport'] },
  { href: '/settings', label: 'Настройки', icon: 'settings', adminOnly: true },
];

const FINANCE_PATHS = ['/finance', '/receivables'];

type Wallets = {
  bank: { name: string; balance: string; api_synced?: boolean; account_number?: string };
  cash: { name: string; balance: string };
  fuel_card?: { name: string; balance: string };
  garage?: { id: string; name: string; balance: string };
};

type AlertsData = {
  fleet: { overdue: boolean }[];
  receivables: { id: string }[];
  loans: { overdue: boolean }[];
  service?: { id: string }[];
  total: number;
};

type Summary = {
  today: { revenue: string; tripsCount: number };
  alerts: { tripsForReview: number };
};

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<div className="min-h-screen bg-slate-100" />}>
      <DashboardLayoutInner>{children}</DashboardLayoutInner>
    </Suspense>
  );
}

function DashboardLayoutInner({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const { data: orgCtx } = useOrganizationContext();
  const financeEnabled = hasOrgModule(orgCtx, 'finance');
  const isOrgAdmin =
    !orgCtx || orgCtx.user.roles.includes('owner') || orgCtx.user.roles.includes('admin');

  const brandShortName = orgCtx?.settings?.branding?.short_name || orgCtx?.name || 'SALDA';
  const brandFullName = orgCtx?.name || 'SALDA ERP';
  const brandLogoUrl = orgCtx?.settings?.branding?.logo_url || '/logo.png';

  const visibleNavItems = navItems.filter((item) => {
    if (item.adminOnly && !isOrgAdmin) return false;
    if (item.modules && !hasAnyOrgModule(orgCtx, item.modules)) return false;
    return true;
  });

  const { data: alerts } = useQuery<AlertsData>({
    queryKey: ['alerts'],
    queryFn: () => fetch('/api/alerts').then((r) => r.json()),
    staleTime: 60000,
    refetchInterval: 5 * 60 * 1000,
  });

  const { data: summary } = useQuery<Summary>({
    queryKey: ['dashboard-summary'],
    queryFn: () => fetch('/api/dashboard/summary').then((r) => r.json()),
    staleTime: 60000,
  });

  const {
    data: wallets,
    isFetching: walletsFetching,
    refetch: refetchWallets,
  } = useQuery<Wallets>({
    queryKey: ['wallets'],
    enabled: financeEnabled,
    queryFn: async () => {
      const res = await fetch('/api/wallets');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (data?.error) throw new Error(data.error);
      return data;
    },
    staleTime: 30000,
    refetchInterval: 60000,
    refetchOnWindowFocus: false,
    placeholderData: (previousData) => previousData,
  });

  const [isSafeAdjustOpen, setIsSafeAdjustOpen] = useState(false);

  const bankNum = parseFloat(wallets?.bank?.balance ?? '0');
  const cashNum = parseFloat(wallets?.cash?.balance ?? '0');
  const fuelNum = Math.max(0, parseFloat(wallets?.fuel_card?.balance ?? '0'));
  const totalBalance = bankNum + cashNum + fuelNum;

  const tripsForReview = summary?.alerts?.tripsForReview ?? 0;
  const fleetAlertCount = alerts?.fleet?.length ?? 0;
  const fleetHasOverdue = alerts?.fleet?.some((i) => i.overdue) ?? false;
  const financeAlertCount = (alerts?.receivables?.length ?? 0) + (alerts?.loans?.length ?? 0);
  const financeHasOverdue =
    (alerts?.loans?.some((i) => i.overdue) ?? false) || (alerts?.receivables?.length ?? 0) > 0;
  const serviceAlertCount = alerts?.service?.length ?? 0;

  // Active section title
  const currentNav =
    visibleNavItems.find((item) =>
      item.href === '/finance'
        ? FINANCE_PATHS.some((p) => pathname === p || pathname.startsWith(p))
        : pathname === item.href || (item.href !== '/' && pathname.startsWith(item.href)),
    ) ?? visibleNavItems[0];

  const getBadge = (href: string) => {
    let count = 0;
    let isCritical = false;
    if (href === '/review') count = tripsForReview;
    else if (href === '/fleet') {
      count = fleetAlertCount;
      isCritical = fleetHasOverdue;
    } else if (href === '/finance') {
      count = financeAlertCount;
      isCritical = financeHasOverdue;
    } else if (href === '/garage') {
      count = serviceAlertCount;
    }
    return { count, isCritical };
  };

  const isNavActive = (href: string) => {
    return href === '/finance'
      ? FINANCE_PATHS.some((p) => pathname === p || pathname.startsWith(p))
      : pathname === href || (href !== '/' && pathname.startsWith(href));
  };

  return (
    <div className="min-h-screen bg-slate-100 text-slate-800 flex flex-col">
      {/* ── Mobile Navigation Drawer ─────────────────────────────────── */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 bg-black/50 backdrop-blur-xs z-50 lg:hidden flex"
          onClick={() => setMobileNavOpen(false)}
        >
          <div
            className="w-72 bg-white text-slate-800 flex flex-col h-full p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl overflow-hidden p-0.5 bg-gradient-to-br from-amber-500 to-amber-700 shadow-sm flex-shrink-0">
                  <img
                    src={brandLogoUrl}
                    alt={brandShortName}
                    className="w-full h-full object-cover rounded-[10px]"
                  />
                </div>
                <span className="font-extrabold text-slate-900 text-base truncate">
                  {brandShortName}
                </span>
              </div>
              <button
                onClick={() => setMobileNavOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <span className="material-symbols-outlined text-[20px]">close</span>
              </button>
            </div>
            <nav className="mt-4 space-y-1 flex-1 overflow-y-auto">
              {visibleNavItems.map((item) => {
                const active = isNavActive(item.href);
                const { count, isCritical } = getBadge(item.href);

                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileNavOpen(false)}
                    className={cn(
                      'flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-semibold transition-colors',
                      active
                        ? 'bg-sky-50 text-sky-700 border border-sky-200/80 font-bold'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900',
                    )}
                  >
                    <span
                      className={cn(
                        'material-symbols-outlined text-[20px]',
                        active ? 'text-sky-600' : 'text-slate-400',
                      )}
                    >
                      {item.icon}
                    </span>
                    <span className="truncate">{item.label}</span>
                    {count > 0 && (
                      <span
                        className={cn(
                          'ml-auto text-xs px-2 py-0.5 rounded-full font-bold border',
                          isCritical
                            ? 'bg-rose-50 text-rose-700 border-rose-200'
                            : 'bg-amber-50 text-amber-700 border-amber-200',
                        )}
                      >
                        {count}
                      </span>
                    )}
                  </Link>
                );
              })}
            </nav>
          </div>
        </div>
      )}

      {/* ── Top Header with Brand, Page Title & Live Balance ─────────── */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30 shadow-xs">
        {/* Upper Header Row */}
        <div className="px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            {/* Mobile Menu Button */}
            <button
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-2 rounded-xl text-slate-600 hover:bg-slate-100 border border-slate-200"
            >
              <span className="material-symbols-outlined text-[20px]">menu</span>
            </button>

            {/* Brand Logo */}
            <Link href="/" className="flex items-center gap-2.5 group">
              <div className="w-9 h-9 rounded-xl overflow-hidden p-0.5 bg-gradient-to-br from-amber-500 to-amber-700 shadow-sm shadow-amber-900/20 flex-shrink-0">
                <img
                  src={brandLogoUrl}
                  alt={brandShortName}
                  className="w-full h-full object-cover rounded-[10px]"
                />
              </div>
              <div className="hidden sm:block">
                <div className="font-extrabold text-base tracking-tight text-slate-900 leading-tight">
                  {brandShortName}
                </div>
                <div className="text-[10px] text-slate-400 font-medium leading-none">
                  Управление бизнесом
                </div>
              </div>
            </Link>

            <div className="h-6 w-px bg-slate-200 mx-1 hidden sm:block" />

            {/* Active Page Header Title */}
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base sm:text-lg font-extrabold text-slate-900 tracking-tight">
                  {currentNav?.label || 'Главная'}
                </h1>
                <span className="bg-sky-50 text-sky-700 border border-sky-200/70 text-[11px] font-bold px-2 py-0.5 rounded-full hidden md:inline-block">
                  SALDA ERP
                </span>
              </div>
            </div>
          </div>

          {/* Right Live Balance Summary Widget & Date */}
          <div className="flex items-center gap-2.5 sm:gap-3">
            {financeEnabled && (
              <div className="flex items-center gap-3 bg-slate-900 text-white px-3.5 sm:px-4 py-2 rounded-2xl shadow-sm">
                <div className="flex items-center gap-2">
                  <span className="material-symbols-outlined text-emerald-400 text-[20px] sm:text-[22px]">
                    account_balance
                  </span>
                  <div>
                    <div className="text-[9px] font-extrabold uppercase tracking-widest text-slate-400">
                      Баланс
                    </div>
                    <div className="text-sm sm:text-base font-black text-white leading-none mt-0.5">
                      {totalBalance.toLocaleString('ru-RU')} ₽
                    </div>
                  </div>
                </div>
                <div className="h-9 w-px bg-slate-700 mx-1 hidden md:block" />
                <div className="text-[11px] text-slate-300 hidden md:block leading-tight space-y-0.5">
                  <div className="flex items-center gap-1.5">
                    <span className="text-sky-400 font-bold">Банк:</span>{' '}
                    <span>{bankNum.toLocaleString('ru-RU')} ₽</span>
                    {wallets?.bank?.api_synced ? (
                      <span
                        className="inline-block w-1.5 h-1.5 rounded-full bg-sky-400 animate-pulse"
                        title="Синхронизировано по API банка"
                      />
                    ) : wallets?.bank ? (
                      <span
                        className="inline-block w-1.5 h-1.5 rounded-full bg-amber-400"
                        title="API банка не ответил — показан последний сохранённый остаток. Нажмите обновить."
                      />
                    ) : null}
                  </div>
                  <div
                    onClick={() => setIsSafeAdjustOpen(true)}
                    className="flex items-center gap-1 cursor-pointer group hover:text-white transition"
                    title="Нажмите для быстрой коррекции наличных в сейфе"
                  >
                    <span className="text-emerald-400 font-bold group-hover:underline">Сейф:</span>{' '}
                    <span className="font-semibold">{cashNum.toLocaleString('ru-RU')} ₽</span>
                    <span className="opacity-0 group-hover:opacity-100 text-[10px] text-slate-400 group-hover:text-emerald-300 transition">
                      ✏️
                    </span>
                  </div>
                  <div>
                    <span className="text-amber-400 font-bold">ГСМ:</span>{' '}
                    {fuelNum.toLocaleString('ru-RU')} ₽
                  </div>
                </div>
                <button
                  onClick={() => {
                    fetch('/api/wallets?force=1').finally(() => refetchWallets());
                  }}
                  disabled={walletsFetching}
                  title="Синхронизировать баланс сейчас"
                  className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  <span
                    className={`material-symbols-outlined text-[18px] block ${
                      walletsFetching ? 'animate-spin text-sky-400' : ''
                    }`}
                  >
                    sync
                  </span>
                </button>
              </div>
            )}

            <TodayDate />
          </div>
        </div>

        {/* ── Horizontal Navigation Bar (Only for interior subpages, hidden on homepage) ── */}
        {pathname !== '/' && (
          <div className="px-4 sm:px-6 py-2.5 bg-slate-50 border-t border-slate-200/80">
            <nav className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-9 gap-2">
              {visibleNavItems.map((item) => {
                const active = isNavActive(item.href);
                const { count, isCritical } = getBadge(item.href);

                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={cn(
                      'flex items-center justify-center gap-2 py-3 px-2 rounded-2xl text-xs sm:text-[13px] transition-all duration-200 group cursor-pointer relative select-none',
                      active
                        ? 'bg-gradient-to-b from-blue-50 to-indigo-50 border-2 border-blue-500 text-blue-800 shadow-md shadow-blue-500/15 font-black ring-4 ring-blue-500/10'
                        : 'bg-white border border-slate-200 hover:border-blue-400 hover:shadow-md hover:-translate-y-0.5 font-bold text-slate-700 hover:text-blue-600 shadow-2xs',
                    )}
                  >
                    <span
                      className={cn(
                        'material-symbols-outlined text-[20px] transition-all duration-200',
                        active
                          ? 'text-blue-600'
                          : 'text-slate-400 group-hover:text-blue-500 group-hover:scale-110',
                      )}
                      style={{
                        fontVariationSettings: active
                          ? "'FILL' 1, 'wght' 600"
                          : "'FILL' 0, 'wght' 500",
                      }}
                    >
                      {item.icon}
                    </span>
                    <span className="truncate">{item.label}</span>
                    {count > 0 && (
                      <span
                        className={cn(
                          'text-[10px] font-extrabold px-1.5 py-0.5 rounded-full shrink-0 shadow-2xs',
                          isCritical ? 'bg-rose-500 text-white' : 'bg-amber-500 text-white',
                        )}
                      >
                        {count}
                      </span>
                    )}
                  </Link>
                );
              })}
            </nav>
          </div>
        )}
      </header>

      {/* ── Page Body ────────────────────────────────────────────────── */}
      <main
        className={cn(
          'flex-1',
          pathname === '/'
            ? 'overflow-hidden flex flex-col p-3 sm:p-5'
            : 'p-4 sm:p-6 overflow-y-auto',
        )}
      >
        {children}
      </main>

      {/* ── Footer ───────────────────────────────────────────────────── */}
      <footer className="py-2.5 px-6 border-t border-slate-200 text-center text-xs text-slate-500 bg-white flex-shrink-0 font-medium">
        © {new Date().getFullYear()} SALDA ERP · {brandFullName}
      </footer>

      {/* Быстрая коррекция наличных в сейфе */}
      <SafeAdjustmentModal
        isOpen={isSafeAdjustOpen}
        onClose={() => setIsSafeAdjustOpen(false)}
        currentCashBalance={cashNum}
      />
    </div>
  );
}

function TodayDate() {
  const now = new Date();
  const day = now.toLocaleDateString('ru-RU', { day: 'numeric' });
  const month = now.toLocaleDateString('ru-RU', { month: 'short' });
  const weekday = now.toLocaleDateString('ru-RU', { weekday: 'short' });
  return (
    <div className="select-none whitespace-nowrap hidden sm:flex items-center gap-1.5 bg-slate-100 border border-slate-200 rounded-xl px-3 py-2 text-xs">
      <span className="font-black text-slate-800 leading-none">{day}</span>
      <span className="font-semibold text-slate-700 capitalize leading-none">{month}</span>
      <span className="text-slate-400 font-medium capitalize leading-none">({weekday})</span>
    </div>
  );
}
