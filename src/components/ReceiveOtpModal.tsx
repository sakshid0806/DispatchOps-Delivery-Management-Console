import { CheckCircle2, KeyRound, Search, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { apiClient, getApiErrorMessage } from '../api/client.ts';
import type { OrderItem, OtpRecordItem } from '../types/domain.ts';

interface ReceiveOtpModalProps {
  open: boolean;
  initialOrder: OrderItem | null;
  orders: OrderItem[];
  onClose: () => void;
  onVerified: (orderId: number) => void;
}

export function ReceiveOtpModal({
  open,
  initialOrder,
  orders,
  onClose,
  onVerified,
}: ReceiveOtpModalProps) {
  const [tab, setTab] = useState<'receive' | 'ledger'>('receive');
  const [selectedOrderId, setSelectedOrderId] = useState<string>('');
  const [otpInput, setOtpInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [records, setRecords] = useState<OtpRecordItem[]>([]);
  const [loadingRecords, setLoadingRecords] = useState(false);
  const [ledgerFilter, setLedgerFilter] = useState<'all' | 'pending' | 'verified'>('all');
  const [ledgerSearch, setLedgerSearch] = useState('');

  const pendingOrders = useMemo(
    () =>
      orders.filter(
        (o) =>
          (o.status === 'rider_assigned' || o.status === 'picked_up' || o.status === 'delivered') &&
          o.otpStatus === 'pending',
      ),
    [orders],
  );

  const loadRecords = useCallback(async () => {
    setLoadingRecords(true);
    try {
      const res = await apiClient.get<{ records: OtpRecordItem[] }>('/orders/otp-records');
      setRecords(res.data.records);
    } catch {
      // Non-blocking
    } finally {
      setLoadingRecords(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setSuccessMsg(null);
    setOtpInput('');
    setNoteInput('');

    if (initialOrder) {
      setSelectedOrderId(String(initialOrder.id));
      setTab('receive');
    } else if (pendingOrders.length > 0) {
      setSelectedOrderId(String(pendingOrders[0]!.id));
    } else {
      setSelectedOrderId('');
    }
    void loadRecords();
  }, [open, initialOrder, pendingOrders, loadRecords]);

  const filteredRecords = useMemo(() => {
    const q = ledgerSearch.trim().toLowerCase();
    return records.filter((r) => {
      if (ledgerFilter !== 'all' && r.otpStatus !== ledgerFilter) return false;
      if (!q) return true;
      return (
        String(r.orderId).includes(q) ||
        r.storeName.toLowerCase().includes(q) ||
        r.customerName.toLowerCase().includes(q) ||
        (r.riderName?.toLowerCase().includes(q) ?? false) ||
        (r.verifiedOtp?.includes(q) ?? false)
      );
    });
  }, [records, ledgerFilter, ledgerSearch]);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const orderId = Number(selectedOrderId);
    if (!Number.isInteger(orderId) || orderId <= 0) {
      setError('Select an assigned order first.');
      return;
    }

    setSubmitting(true);
    setError(null);
    setSuccessMsg(null);

    try {
      await apiClient.post(`/orders/${orderId}/receive-otp`, {
        otp: otpInput.trim(),
        note: noteInput.trim() || undefined,
      });
      setSuccessMsg(`Order #${orderId} OTP verified and saved to audit record.`);
      setOtpInput('');
      setNoteInput('');
      onVerified(orderId);
      await loadRecords();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to verify rider OTP.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-emerald-600" />
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
              Rider Handover OTP & Records
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close OTP dialog"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 pt-3">
          <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => setTab('receive')}
              className={`flex-1 py-2 min-h-[38px] rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                tab === 'receive'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Receive Rider OTP
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('ledger');
                void loadRecords();
              }}
              className={`flex-1 py-2 min-h-[38px] rounded-lg text-xs font-semibold transition-colors cursor-pointer tabular-nums ${
                tab === 'ledger'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Recorded Ledger ({records.filter((r) => r.otpStatus === 'verified').length})
            </button>
          </div>
        </div>

        {tab === 'receive' ? (
          <form onSubmit={handleSubmit} className="p-5 space-y-4">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Enter the 6-digit OTP provided by the assigned rider to confirm handover and record it
              permanently in the order audit log.
            </p>

            {error && (
              <div className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 p-3 text-xs text-red-700 dark:text-red-300">
                {error}
              </div>
            )}

            {successMsg && (
              <div className="rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/30 p-3 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{successMsg}</span>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Order Awaiting OTP Record
              </label>
              <select
                value={selectedOrderId}
                onChange={(e) => setSelectedOrderId(e.target.value)}
                className="w-full h-11 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs text-slate-900 dark:text-slate-100"
                required
              >
                <option value="">Select assigned order...</option>
                {initialOrder && !pendingOrders.some((o) => o.id === initialOrder.id) && (
                  <option value={String(initialOrder.id)}>
                    #{initialOrder.id} · {initialOrder.riderName ?? 'Rider'} · {initialOrder.storeName}
                  </option>
                )}
                {pendingOrders.map((o) => (
                  <option key={o.id} value={String(o.id)}>
                    #{o.id} · {o.riderName ?? 'Rider'} · {o.storeName} ({o.status.replace('_', ' ')})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                6-Digit OTP from Rider
              </label>
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={otpInput}
                onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="e.g. 482910"
                className="w-full h-11 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 font-mono text-base tracking-[0.2em] text-slate-900 dark:text-slate-100 tabular-nums"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Record Note (optional)
              </label>
              <input
                type="text"
                maxLength={240}
                value={noteInput}
                onChange={(e) => setNoteInput(e.target.value)}
                placeholder="e.g. Confirmed verbally at store dispatch"
                className="w-full h-11 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer"
              >
                Close
              </button>
              <button
                type="submit"
                disabled={submitting || otpInput.length !== 6 || !selectedOrderId}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold transition-colors cursor-pointer"
              >
                {submitting ? 'Verifying...' : 'Verify & Record OTP'}
              </button>
            </div>
          </form>
        ) : (
          <div className="p-5 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[180px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={ledgerSearch}
                  onChange={(e) => setLedgerSearch(e.target.value)}
                  placeholder="Search #ID, rider, or verified OTP..."
                  className="w-full h-9 pl-8 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800">
                {(['all', 'pending', 'verified'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setLedgerFilter(f)}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium capitalize cursor-pointer ${
                      ledgerFilter === f
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>
            </div>

            <div className="max-h-[340px] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl kanban-scroll">
              {loadingRecords ? (
                <div className="p-6 text-center text-xs text-slate-500">Loading OTP records...</div>
              ) : filteredRecords.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  No matching OTP handover records.
                </div>
              ) : (
                filteredRecords.map((rec) => (
                  <div
                    key={rec.orderId}
                    className="p-3 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 dark:text-slate-100 truncate tabular-nums">
                        Order #{rec.orderId} · {rec.riderName ?? 'Unassigned'}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {rec.storeName} · {rec.status.replace('_', ' ')}
                        {rec.otpVerifiedAt &&
                          ` · Verified ${new Date(rec.otpVerifiedAt).toLocaleTimeString()}`}
                      </div>
                      {rec.otpRecordNote && (
                        <div className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 truncate">
                          {rec.otpRecordNote}
                        </div>
                      )}
                    </div>

                    {rec.otpStatus === 'verified' ? (
                      <div className="text-right shrink-0">
                        <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                          {rec.verifiedOtp}
                        </span>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400">
                          Recorded
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedOrderId(String(rec.orderId));
                          setTab('receive');
                        }}
                        className="px-2.5 py-1.5 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 text-[11px] font-semibold shrink-0 cursor-pointer"
                      >
                        Enter OTP
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
