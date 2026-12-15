'use client';

import { Suspense, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { QuickOrderBootstrapData, QuickOrderRecord } from '@saldacargo/domain-service';
import { cn } from '@saldacargo/ui';
import { QuickOrderAssignSheet } from '@/features/quick-orders/QuickOrderAssignSheet';
import { QuickOrderCreateSheet } from '@/features/quick-orders/QuickOrderCreateSheet';
import { QuickOrderRow } from '@/features/quick-orders/QuickOrderRow';

type FolderStage = 'waiting_vehicle' | 'assigned' | 'in_progress';

const FOLDERS: Array<{ id: FolderStage; label: string; icon: string }> = [
  { id: 'waiting_vehicle', label: 'Ожидают', icon: '📥' },
  { id: 'assigned', label: 'Назначены', icon: '📌' },
  { id: 'in_progress', label: 'В пути', icon: '🚛' },
];

function DispatchContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();

  const [stage, setStage] = useState<FolderStage>('waiting_vehicle');
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [createOpen, setCreateOpen] = useState(() => searchParams.get('create') === '1');
  const [selectedOrder, setSelectedOrder] = useState<QuickOrderRecord | null>(null);

  const {
    data: bootstrap,
    isLoading: bootstrapLoading,
    error: bootstrapError,
  } = useQuery<QuickOrderBootstrapData>({
    queryKey: ['miniapp-quick-orders-bootstrap'],
    queryFn: async () => {
      const res = await fetch('/api/admin/quick-orders/bootstrap');
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || 'Ошибка загрузки справочников');
      }
      return (await res.json()) as QuickOrderBootstrapData;
    },
    staleTime: 25_000,
  });

  const { data: ordersData, isLoading: ordersLoading } = useQuery<{ orders: QuickOrderRecord[] }>({
    queryKey: ['miniapp-quick-orders'],
    queryFn: async () => {
      const res = await fetch('/api/admin/quick-orders?stage=all');
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || 'Ошибка загрузки заявок');
      }
      return (await res.json()) as { orders: QuickOrderRecord[] };
    },
    staleTime: 15_000,
    refetchInterval: 30_000,
  });

  const allOrders = useMemo(() => ordersData?.orders ?? [], [ordersData]);

  const counts = useMemo(() => {
    let waiting = 0;
    let assigned = 0;
    let inProgress = 0;
    for (const o of allOrders) {
      if (o.status === 'waiting_vehicle') waiting += 1;
      else if (o.status === 'assigned') assigned += 1;
      else if (o.status === 'in_progress') inProgress += 1;
    }
    return {
      waiting_vehicle: waiting,
      assigned,
      in_progress: inProgress,
    };
  }, [allOrders]);

  const visibleOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allOrders.filter((o) => {
      if (o.status !== stage) return false;
      if (!q) return true;
      return [
        o.base_doc_number,
        String(o.order_number),
        o.client_name,
        o.client_short,
        o.driver_name ?? '',
        o.vehicle_label ?? '',
        o.loading_city,
        o.unloading_city,
        o.cargo_name,
      ].some((f) => f.toLowerCase().includes(q));
    });
  }, [allOrders, stage, search]);

  const refreshAll = () => {
    void queryClient.invalidateQueries({ queryKey: ['miniapp-quick-orders'] });
    void queryClient.invalidateQueries({ queryKey: ['miniapp-quick-orders-bootstrap'] });
    void queryClient.invalidateQueries({ queryKey: ['admin-summary'] });
  };

  const handleCloseCreate = () => {
    setCreateOpen(false);
    if (searchParams.get('create') === '1') {
      router.replace('/admin/dispatch');
    }
  };

  const handleTogglePin = async (counterpartyId: string, nextPinned: boolean) => {
    const res = await fetch('/api/admin/quick-orders/pin-client', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        counterparty_id: counterpartyId,
        is_quick_pinned: nextPinned,
      }),
    });
    if (res.ok) {
      await queryClient.invalidateQueries({ queryKey: ['miniapp-quick-orders-bootstrap'] });
    }
  };

  return (
    <div className="max-w-lg mx-auto">
      <header className="bg-white border-b border-zinc-200 px-3 h-14 flex items-center justify-between sticky top-0 z-30">
        <div className="flex items-center gap-2 min-w-0">
          <Link
            href="/admin"
            className="w-8 h-8 rounded-xl bg-zinc-100 flex items-center justify-center text-zinc-700 font-black text-sm shrink-0"
          >
            ←
          </Link>
          <h1 className="font-black text-zinc-900 text-base uppercase tracking-tight truncate">
            Заявки
          </h1>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              setSearchOpen((v) => !v);
              if (searchOpen) setSearch('');
            }}
            className={cn(
              'w-9 h-9 rounded-xl flex items-center justify-center text-sm transition-colors',
              searchOpen ? 'bg-zinc-900 text-white' : 'bg-zinc-100 text-zinc-600',
            )}
            title="Поиск"
          >
            🔍
          </button>

          <button
            type="button"
            disabled={!bootstrap}
            onClick={() => setCreateOpen(true)}
            className="bg-orange-600 hover:bg-orange-700 active:scale-95 disabled:opacity-50 text-white text-xs font-black px-3.5 py-2.5 rounded-xl uppercase tracking-wider shadow-xs transition-all"
          >
            + Новая
          </button>
        </div>
      </header>

      <div className="p-3 space-y-2.5">
        {searchOpen && (
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Поиск: клиент, водитель, город..."
            autoFocus
            className="w-full bg-white border border-zinc-200 rounded-xl px-3 py-2 text-xs font-semibold text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900"
          />
        )}

        <div className="grid grid-cols-3 gap-1.5">
          {FOLDERS.map((f) => {
            const active = stage === f.id;
            const count = counts[f.id];
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setStage(f.id)}
                className={cn(
                  'rounded-xl px-2.5 py-2 border text-left transition-all flex items-center justify-between gap-1',
                  active
                    ? 'bg-zinc-900 text-white border-zinc-900 shadow-xs'
                    : 'bg-white text-zinc-700 border-zinc-200',
                )}
              >
                <span className="text-[11px] font-black truncate">
                  {f.icon} {f.label}
                </span>
                <span
                  className={cn(
                    'text-[10px] font-mono font-black px-1.5 py-0.5 rounded-md shrink-0',
                    active ? 'bg-white/20 text-white' : 'bg-zinc-100 text-zinc-600',
                  )}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {bootstrapError && (
          <div className="bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold rounded-2xl p-3">
            {(bootstrapError as Error).message}
          </div>
        )}

        {ordersLoading || bootstrapLoading ? (
          <div className="space-y-2 animate-pulse">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-14 bg-zinc-200/70 rounded-2xl" />
            ))}
          </div>
        ) : visibleOrders.length === 0 ? (
          <div className="bg-white border border-zinc-200/80 rounded-2xl p-6 text-center space-y-2">
            <p className="text-xs font-bold text-zinc-500">В этой папке пока нет заявок</p>
            {bootstrap && (
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="bg-orange-600 text-white text-xs font-black px-4 py-2 rounded-xl uppercase tracking-wider"
              >
                + Создать заявку
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-1.5">
            {visibleOrders.map((order) => (
              <QuickOrderRow key={order.id} order={order} onSelect={setSelectedOrder} />
            ))}
          </div>
        )}
      </div>

      {createOpen && bootstrap && (
        <QuickOrderCreateSheet
          bootstrap={bootstrap}
          onClose={handleCloseCreate}
          onCreated={() => {
            handleCloseCreate();
            refreshAll();
          }}
          onTogglePin={handleTogglePin}
        />
      )}

      {selectedOrder && bootstrap && (
        <QuickOrderAssignSheet
          order={selectedOrder}
          bootstrap={bootstrap}
          onClose={() => setSelectedOrder(null)}
          onUpdated={() => {
            setSelectedOrder(null);
            refreshAll();
          }}
        />
      )}
    </div>
  );
}

export default function DispatchPage() {
  return (
    <Suspense
      fallback={
        <div className="max-w-lg mx-auto p-4 space-y-3 animate-pulse">
          <div className="h-12 bg-zinc-200 rounded-2xl" />
          <div className="h-24 bg-zinc-200 rounded-2xl" />
        </div>
      }
    >
      <DispatchContent />
    </Suspense>
  );
}
