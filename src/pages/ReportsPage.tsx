import { useEffect, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiClient, getApiErrorMessage } from '../api/client.ts';
import { TopNav } from '../components/TopNav.tsx';
import type { ReportsOverview } from '../types/domain.ts';

export function ReportsPage() {
  const [data, setData] = useState<ReportsOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function load() {
      setLoading(true);
      try {
        const res = await apiClient.get<ReportsOverview>('/reports/overview');
        setData(res.data);
      } catch (err) {
        setError(getApiErrorMessage(err, 'Failed to load analytics report.'));
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, []);

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 pb-12">
      <TopNav />

      <main className="max-w-7xl mx-auto px-4 sm:px-6 pt-6 space-y-6">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-slate-100">
            Operations Performance Reports
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            PostgreSQL aggregated metrics across fleet deliveries, hourly demand, and cancellation rates.
          </p>
        </div>

        {loading && (
          <div className="text-sm text-slate-500 dark:text-slate-400">Loading analytics...</div>
        )}

        {error && (
          <div className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 p-4 text-xs text-red-700 dark:text-red-300">
            {error}
          </div>
        )}

        {data && (
          <>
            {/* KPI Summary Cards */}
            <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Average Delivery Time
                </div>
                <div className="mt-2 font-mono text-3xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                  {data.avgDeliveryMinutes} <span className="text-sm font-normal">min</span>
                </div>
                <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Placed to delivered
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Total Orders
                </div>
                <div className="mt-2 font-mono text-3xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                  {data.totalOrders}
                </div>
                <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {data.deliveredOrders} delivered · {data.activeOrders} in flight
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Cancellation Rate
                </div>
                <div className="mt-2 font-mono text-3xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                  {data.cancelRatePercent}%
                </div>
                <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {data.cancelledOrders} total cancelled
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Cancellation Split
                </div>
                <div className="mt-2 font-mono text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                  {data.cancelSplit.admin} Admin / {data.cancelSplit.autoTimeout} Timeout
                </div>
                <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Manual vs auto-cancel
                </div>
              </div>
            </section>

            {/* Charts */}
            <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                <h2 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100 mb-4">
                  Orders Per Rider
                </h2>
                <div className="h-[300px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={data.ordersPerRider}
                      margin={{ top: 8, right: 12, left: -16, bottom: 24 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" opacity={0.2} />
                      <XAxis
                        dataKey="name"
                        tick={{ fontSize: 11, fill: '#64748b' }}
                        tickFormatter={(val: string) => val.split(' ')[0] ?? val}
                      />
                      <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#0f172a',
                          border: '1px solid #1e293b',
                          borderRadius: '8px',
                          color: '#f8fafc',
                          fontSize: '12px',
                        }}
                      />
                      <Bar dataKey="delivered" name="Delivered" fill="#16a34a" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="active" name="Active" fill="#d97706" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                <h2 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100 mb-4">
                  Orders Per Hour (Last 24h)
                </h2>
                <div className="h-[300px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart
                      data={data.ordersPerHour}
                      margin={{ top: 8, right: 12, left: -16, bottom: 24 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" opacity={0.2} />
                      <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} interval={3} />
                      <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#0f172a',
                          border: '1px solid #1e293b',
                          borderRadius: '8px',
                          color: '#f8fafc',
                          fontSize: '12px',
                        }}
                      />
                      <Area
                        type="monotone"
                        dataKey="total"
                        name="Total Orders"
                        stroke="#16a34a"
                        fill="#16a34a"
                        fillOpacity={0.18}
                        strokeWidth={2}
                      />
                      <Area
                        type="monotone"
                        dataKey="cancelled"
                        name="Cancelled"
                        stroke="#dc2626"
                        fill="#dc2626"
                        fillOpacity={0.12}
                        strokeWidth={2}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
