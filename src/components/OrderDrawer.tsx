import { CheckCircle2, HelpCircle, KeyRound, X } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { apiClient, getApiErrorMessage } from '../api/client.ts';
import type { OrderEventItem, OrderItem } from '../types/domain.ts';

interface OrderDrawerProps {
  orderId: number | null;
  onClose: () => void;
  onOrderUpdated?: () => void;
}

function formatDurationDelta(prevIso: string | null, currIso: string): string | null {
  if (!prevIso) return null;
  const sec = Math.max(0, Math.round((new Date(currIso).getTime() - new Date(prevIso).getTime()) / 1000));
  if (sec < 60) return `+${sec}s`;
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  return `+${min}m ${rem}s`;
}

function formatActorLabel(actor: string): string {
  if (actor.startsWith('admin:')) return 'Admin';
  if (actor === 'system:assign') return 'Auto-Assign Engine';
  if (actor === 'system:sim') return 'Simulation Engine';
  if (actor === 'system:autocancel') return 'Auto-Cancel Job';
  if (actor === 'system:rider_offline') return 'Offline Requeue';
  return actor;
}

export function OrderDrawer({ orderId, onClose, onOrderUpdated }: OrderDrawerProps) {
  const [order, setOrder] = useState<OrderItem | null>(null);
  const [events, setEvents] = useState<OrderEventItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showWhy, setShowWhy] = useState(false);

  const [otpInput, setOtpInput] = useState('');
  const [otpNote, setOtpNote] = useState('');
  const [otpSubmitting, setOtpSubmitting] = useState(false);
  const [otpError, setOtpError] = useState<string | null>(null);

  const loadOrderDetail = useCallback(async () => {
    if (!orderId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.get<{ order: OrderItem; events: OrderEventItem[] }>(
        `/orders/${orderId}`,
      );
      setOrder(res.data.order);
      setEvents(res.data.events);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to load order details.'));
    } finally {
      setLoading(false);
    }
  }, [orderId]);

  useEffect(() => {
    if (!orderId) return;
    setOtpInput('');
    setOtpNote('');
    setOtpError(null);
    void loadOrderDetail();
  }, [orderId, loadOrderDetail]);

  const handleVerifyOtp = async (e: FormEvent) => {
    e.preventDefault();
    if (!order) return;
    setOtpSubmitting(true);
    setOtpError(null);
    try {
      await apiClient.post(`/orders/${order.id}/receive-otp`, {
        otp: otpInput.trim(),
        note: otpNote.trim() || undefined,
      });
      setOtpInput('');
      setOtpNote('');
      await loadOrderDetail();
      onOrderUpdated?.();
    } catch (err) {
      setOtpError(getApiErrorMessage(err, 'OTP verification failed.'));
    } finally {
      setOtpSubmitting(false);
    }
  };

  if (!orderId) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end items-end md:items-stretch bg-black/40 backdrop-blur-xs">
      <div className="w-full md:w-[440px] max-h-[88vh] md:max-h-full bg-white dark:bg-slate-900 border-t md:border-t-0 md:border-l border-slate-200 dark:border-slate-800 rounded-t-3xl md:rounded-none flex flex-col overflow-hidden">
        <div className="w-10 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto mt-3 md:hidden" />

        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              Order #{orderId}
            </h2>
            {order && (
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {order.storeName} · ₹{order.amount.toFixed(2)} · {order.status.replace('_', ' ')}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close order drawer"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {loading && (
            <div className="text-sm text-slate-500 dark:text-slate-400">Loading order timeline...</div>
          )}

          {error && (
            <div className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 p-3 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {order && !loading && (
            <>
              {/* Coordinates & Customer */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-500 dark:text-slate-400">Customer</span>
                  <span className="font-medium text-slate-900 dark:text-slate-100">
                    {order.customerName}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500 dark:text-slate-400">Coordinates</span>
                  <span className="font-mono text-slate-700 dark:text-slate-300 tabular-nums">
                    {order.customerLat.toFixed(4)}, {order.customerLng.toFixed(4)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500 dark:text-slate-400">Assigned Rider</span>
                  <span className="font-medium text-slate-900 dark:text-slate-100">
                    {order.riderName ?? 'Unassigned'}
                  </span>
                </div>
                {order.etaSeconds != null && (
                  <div className="flex justify-between">
                    <span className="text-slate-500 dark:text-slate-400">Live ETA</span>
                    <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                      {Math.ceil(order.etaSeconds / 60)} min ({order.etaSeconds}s)
                    </span>
                  </div>
                )}
              </div>

              {/* Explainable Auto-Assign Reason */}
              {order.assignmentReason && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Auto-Assignment Decision
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowWhy((v) => !v)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                    >
                      <HelpCircle className="w-3.5 h-3.5" />
                      Why this rider?
                    </button>
                  </div>
                  <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                    {order.assignmentReason}
                  </p>
                  {showWhy && (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 pt-2 border-t border-slate-200 dark:border-slate-800">
                      Fairness scoring ranks online riders holding fewer than 2 active orders via:{' '}
                      <code className="font-mono">score = distanceKm + 0.5 × activeOrders + 0.02 × deliveredToday</code>.
                    </p>
                  )}
                </div>
              )}

              {/* Rider Handover OTP Record / Receive OTP Form */}
              {order.otpStatus && order.otpStatus !== 'none' && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                      <KeyRound className="w-3.5 h-3.5 text-emerald-600" />
                      Rider Handover OTP Record
                    </span>
                    <span
                      className={`text-[11px] font-semibold ${
                        order.otpStatus === 'verified'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-amber-700 dark:text-amber-400'
                      }`}
                    >
                      {order.otpStatus === 'verified' ? 'Verified & Recorded' : 'Awaiting Admin'}
                    </span>
                  </div>

                  {order.otpStatus === 'verified' ? (
                    <div className="space-y-1.5 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-slate-500 dark:text-slate-400">Verified Code</span>
                        <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400 tabular-nums flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          {order.deliveryOtp}
                        </span>
                      </div>
                      {order.otpVerifiedBy && (
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-slate-500 dark:text-slate-400">Received By</span>
                          <span className="text-slate-800 dark:text-slate-200 truncate">
                            {order.otpVerifiedBy}
                          </span>
                        </div>
                      )}
                      {order.otpVerifiedAt && (
                        <div className="flex items-center justify-between">
                          <span className="text-slate-500 dark:text-slate-400">Recorded At</span>
                          <span className="font-mono text-slate-700 dark:text-slate-300 tabular-nums">
                            {new Date(order.otpVerifiedAt).toLocaleString()}
                          </span>
                        </div>
                      )}
                      {order.otpRecordNote && (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 pt-1 border-t border-slate-100 dark:border-slate-800">
                          Note: {order.otpRecordNote}
                        </p>
                      )}
                    </div>
                  ) : (
                    <form onSubmit={handleVerifyOtp} className="space-y-2.5">
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Ask {order.riderName ?? 'the rider'} for their 6-digit handover OTP to
                        verify and keep an audit record.
                      </p>
                      {otpError && (
                        <div className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 p-2 text-[11px] text-red-700 dark:text-red-300">
                          {otpError}
                        </div>
                      )}
                      <div className="flex gap-2">
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength={6}
                          value={otpInput}
                          onChange={(e) =>
                            setOtpInput(e.target.value.replace(/\D/g, '').slice(0, 6))
                          }
                          placeholder="6-digit OTP"
                          className="flex-1 h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 font-mono text-xs tracking-widest text-slate-900 dark:text-slate-100 tabular-nums"
                          required
                        />
                        <button
                          type="submit"
                          disabled={otpSubmitting || otpInput.length !== 6}
                          className="px-3 h-9 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer shrink-0"
                        >
                          {otpSubmitting ? 'Saving...' : 'Receive OTP'}
                        </button>
                      </div>
                      <input
                        type="text"
                        maxLength={240}
                        value={otpNote}
                        onChange={(e) => setOtpNote(e.target.value)}
                        placeholder="Optional handover record note..."
                        className="w-full h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-[11px] text-slate-900 dark:text-slate-100"
                      />
                    </form>
                  )}
                </div>
              )}

              {/* Audit Trail Timeline */}
              <div>
                <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100 mb-3">
                  Audit Timeline
                </h3>
                <div className="space-y-4">
                  {events.map((ev, idx) => {
                    const prev = idx > 0 ? events[idx - 1]!.createdAt : null;
                    const delta = formatDurationDelta(prev, ev.createdAt);
                    const isSystem = ev.actor.startsWith('system:');

                    return (
                      <div key={ev.id} className="flex gap-3">
                        <div className="flex flex-col items-center">
                          <div
                            className={`w-2.5 h-2.5 rounded-full mt-1 ${
                              isSystem
                                ? 'bg-amber-500'
                                : 'bg-emerald-600'
                            }`}
                          />
                          {idx < events.length - 1 && (
                            <div className="w-px flex-1 bg-slate-200 dark:bg-slate-800 mt-1" />
                          )}
                        </div>
                        <div className="pb-2 flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 capitalize">
                              {ev.toStatus.replace('_', ' ')}
                            </span>
                            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                              {new Date(ev.createdAt).toLocaleTimeString()}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-x-2">
                            <span className={isSystem ? 'text-amber-700 dark:text-amber-400 font-medium' : ''}>
                              {formatActorLabel(ev.actor)}
                            </span>
                            {delta && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono tabular-nums">{delta} since prev</span>
                              </>
                            )}
                          </div>
                          {ev.note && (
                            <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 break-words">
                              {ev.note}
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
