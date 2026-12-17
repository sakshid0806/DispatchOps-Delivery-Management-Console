import { X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { apiClient, getApiErrorMessage } from '../api/client.ts';
import type { OrderItem, RiderItem } from '../types/domain.ts';

interface RiderDrawerProps {
  riderId: number | null;
  onClose: () => void;
  onOpenOrder: (orderId: number) => void;
}

export function RiderDrawer({ riderId, onClose, onOpenOrder }: RiderDrawerProps) {
  const [rider, setRider] = useState<RiderItem | null>(null);
  const [orders, setOrders] = useState<OrderItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!riderId) return;
    let cancelled = false;

    async function load() {
      setLoading(true);
      setError(null);
      try {
        const res = await apiClient.get<{ rider: RiderItem; orders: OrderItem[] }>(
          `/riders/${riderId}/orders`,
        );
        if (!cancelled) {
          setRider(res.data.rider);
          setOrders(res.data.orders);
        }
      } catch (err) {
        if (!cancelled) setError(getApiErrorMessage(err, 'Failed to load rider orders.'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [riderId]);

  if (!riderId) return null;

  const active = orders.filter(
    (o) => o.status === 'rider_assigned' || o.status === 'picked_up',
  );
  const completed = orders.filter((o) => o.status === 'delivered');

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex justify-end items-end md:items-stretch bg-black/25 backdrop-blur-[1px]"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full md:w-[420px] max-h-[85vh] md:max-h-full bg-white dark:bg-slate-900 border-t md:border-t-0 md:border-l border-slate-200 dark:border-slate-800 rounded-t-3xl md:rounded-none flex flex-col overflow-hidden shadow-2xl"
      >
        <div className="w-10 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto mt-3 md:hidden" />

        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
              {rider ? rider.name : `Rider #${riderId}`}
            </h2>
            {rider && (
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                {rider.isOnline ? 'Online' : 'Offline'} · {active.length}/2 active ·{' '}
                {rider.totalDelivered} delivered
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close rider drawer"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {loading && (
            <div className="text-sm text-slate-500 dark:text-slate-400">Loading rider queue...</div>
          )}

          {error && (
            <div className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 p-3 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {!loading && (
            <>
              <div>
                <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100 mb-2">
                  Active Assignments ({active.length}/2)
                </h3>
                {active.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    No active deliveries right now.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {active.map((o) => (
                      <button
                        key={o.id}
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenOrder(o.id);
                        }}
                        className="w-full text-left rounded-xl border border-slate-200 dark:border-slate-800 p-3 hover:border-slate-300 dark:hover:border-slate-700 transition-colors cursor-pointer"
                      >
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                            #{o.id} · {o.storeName}
                          </span>
                          <span className="font-medium capitalize text-emerald-700 dark:text-emerald-400">
                            {o.status.replace('_', ' ')}
                          </span>
                        </div>
                        <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          {o.customerName} · ₹{o.amount.toFixed(0)}
                          {o.etaSeconds != null && ` · ETA ${Math.ceil(o.etaSeconds / 60)} min`}
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100 mb-2">
                  Recent Deliveries ({completed.length})
                </h3>
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {completed.slice(0, 10).map((o) => (
                    <button
                      key={o.id}
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenOrder(o.id);
                      }}
                      className="w-full py-2.5 text-left flex items-center justify-between text-xs hover:bg-slate-50 dark:hover:bg-slate-800/50 px-1 rounded cursor-pointer"
                    >
                      <span className="text-slate-700 dark:text-slate-300 truncate">
                        <span className="font-mono font-medium">#{o.id}</span> · {o.storeName}
                      </span>
                      <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                        ₹{o.amount.toFixed(0)}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
