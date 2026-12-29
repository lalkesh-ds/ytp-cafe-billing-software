import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  IndianRupee,
  RefreshCw,
  ShoppingBag,
  Users,
} from 'lucide-react';
import type { DashboardSummary } from '../../backend/repositories/dashboardRepo';
import { apiRequest } from '../lib/api';
import { formatCurrency, formatDateTime } from '../lib/format';
import { useAuthStore } from '../store/authStore';
import { RevenueBarChart } from '../components/RevenueBarChart';

export function DashboardPage() {
  const { token, settings } = useAuthStore();
  const [data, setData] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const currency = settings?.currencySymbol === 'Rs.' ? '₹' : (settings?.currencySymbol ?? '₹');

  const loadDashboard = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError(null);
    try {
      const summary = await apiRequest<DashboardSummary>(
        '/api/dashboard/summary',
        { token }
      );
      setData(summary);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to load dashboard'
      );
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  if (loading && !data) {
    return (
      <div className="flex h-64 items-center justify-center text-sm text-espresso-700">
        Loading live cafe metrics...
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-5 text-sm text-red-700">
        {error}
      </div>
    );
  }

  if (!data) return null;

  const kpis = [
    {
      label: "Today's Total Sales",
      value: formatCurrency(data.todaySalesPaise, currency),
      sub: 'Verified paid orders today',
      icon: IndianRupee,
      accent: 'bg-emerald-50 text-emerald-700',
    },
    {
      label: 'Total Orders Today',
      value: String(data.todayTotalOrders),
      sub: 'Excluding cancelled orders',
      icon: ShoppingBag,
      accent: 'bg-amber-50 text-amber-700',
    },
    {
      label: 'Paid Orders Today',
      value: String(data.todayPaidOrders),
      sub: 'Settled & completed',
      icon: CheckCircle2,
      accent: 'bg-blue-50 text-blue-700',
    },
    {
      label: 'Pending Payments',
      value: String(data.pendingPaymentsCount),
      sub: formatCurrency(data.pendingPaymentsPaise, currency),
      icon: Clock,
      accent: 'bg-orange-50 text-orange-700',
    },
    {
      label: 'Total Customers',
      value: String(data.totalCustomers),
      sub: 'Saved in local CRM',
      icon: Users,
      accent: 'bg-purple-50 text-purple-700',
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-espresso-950">Dashboard</h2>
          <p className="text-sm text-espresso-700">
            Live business overview directly from your local SQLite database
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadDashboard()}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-xl border border-crema-200 bg-white px-4 py-2 text-sm font-semibold text-espresso-900 shadow-sm hover:bg-crema-100 disabled:opacity-60"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {kpis.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <div
              key={kpi.label}
              className="rounded-xl border border-crema-200 bg-white p-4 shadow-sm"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-espresso-700/80">
                  {kpi.label}
                </span>
                <span className={`rounded-lg p-2 ${kpi.accent}`}>
                  <Icon className="h-4 w-4" />
                </span>
              </div>
              <p className="mt-2 text-2xl font-bold text-espresso-950">
                {kpi.value}
              </p>
              <p className="mt-1 text-xs text-espresso-700/70">{kpi.sub}</p>
            </div>
          );
        })}
      </div>

      {/* Revenue Charts */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <RevenueBarChart
          title="Daily Revenue (Last 14 Days)"
          subtitle="Completed & paid orders per day"
          data={data.dailyRevenue}
          currencySymbol={currency}
        />
        <RevenueBarChart
          title="Monthly Revenue (Last 6 Months)"
          subtitle="Completed & paid orders per month"
          data={data.monthlyRevenue}
          currencySymbol={currency}
        />
      </div>

      {/* Best Sellers & Low Stock */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-crema-200 bg-white p-5 shadow-sm">
          <h3 className="text-base font-semibold text-espresso-900">
            Best-Selling Products
          </h3>
          <p className="mb-4 text-xs text-espresso-700/80">
            Top items by units sold
          </p>

          {data.bestSellingProducts.length === 0 ? (
            <p className="rounded-lg bg-crema-50 p-4 text-sm text-espresso-700">
              No completed sales recorded yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-crema-200 text-xs uppercase text-espresso-700/70">
                    <th className="py-2">Product</th>
                    <th className="py-2 text-right">Qty Sold</th>
                    <th className="py-2 text-right">Revenue</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-crema-100">
                  {data.bestSellingProducts.map((item) => (
                    <tr key={item.productId}>
                      <td className="py-2.5 font-medium text-espresso-950">
                        {item.productName}
                      </td>
                      <td className="py-2.5 text-right text-espresso-800">
                        {item.totalQuantity}
                      </td>
                      <td className="py-2.5 text-right font-semibold text-espresso-950">
                        {formatCurrency(item.totalRevenuePaise, currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-crema-200 bg-white p-5 shadow-sm">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h3 className="text-base font-semibold text-espresso-900">
                Low-Stock Alerts
              </h3>
              <p className="text-xs text-espresso-700/80">
                Ingredients & packaged items at or below threshold
              </p>
            </div>
            <AlertTriangle className="h-5 w-5 text-amber-600" />
          </div>

          {data.lowStockItems.length === 0 ? (
            <p className="rounded-lg bg-emerald-50 p-4 text-sm font-medium text-emerald-700">
              All tracked ingredients and products are sufficiently stocked.
            </p>
          ) : (
            <div className="space-y-2.5">
              {data.lowStockItems.map((item) => (
                <div
                  key={`${item.itemType}-${item.id}`}
                  className="flex items-center justify-between rounded-lg border border-amber-200 bg-amber-50/70 px-3.5 py-2.5"
                >
                  <div>
                    <p className="text-sm font-semibold text-espresso-950">
                      {item.name}
                    </p>
                    <p className="text-xs capitalize text-espresso-700">
                      {item.itemType} • Alert at {item.threshold} {item.unit}
                    </p>
                  </div>
                  <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-bold text-amber-800">
                    {item.currentQty} {item.unit}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Recent Transactions */}
      <div className="rounded-xl border border-crema-200 bg-white p-5 shadow-sm">
        <h3 className="text-base font-semibold text-espresso-900">
          Recent Transactions
        </h3>
        <p className="mb-4 text-xs text-espresso-700/80">
          Latest 10 orders across all payment methods
        </p>

        {data.recentTransactions.length === 0 ? (
          <p className="rounded-lg bg-crema-50 p-4 text-sm text-espresso-700">
            No orders created yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-crema-200 text-xs uppercase text-espresso-700/70">
                  <th className="py-2">Order ID</th>
                  <th className="py-2">Type</th>
                  <th className="py-2">Customer</th>
                  <th className="py-2">Method</th>
                  <th className="py-2">Payment</th>
                  <th className="py-2 text-right">Amount</th>
                  <th className="py-2 text-right">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-crema-100">
                {data.recentTransactions.map((tx) => (
                  <tr key={tx.id}>
                    <td className="py-2.5 font-semibold text-espresso-950">
                      {tx.orderNumber}
                    </td>
                    <td className="py-2.5 capitalize text-espresso-800">
                      {tx.orderType.replace('_', '-')}
                    </td>
                    <td className="py-2.5 text-espresso-800">
                      {tx.customerName ?? 'Walk-in'}
                    </td>
                    <td className="py-2.5 uppercase text-espresso-800">
                      {tx.paymentMethod}
                    </td>
                    <td className="py-2.5">
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold capitalize ${
                          tx.paymentStatus === 'paid'
                            ? 'bg-emerald-100 text-emerald-800'
                            : tx.paymentStatus === 'pending'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-red-100 text-red-800'
                        }`}
                      >
                        {tx.paymentStatus}
                      </span>
                    </td>
                    <td className="py-2.5 text-right font-semibold text-espresso-950">
                      {formatCurrency(tx.grandTotalPaise, currency)}
                    </td>
                    <td className="py-2.5 text-right text-xs text-espresso-700">
                      {formatDateTime(tx.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
