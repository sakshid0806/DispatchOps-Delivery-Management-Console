import type { ActivityFeedItem } from '../types/domain.ts';

interface ActivityFeedProps {
  items: ActivityFeedItem[];
  socketConnected: boolean;
  onSelectOrder: (orderId: number) => void;
}

export function ActivityFeed({ items, socketConnected, onSelectOrder }: ActivityFeedProps) {
  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col h-full max-h-[380px]">
      <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
        <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
          Live Activity Feed
        </h3>
        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
          <span
            className={`w-2 h-2 rounded-full ${
              socketConnected ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'
            }`}
          />
          {socketConnected ? 'Socket.IO Live' : 'Polling Sync'}
        </span>
      </div>

      <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 kanban-scroll">
        {items.length === 0 ? (
          <div className="p-4 text-xs text-slate-500 dark:text-slate-400">
            Waiting for dispatch events...
          </div>
        ) : (
          items.map((item) => {
            const isSystem = item.actor.startsWith('system:');
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectOrder(item.orderId)}
                className="w-full px-4 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors flex items-baseline justify-between gap-3 cursor-pointer"
              >
                <span
                  className={`text-xs truncate ${
                    item.toStatus === 'cancelled'
                      ? 'text-red-700 dark:text-red-400'
                      : isSystem
                        ? 'text-slate-700 dark:text-slate-300'
                        : 'text-slate-900 dark:text-slate-100 font-medium'
                  }`}
                >
                  {item.message}
                </span>
                <span className="font-mono text-[11px] text-slate-400 dark:text-slate-500 tabular-nums shrink-0">
                  {new Date(item.createdAt).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  })}
                </span>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
