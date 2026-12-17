import { X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { apiClient, getApiErrorMessage } from '../api/client.ts';
import type { StoreItem } from '../types/domain.ts';

interface CreateOrderModalProps {
  open: boolean;
  stores: StoreItem[];
  onClose: () => void;
  onCreated: () => void;
}

const AMOUNT_PRESETS = [250, 499, 850, 1250];

export function CreateOrderModal({ open, stores, onClose, onCreated }: CreateOrderModalProps) {
  const [storeId, setStoreId] = useState<string>('');
  const [customerName, setCustomerName] = useState('Aarav Kulkarni');
  const [customerLat, setCustomerLat] = useState('21.1578');
  const [customerLng, setCustomerLng] = useState('79.1022');
  const [amount, setAmount] = useState('450');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Sync default storeId cleanly whenever modal opens or stores list updates
  useEffect(() => {
    if (!open || stores.length === 0) return;
    const valid = stores.some((s) => String(s.id) === storeId);
    if (!valid) {
      const first = stores[0]!;
      setStoreId(String(first.id));
      setCustomerLat((first.lat + 0.012).toFixed(6));
      setCustomerLng((first.lng + 0.014).toFixed(6));
    }
    setError(null);
  }, [open, stores, storeId]);

  if (!open) return null;

  const handleStoreChange = (nextId: string) => {
    setStoreId(nextId);
    const chosen = stores.find((s) => String(s.id) === nextId);
    if (chosen) {
      const dLat = (Math.random() - 0.5) * 0.028;
      const dLng = (Math.random() - 0.5) * 0.028;
      setCustomerLat((chosen.lat + dLat).toFixed(6));
      setCustomerLng((chosen.lng + dLng).toFixed(6));
    }
  };

  const handlePickNearStore = () => {
    const chosen = stores.find((s) => String(s.id) === storeId) ?? stores[0];
    if (!chosen) return;
    const dLat = (Math.random() - 0.5) * 0.03;
    const dLng = (Math.random() - 0.5) * 0.03;
    setCustomerLat((chosen.lat + dLat).toFixed(6));
    setCustomerLng((chosen.lng + dLng).toFixed(6));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);

    try {
      await apiClient.post('/orders', {
        storeId: Number(storeId),
        customerName: customerName.trim() || undefined,
        customerLat: Number(customerLat),
        customerLng: Number(customerLng),
        amount: Number(amount),
      });
      onCreated();
      onClose();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Validation failed.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h2 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
            Create New Order
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {error && (
            <div className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3 py-2.5 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Store
            </label>
            <select
              value={storeId}
              onChange={(e) => handleStoreChange(e.target.value)}
              className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
            >
              {stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Customer Name
            </label>
            <input
              type="text"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
              placeholder="Customer name"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Customer Coordinates (Lat / Lng)
              </label>
              <button
                type="button"
                onClick={handlePickNearStore}
                className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
              >
                Randomize near store
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <input
                type="number"
                step="any"
                value={customerLat}
                onChange={(e) => setCustomerLat(e.target.value)}
                className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-sm text-slate-900 dark:text-slate-100"
                placeholder="Latitude"
              />
              <input
                type="number"
                step="any"
                value={customerLng}
                onChange={(e) => setCustomerLng(e.target.value)}
                className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-sm text-slate-900 dark:text-slate-100"
                placeholder="Longitude"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Order Amount (₹)
              </label>
              <div className="flex items-center gap-1.5">
                {AMOUNT_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setAmount(String(preset))}
                    className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-mono text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    ₹{preset}
                  </button>
                ))}
              </div>
            </div>
            <input
              type="number"
              step="any"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-sm text-slate-900 dark:text-slate-100"
              placeholder="450"
            />
          </div>

          <div className="pt-2 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[40px] px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
            >
              {submitting ? 'Creating...' : 'Create Order'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
