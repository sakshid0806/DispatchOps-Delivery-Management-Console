import { Activity, BarChart3, ClipboardList, KeyRound, MapPin, Search, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiClient, getApiErrorMessage } from '../api/client.ts';
import { ActivityFeed } from '../components/ActivityFeed.tsx';
import { CreateOrderModal } from '../components/CreateOrderModal.tsx';
import { LiveMap } from '../components/LiveMap.tsx';
import { OrderCard } from '../components/OrderCard.tsx';
import { OrderDrawer } from '../components/OrderDrawer.tsx';
import { ReceiveOtpModal } from '../components/ReceiveOtpModal.tsx';
import { RiderDrawer } from '../components/RiderDrawer.tsx';
import { SimControlPanel } from '../components/SimControlPanel.tsx';
import { TopNav } from '../components/TopNav.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { usePolling } from '../hooks/usePolling.ts';
import { useSocket, type RiderMovePayload } from '../hooks/useSocket.ts';
import type {
  ActivityFeedItem,
  OrderItem,
  OrderStatus,
  RiderItem,
  SimState,
  StoreItem,
} from '../types/domain.ts';

const COLUMNS: Array<{ status: OrderStatus; label: string }> = [
  { status: 'placed', label: 'Placed' },
  { status: 'accepted', label: 'Accepted' },
  { status: 'rider_assigned', label: 'Rider Assigned' },
  { status: 'picked_up', label: 'Picked Up' },
  { status: 'delivered', label: 'Delivered' },
  { status: 'cancelled', label: 'Cancelled' },
];

