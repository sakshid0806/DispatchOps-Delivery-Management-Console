import { KeyRound, MapPin } from 'lucide-react';
import { motion } from 'motion/react';
import { useEffect, useState } from 'react';
import type { OrderItem } from '../types/domain.ts';

interface OrderCardProps {
  order: OrderItem;
  autoCancelSeconds: number;
  serverOffsetMs: number;
  busyOrderId: number | null;
  onAccept: (orderId: number) => void;
  onCancel: (orderId: number) => void;
  onOpenDetail: (orderId: number) => void;
  onLocateOrder?: (order: OrderItem) => void;
  onReceiveOtp?: (order: OrderItem) => void;
}

function formatAge(createdAtIso: string, nowMs: number): string {
  const sec = Math.max(0, Math.floor((nowMs - new Date(createdAtIso).getTime()) / 1000));
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m`;
  const hr = Math.floor(min / 60);
  return `${hr}h ${min % 60}m`;
}

function formatEta(etaSeconds: number | null): string | null {
  if (etaSeconds == null) return null;
  if (etaSeconds < 60) return `ETA ${etaSeconds}s`;
  return `ETA ${Math.ceil(etaSeconds / 60)} min`;
}

export function OrderCard({
  order,
  autoCancelSeconds,
  serverOffsetMs,
  busyOrderId,
  onAccept,
  onCancel,
  onOpenDetail,
  onLocateOrder,
  onReceiveOtp,
}: OrderCardProps) {
  const [tickNow, setTickNow] = useState(() => Date.now() + serverOffsetMs);

  useEffect(() => {
    setTickNow(Date.now() + serverOffsetMs);
    if (order.status !== 'placed') return;

    const timer = setInterval(() => {
      setTickNow(Date.now() + serverOffsetMs);
    }, 1000);
    return () => clearInterval(timer);
  }, [order.status, serverOffsetMs]);

  const isBusy = busyOrderId === order.id;
  const ageLabel = formatAge(order.createdAt, tickNow);
  const etaLabel = formatEta(order.etaSeconds);

  let remainingSec = autoCancelSeconds;
  let progressPct = 100;
  if (order.status === 'placed') {
    const deadlineMs = new Date(order.createdAt).getTime() + autoCancelSeconds * 1000;
    remainingSec = Math.max(0, Math.ceil((deadlineMs - tickNow) / 1000));
    progressPct = Math.max(0, Math.min(100, (remainingSec / autoCancelSeconds) * 100));
  }

  const barColor =
    remainingSec <= 20
      ? 'bg-red-600'
      : remainingSec <= 60
        ? 'bg-amber-500'
        : 'bg-emerald-600';

  const isBreached =
    order.slaStatus === 'breached' &&
    order.status !== 'delivered' &&
    order.status !== 'cancelled';

  const canLocate =
    onLocateOrder && (order.status === 'rider_assigned' || order.status === 'picked_up');

  return (
    <motion.div
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
      onClick={() => onOpenDetail(order.id)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpenDetail(order.id);
        }
      }}
      className="group rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 text-left transition-colors hover:border-emerald-500/40 dark:hover:border-emerald-500/40 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
    >
      {/* Row 1: Order ID, Store, Amount */}
      <div className="flex items-baseline justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
            #{order.id}
          </span>
          <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
            ·
          </span>
          <span className="text-xs font-medium text-slate-700 dark:text-slate-300 truncate">
            {order.storeName}
          </span>
        </div>
        <span className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 tabular-nums shrink-0">
          ₹{order.amount.toFixed(0)}
        </span>
      </div>

      {/* Row 2: Unboxed Metadata */}
      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
        <span className="truncate max-w-[130px]">{order.customerName}</span>
        <span aria-hidden="true">·</span>
        <span className="tabular-nums">{ageLabel} ago</span>
        {order.riderName && (
          <>
            <span aria-hidden="true">·</span>
            <span className="text-slate-700 dark:text-slate-300 font-medium truncate max-w-[120px]">
              {order.riderName}
            </span>
          </>
        )}
        {etaLabel && (
          <>
            <span aria-hidden="true">·</span>
            <span className="font-mono text-emerald-700 dark:text-emerald-400 font-medium tabular-nums">
              {etaLabel}
            </span>
          </>
        )}
        {isBreached && (
          <>
            <span aria-hidden="true">·</span>
            <span className="font-semibold text-red-600 dark:text-red-400">SLA Late</span>
          </>
        )}
        {order.status === 'cancelled' && order.cancelReason === 'auto_timeout' && (
          <>
            <span aria-hidden="true">·</span>
            <span className="text-amber-700 dark:text-amber-400">Auto-timeout</span>
          </>
        )}
        {order.otpStatus === 'verified' && (
          <>
            <span aria-hidden="true">·</span>
            <span className="text-emerald-700 dark:text-emerald-400 font-medium">
              OTP Recorded
            </span>
          </>
        )}
        {order.otpStatus === 'pending' &&
          (order.status === 'rider_assigned' || order.status === 'picked_up') && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-amber-700 dark:text-amber-400 font-medium">OTP Pending</span>
            </>
          )}
      </div>

      {/* Auto-Cancel Countdown Bar for placed orders */}
      {order.status === 'placed' && (
        <div className="mt-2.5">
          <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 mb-1 tabular-nums">
            <span>Auto-cancel timer</span>
            <span
              className={`font-mono font-medium ${
                remainingSec === 0
                  ? 'text-red-600 dark:text-red-400'
                  : remainingSec <= 20
                    ? 'text-red-600 dark:text-red-400'
                    : remainingSec <= 60
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {remainingSec === 0
                ? 'Cancelling...'
                : remainingSec >= 60
                  ? `${Math.floor(remainingSec / 60)}m ${String(remainingSec % 60).padStart(2, '0')}s`
                  : `${remainingSec}s`}
            </span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              className={`h-full transition-all duration-500 ${barColor}`}
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>
      )}

      {/* Locate & Receive OTP actions on active orders */}
      {(canLocate || (onReceiveOtp && order.otpStatus === 'pending' && (order.status === 'rider_assigned' || order.status === 'picked_up'))) && (
        <div
          className="mt-2.5 flex flex-wrap items-center justify-end gap-1.5"
          onClick={(e) => e.stopPropagation()}
        >
          {onReceiveOtp &&
            order.otpStatus === 'pending' &&
            (order.status === 'rider_assigned' || order.status === 'picked_up') && (
              <button
                type="button"
                onClick={() => onReceiveOtp(order)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 hover:bg-amber-100 dark:hover:bg-amber-900/40 text-[11px] font-semibold text-amber-800 dark:text-amber-300 transition-colors cursor-pointer"
              >
                <KeyRound className="w-3 h-3" />
                Receive OTP
              </button>
            )}
          {canLocate && (
            <button
              type="button"
              onClick={() => onLocateOrder(order)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:border-emerald-500 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-emerald-700 dark:hover:text-emerald-400 transition-colors cursor-pointer"
            >
              <MapPin className="w-3 h-3" />
              Locate on Map
            </button>
          )}
        </div>
      )}

      {/* Action Buttons for placed / accepted */}
      {(order.status === 'placed' || order.status === 'accepted') && (
        <div className="mt-3 flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
          {order.status === 'placed' && (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => onAccept(order.id)}
              className="flex-1 min-h-[36px] px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              {isBusy ? 'Processing...' : 'Accept'}
            </button>
          )}
          <button
            type="button"
            disabled={isBusy}
            onClick={() => onCancel(order.id)}
            className="flex-1 min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-red-50 dark:hover:bg-red-950/30 hover:border-red-300 dark:hover:border-red-800 text-slate-700 dark:text-slate-300 hover:text-red-700 dark:hover:text-red-400 disabled:opacity-50 text-xs font-medium transition-colors cursor-pointer"
          >
            Cancel
          </button>
        </div>
      )}
    </motion.div>
  );
}