export function AdminDashboard() {
  const { token } = useAuth();

  const [orders, setOrders] = useState<OrderItem[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({
    placed: 0,
    accepted: 0,
    rider_assigned: 0,
    picked_up: 0,
    delivered: 0,
    cancelled: 0,
  });
  const [lateCount, setLateCount] = useState(0);
  const [avgEtaSeconds, setAvgEtaSeconds] = useState<number | null>(null);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);

  const [stores, setStores] = useState<StoreItem[]>([]);
  const [riders, setRiders] = useState<RiderItem[]>([]);
  const [activity, setActivity] = useState<ActivityFeedItem[]>([]);
  const [simState, setSimState] = useState<SimState>({
    speedMultiplier: 1,
    paused: false,
    autoCancelSeconds: 300,
    simTickMs: 1000,
  });

  const [deliveredLimit, setDeliveredLimit] = useState(20);
  const [lateOnly, setLateOnly] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [storeFilter, setStoreFilter] = useState<string>('all');
  const [focusedStatus, setFocusedStatus] = useState<OrderStatus | null>(null);

  const [busyOrderId, setBusyOrderId] = useState<number | null>(null);
  const [simBusy, setSimBusy] = useState(false);
  const [toast, setToast] = useState<{ type: 'error' | 'info'; message: string } | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [otpModalOpen, setOtpModalOpen] = useState(false);
  const [otpTargetOrder, setOtpTargetOrder] = useState<OrderItem | null>(null);
  const [selectedOrderId, setSelectedOrderId] = useState<number | null>(null);
  const [selectedRiderId, setSelectedRiderId] = useState<number | null>(null);
  const [focusTarget, setFocusTarget] = useState<{ lat: number; lng: number; key: number } | null>(
    null,
  );
  const [mobileTab, setMobileTab] = useState<'orders' | 'map' | 'feed'>('orders');

  const showToast = useCallback((type: 'error' | 'info', message: string) => {
    setToast({ type, message });
    setTimeout(() => {
      setToast((curr) => (curr?.message === message ? null : curr));
    }, 4000);
  }, []);

  const fetchOrdersAndRiders = useCallback(async () => {
    try {
      const [ordersRes, ridersRes] = await Promise.all([
        apiClient.get<{
          orders: OrderItem[];
          counts: Record<string, number>;
          lateCount: number;
          avgEtaSeconds: number | null;
          autoCancelSeconds: number;
          serverTime: string;
        }>('/orders', {
          params: {
            deliveredLimit,
            lateOnly: lateOnly ? 'true' : undefined,
          },
        }),
        apiClient.get<{ riders: RiderItem[] }>('/riders'),
      ]);

      setOrders(ordersRes.data.orders);
      setCounts(ordersRes.data.counts);
      setLateCount(ordersRes.data.lateCount);
      setAvgEtaSeconds(ordersRes.data.avgEtaSeconds);
      setServerOffsetMs(new Date(ordersRes.data.serverTime).getTime() - Date.now());
      setSimState((prev) => ({
        ...prev,
        autoCancelSeconds: ordersRes.data.autoCancelSeconds,
      }));
      setRiders(ridersRes.data.riders);
    } catch (err) {
      showToast('error', getApiErrorMessage(err, 'Failed to sync dispatch data.'));
    }
  }, [deliveredLimit, lateOnly, showToast]);

  useEffect(() => {
    async function init() {
      try {
        const [storesRes, summaryRes] = await Promise.all([
          apiClient.get<{ stores: StoreItem[] }>('/stores'),
          apiClient.get<{ simState: SimState; activity: ActivityFeedItem[] }>('/stats/summary'),
        ]);
        setStores(storesRes.data.stores);
        setSimState(summaryRes.data.simState);
        setActivity(summaryRes.data.activity);
      } catch {
        // Handled cleanly on subsequent fetch
      }
      await fetchOrdersAndRiders();
    }
    void init();
  }, [fetchOrdersAndRiders]);

  const handleRidersMoved = useCallback((payload: RiderMovePayload) => {
    setRiders((prev) => {
      const map = new Map(payload.riders.map((r) => [r.id, r]));
      return prev.map((r) => {
        const upd = map.get(r.id);
        return upd
          ? {
              ...r,
              lat: upd.lat,
              lng: upd.lng,
              isOnline: upd.isOnline,
              totalDelivered: upd.totalDelivered,
            }
          : r;
      });
    });
  }, []);

  const handleActivityNew = useCallback((item: ActivityFeedItem) => {
    setActivity((prev) => {
      if (prev.some((x) => x.id === item.id)) return prev;
      return [item, ...prev].slice(0, 30);
    });
  }, []);

  const { connected: socketConnected } = useSocket({
    enabled: true,
    jwtToken: token,
    onOrderUpdated: () => void fetchOrdersAndRiders(),
    onRidersMoved: handleRidersMoved,
    onActivityNew: handleActivityNew,
    onSimState: setSimState,
  });

  usePolling(fetchOrdersAndRiders, socketConnected ? 5000 : 2000, true);

  const handleAcceptOrder = async (orderId: number) => {
    setBusyOrderId(orderId);
    try {
      const res = await apiClient.post<{
        assignment: { assigned: boolean; riderName?: string };
      }>(`/orders/${orderId}/accept`);
      if (res.data.assignment.assigned) {
        showToast('info', `Order #${orderId} assigned to ${res.data.assignment.riderName}`);
      } else {
        showToast('info', `Order #${orderId} accepted (waiting for free rider)`);
      }
      await fetchOrdersAndRiders();
    } catch (err) {
      showToast('error', getApiErrorMessage(err, 'Failed to accept order.'));
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleCancelOrder = async (orderId: number) => {
    setBusyOrderId(orderId);
    try {
      await apiClient.post(`/orders/${orderId}/cancel`);
      showToast('info', `Order #${orderId} cancelled.`);
      await fetchOrdersAndRiders();
    } catch (err) {
      showToast('error', getApiErrorMessage(err, 'Failed to cancel order.'));
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleSimAction = async (action: () => Promise<any>) => {
    setSimBusy(true);
    try {
      await action();
    } catch (err) {
      showToast('error', getApiErrorMessage(err, 'Simulation update failed.'));
    } finally {
      setSimBusy(false);
    }
  };

  const handleLocateOrder = useCallback(
    (order: OrderItem) => {
      if (order.riderId) {
        setSelectedRiderId(order.riderId);
        const rider = riders.find((r) => r.id === order.riderId);
        if (rider) {
          setFocusTarget({ lat: rider.lat, lng: rider.lng, key: Date.now() });
        }
      } else {
        setFocusTarget({ lat: order.customerLat, lng: order.customerLng, key: Date.now() });
      }
      setMobileTab('map');
    },
    [riders],
  );

  const filteredOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return orders.filter((o) => {
      if (storeFilter !== 'all' && String(o.storeId) !== storeFilter) return false;
      if (!q) return true;
      return (
        String(o.id).includes(q) ||
        o.customerName.toLowerCase().includes(q) ||
        o.storeName.toLowerCase().includes(q) ||
        (o.riderName?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [orders, storeFilter, searchQuery]);

  const groupedOrders = useMemo(() => {
    const map: Record<OrderStatus, OrderItem[]> = {
      placed: [],
      accepted: [],
      rider_assigned: [],
      picked_up: [],
      delivered: [],
      cancelled: [],
    };
    for (const o of filteredOrders) {
      if (map[o.status]) {
        map[o.status].push(o);
      }
    }
    return map;
  }, [filteredOrders]);

  const visibleColumns = useMemo(
    () => (focusedStatus ? COLUMNS.filter((c) => c.status === focusedStatus) : COLUMNS),
    [focusedStatus],
  );

  const activeMapOrders = useMemo(
    () => filteredOrders.filter((o) => o.status === 'rider_assigned' || o.status === 'picked_up'),
    [filteredOrders],
  );

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 pb-16 md:pb-8">
      <TopNav onNewOrder={() => setCreateOpen(true)} />

      {/* Toast Notification */}
      {toast && (
        <div className="fixed top-16 right-4 z-50 max-w-sm rounded-xl border px-4 py-3 text-xs font-medium shadow-lg bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100">
          <span
            className={
              toast.type === 'error'
                ? 'text-red-600 dark:text-red-400'
                : 'text-emerald-700 dark:text-emerald-400'
            }
          >
            {toast.message}
          </span>
        </div>
      )}

      <main className="max-w-[1600px] mx-auto px-4 sm:px-6 pt-4 space-y-4">
        {/* Interactive KPI Status Summary Strip (click status to focus column) */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 sm:p-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 sm:gap-3 flex-1 min-w-[280px]">
              {COLUMNS.map((col) => {
                const isFocused = focusedStatus === col.status;
                return (
                  <button
                    key={col.status}
                    type="button"
                    onClick={() =>
                      setFocusedStatus((curr) => (curr === col.status ? null : col.status))
                    }
                    className={`text-left rounded-lg px-2.5 py-1.5 transition-colors cursor-pointer border ${
                      isFocused
                        ? 'border-emerald-600 bg-emerald-50/70 dark:bg-emerald-950/30'
                        : 'border-transparent hover:bg-slate-50 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      {col.label}
                    </div>
                    <div className="mt-0.5 font-mono text-lg font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                      {counts[col.status] ?? 0}
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-4 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100 dark:border-slate-800">
              <div>
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Average ETA
                </div>
                <div className="mt-0.5 font-mono text-base font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                  {avgEtaSeconds != null ? `${Math.ceil(avgEtaSeconds / 60)} min` : '—'}
                </div>
              </div>

              <button
                type="button"
                onClick={() => setLateOnly((v) => !v)}
                className={`min-h-[40px] px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer tabular-nums ${
                  lateOnly
                    ? 'bg-red-600 border-red-600 text-white'
                    : lateCount > 0
                      ? 'border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-400'
                      : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                }`}
              >
                {lateOnly ? `Showing Late (${lateCount})` : `Show Only Late (${lateCount})`}
              </button>
            </div>
          </div>
        </section>

        {/* Simulation Control Panel */}
        <SimControlPanel
          simState={simState}
          busy={simBusy}
          onChangeSpeed={(multiplier) =>
            void handleSimAction(async () => {
              const res = await apiClient.post<SimState>('/sim/speed', { multiplier });
              setSimState(res.data);
            })
          }
          onTogglePause={() =>
            void handleSimAction(async () => {
              const endpoint = simState.paused ? '/sim/resume' : '/sim/pause';
              const res = await apiClient.post<SimState>(endpoint);
              setSimState(res.data);
            })
          }
          onChangeAutoCancel={(seconds) =>
            void handleSimAction(async () => {
              const res = await apiClient.post<SimState>('/sim/autocancel', { seconds });
              setSimState(res.data);
            })
          }
          onSpawn={(count) =>
            void handleSimAction(async () => {
              await apiClient.post('/sim/spawn', { count });
              showToast('info', `Spawned ${count} new order${count > 1 ? 's' : ''}.`);
              await fetchOrdersAndRiders();
            })
          }
        />

        {/* Interactive Search & Store Filter Bar */}
        <section className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search order #ID, customer, store, or rider..."
              className="w-full h-10 pl-9 pr-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <select
            value={storeFilter}
            onChange={(e) => setStoreFilter(e.target.value)}
            aria-label="Filter by store"
            className="h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200"
          >
            <option value="all">All Stores ({stores.length})</option>
            {stores.map((s) => (
              <option key={s.id} value={String(s.id)}>
                {s.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => {
              setOtpTargetOrder(null);
              setOtpModalOpen(true);
            }}
            className="h-10 px-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
          >
            <KeyRound className="w-3.5 h-3.5 text-emerald-600" />
            Receive OTP / Records
          </button>

          {(focusedStatus || storeFilter !== 'all' || searchQuery) && (
            <button
              type="button"
              onClick={() => {
                setFocusedStatus(null);
                setStoreFilter('all');
                setSearchQuery('');
              }}
              className="h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Reset Filters
            </button>
          )}
        </section>

        {/* Main Workspace Split */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
          {/* Kanban Board */}
          <div className={`xl:col-span-7 ${mobileTab === 'orders' ? 'block' : 'hidden md:block'}`}>
            <div
              className={`flex md:grid ${
                focusedStatus ? 'md:grid-cols-1' : 'md:grid-cols-2 lg:grid-cols-3'
              } gap-3 overflow-x-auto md:overflow-visible snap-x snap-mandatory pb-2`}
            >
              {visibleColumns.map((col) => {
                const colOrders = groupedOrders[col.status];
                const totalForCol = counts[col.status] ?? colOrders.length;

                return (
                  <div
                    key={col.status}
                    className="min-w-[85vw] sm:min-w-[300px] md:min-w-0 snap-center rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-900/50 flex flex-col max-h-[600px]"
                  >
                    <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                      <h2 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {col.label}
                      </h2>
                      <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        {colOrders.length}
                        {col.status === 'delivered' && totalForCol > colOrders.length
                          ? ` / ${totalForCol}`
                          : ''}
                      </span>
                    </div>

                    <div className="p-2.5 space-y-2.5 overflow-y-auto kanban-scroll flex-1">
                      {colOrders.length === 0 ? (
                        <div className="py-8 text-center text-xs text-slate-400 dark:text-slate-500">
                          No matching orders
                        </div>
                      ) : (
                        colOrders.map((order) => (
                          <OrderCard
                            key={order.id}
                            order={order}
                            autoCancelSeconds={simState.autoCancelSeconds}
                            serverOffsetMs={serverOffsetMs}
                            busyOrderId={busyOrderId}
                            onAccept={(id) => void handleAcceptOrder(id)}
                            onCancel={(id) => void handleCancelOrder(id)}
                            onOpenDetail={setSelectedOrderId}
                            onLocateOrder={handleLocateOrder}
                            onReceiveOtp={(target) => {
                              setOtpTargetOrder(target);
                              setOtpModalOpen(true);
                            }}
                          />
                        ))
                      )}

                      {col.status === 'delivered' && totalForCol > colOrders.length && (
                        <button
                          type="button"
                          onClick={() => setDeliveredLimit((n) => n + 20)}
                          className="w-full py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          Show 20 more
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Live Map + Fleet Roster Strip + Activity Feed */}
          <div className="xl:col-span-5 space-y-4">
            <div className={`space-y-2.5 ${mobileTab === 'map' ? 'block' : 'hidden md:block'}`}>
              <div className="h-[460px]">
                <LiveMap
                  stores={stores}
                  riders={riders}
                  activeOrders={activeMapOrders}
                  selectedRiderId={selectedRiderId}
                  selectedStoreId={storeFilter !== 'all' ? Number(storeFilter) : null}
                  focusTarget={focusTarget}
                  onSelectRider={(id) => setSelectedRiderId(id)}
                  onClearRider={() => setSelectedRiderId(null)}
                  onSelectStore={(id) =>
                    setStoreFilter((curr) => (curr === String(id) ? 'all' : String(id)))
                  }
                />
              </div>

              {/* Interactive Fleet Quick-Select Strip */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2.5">
                <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 px-1 mb-2">
                  Live Fleet ({riders.filter((r) => r.isOnline).length}/{riders.length} online) — click a rider to inspect route
                </div>
                <div className="flex items-center gap-2 overflow-x-auto pb-1 kanban-scroll">
                  {riders.map((r) => {
                    const dotColor = !r.isOnline
                      ? 'bg-slate-400'
                      : r.activeOrders >= 2
                        ? 'bg-red-600'
                        : r.activeOrders === 1
                          ? 'bg-amber-500'
                          : 'bg-emerald-600';
                    const isSelected = selectedRiderId === r.id;

                    return (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => setSelectedRiderId(r.id)}
                        className={`shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs transition-colors cursor-pointer ${
                          isSelected
                            ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/30 text-slate-900 dark:text-slate-100 font-semibold'
                            : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <span className={`w-2 h-2 rounded-full ${dotColor}`} />
                        <span>{r.name.split(' ')[0]}</span>
                        <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                          {r.isOnline ? `${r.activeOrders}/2` : 'Off'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className={mobileTab === 'feed' ? 'block' : 'hidden md:block'}>
              <ActivityFeed
                items={activity}
                socketConnected={socketConnected}
                onSelectOrder={setSelectedOrderId}
              />
            </div>
          </div>
        </div>
      </main>

      {/* Mobile Bottom Navigation Bar */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-40 h-14 bg-white/95 dark:bg-slate-950/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 grid grid-cols-4 items-center">
        <button
          type="button"
          onClick={() => setMobileTab('orders')}
          className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium cursor-pointer ${
            mobileTab === 'orders'
              ? 'text-emerald-700 dark:text-emerald-400'
              : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          <ClipboardList className="w-4 h-4" />
          Orders
        </button>
        <button
          type="button"
          onClick={() => setMobileTab('map')}
          className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium cursor-pointer ${
            mobileTab === 'map'
              ? 'text-emerald-700 dark:text-emerald-400'
              : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          <MapPin className="w-4 h-4" />
          Map
        </button>
        <button
          type="button"
          onClick={() => setMobileTab('feed')}
          className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium cursor-pointer ${
            mobileTab === 'feed'
              ? 'text-emerald-700 dark:text-emerald-400'
              : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          <Activity className="w-4 h-4" />
          Feed
        </button>
        <Link
          to="/reports"
          className="min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-slate-500 dark:text-slate-400"
        >
          <BarChart3 className="w-4 h-4" />
          Reports
        </Link>
      </nav>

      {/* Modals & Drawers */}
      <CreateOrderModal
        open={createOpen}
        stores={stores}
        onClose={() => setCreateOpen(false)}
        onCreated={() => {
          showToast('info', 'New order placed.');
          void fetchOrdersAndRiders();
        }}
      />

      <ReceiveOtpModal
        open={otpModalOpen}
        initialOrder={otpTargetOrder}
        orders={orders}
        onClose={() => setOtpModalOpen(false)}
        onVerified={(orderId) => {
          showToast('info', `Order #${orderId} rider OTP verified & recorded.`);
          void fetchOrdersAndRiders();
        }}
      />

      <OrderDrawer
        orderId={selectedOrderId}
        onClose={() => setSelectedOrderId(null)}
        onOrderUpdated={() => void fetchOrdersAndRiders()}
      />

      <RiderDrawer
        riderId={selectedRiderId}
        onClose={() => setSelectedRiderId(null)}
        onOpenOrder={(id) => setSelectedOrderId(id)}
      />
    </div>
  );
}
