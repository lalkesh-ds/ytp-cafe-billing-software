import { useCallback, useEffect, useState } from 'react';
import {
  MessageCircle,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import type { Order, OrderStatus } from '../../shared/types';
import { AddItemsModal } from '../components/AddItemsModal';
import { UpiQrModal } from '../components/UpiQrModal';
import { shareOrderOnWhatsApp } from '../lib/whatsappLauncher';
import { apiRequest } from '../lib/api';
import { formatCurrency, formatDateTime } from '../lib/format';
import { useAuthStore } from '../store/authStore';

export function OrdersPage() {
  const { token, user, settings } = useAuthStore();
  const isAdmin = user?.role === 'admin';
  const currency =
    settings?.currencySymbol === 'Rs.' ? '₹' : (settings?.currencySymbol ?? '₹');

  const [orders, setOrders] = useState<Order[]>([]);
  const [statusFilter, setStatusFilter] = useState<OrderStatus | ''>('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [printingKey, setPrintingKey] = useState<string | null>(null);
  const [upiQrOrder, setUpiQrOrder] = useState<Order | null>(null);
  const [addItemsOrder, setAddItemsOrder] = useState<Order | null>(null);

  const loadOrders = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (statusFilter) params.set('status', statusFilter);
      if (search.trim()) params.set('search', search.trim());
      const rows = await apiRequest<Order[]>(
        `/api/orders?${params.toString()}`,
        { token }
      );
      setOrders(rows);
    } finally {
      setLoading(false);
    }
  }, [token, statusFilter, search]);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  const handleDirectPrint = async (order: Order, kind: 'kot' | 'receipt') => {
    if (!token) return;
    const key = `${order.id}-${kind}`;
    setPrintingKey(key);
    setFeedback(null);
    const endpoint =
      kind === 'kot'
        ? `/api/orders/${order.id}/print-kot`
        : `/api/orders/${order.id}/print-receipt`;
    try {
      await apiRequest<{ success: boolean; bytesWritten: number }>(endpoint, {
        method: 'POST',
        token,
      });
      setFeedback({
        type: 'success',
        text: `${kind === 'kot' ? 'KOT' : 'Customer Bill'} printed for ${order.orderNumber}!`,
      });
      await loadOrders();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Print failed',
      });
    } finally {
      setPrintingKey(null);
    }
  };

  const handleOrderAction = async (
    order: Order,
    action: 'cancel' | 'refund'
  ) => {
    if (!token) return;
    setFeedback(null);
    try {
      await apiRequest<Order>(`/api/orders/${order.id}/${action}`, {
        method: 'POST',
        token,
        body: { reason: `${action} from Orders screen` },
      });
      setFeedback({
        type: 'success',
        text: `Order ${order.orderNumber} ${action === 'cancel' ? 'cancelled' : 'refunded & stock restored'}.`,
      });
      await loadOrders();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Action failed',
      });
    }
  };

  const handleDeleteOrder = async (order: Order) => {
    if (!token) return;
    const ok = window.confirm(
      `Delete order ${order.orderNumber} permanently?${
        order.inventoryDeducted ? ' Stock will be restored automatically.' : ''
      }`
    );
    if (!ok) return;

    setFeedback(null);
    try {
      await apiRequest<{ ok: boolean }>(`/api/orders/${order.id}`, {
        method: 'DELETE',
        token,
      });
      setFeedback({
        type: 'success',
        text: `Order ${order.orderNumber} deleted.`,
      });
      await loadOrders();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Delete failed',
      });
    }
  };

  const getStatusBadgeClass = (status: OrderStatus) => {
    switch (status) {
      case 'completed':
        return 'bg-emerald-100 text-emerald-800';
      case 'pending_payment':
        return 'bg-amber-100 text-amber-800';
      case 'cancelled':
        return 'bg-red-100 text-red-700';
      case 'refunded':
        return 'bg-purple-100 text-purple-800';
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-espresso-950">
            Orders & KOT History
          </h2>
          <p className="text-sm text-espresso-700">
            Every order displayed as a card with items, quantities, total, and one-click Print KOT / Print Bill
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadOrders()}
          className="inline-flex items-center gap-2 rounded-xl border border-crema-200 bg-white px-4 py-2 text-sm font-semibold text-espresso-900 shadow-sm hover:bg-crema-100"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-3">
        <div className="relative flex-1 min-w-[240px]">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-espresso-700/60" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by Order ID, customer name or mobile..."
            className="w-full rounded-xl border border-crema-200 bg-white py-2.5 pl-10 pr-4 text-sm outline-none focus:border-amber-600"
          />
        </div>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as OrderStatus | '')}
          className="rounded-xl border border-crema-200 bg-white px-3.5 py-2.5 text-sm"
        >
          <option value="">All Statuses</option>
          <option value="completed">Completed</option>
          <option value="pending_payment">Pending Payment</option>
          <option value="cancelled">Cancelled</option>
          <option value="refunded">Refunded</option>
        </select>
      </div>

      {feedback && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-sm font-medium ${
            feedback.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-700'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Order Cards Grid */}
      {orders.length === 0 ? (
        <div className="rounded-2xl border border-crema-200 bg-white p-10 text-center text-sm text-espresso-700 shadow-sm">
          No orders found.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {orders.map((order) => {
            const kotBusy = printingKey === `${order.id}-kot`;
            const billBusy = printingKey === `${order.id}-receipt`;

            return (
              <div
                key={order.id}
                className="flex flex-col rounded-2xl border border-crema-200 bg-white p-4 shadow-sm transition hover:border-amber-400"
              >
                {/* Card Header */}
                <div className="flex items-start justify-between gap-2 border-b border-crema-100 pb-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-bold text-espresso-950">
                        {order.orderNumber}
                      </h3>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${getStatusBadgeClass(
                          order.status
                        )}`}
                      >
                        {order.status.replace('_', ' ')}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-espresso-700">
                      <span className="font-semibold capitalize">
                        {order.orderType.replace('_', '-')}
                      </span>{' '}
                      • {order.customerNameSnapshot ?? 'Walk-in'} •{' '}
                      {formatDateTime(order.createdAt)}
                    </p>
                  </div>

                  <span className="rounded-lg bg-crema-100 px-2 py-1 text-[10px] font-bold uppercase text-espresso-800">
                    {order.paymentMethod}
                  </span>
                </div>

                {/* Items List (Names + Qty + Amount) */}
                <div className="my-3 flex-1 space-y-1.5">
                  {(order.items ?? []).map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-2 rounded-lg bg-crema-50 px-2.5 py-1.5 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="inline-flex h-5 min-w-[24px] shrink-0 items-center justify-center rounded bg-espresso-900 px-1 text-[11px] font-bold text-white">
                          {item.quantity}x
                        </span>
                        <span className="truncate font-semibold text-espresso-950">
                          {item.productNameSnapshot}
                        </span>
                      </div>
                      <span className="shrink-0 font-medium text-espresso-800">
                        {formatCurrency(item.lineTotalPaise, currency)}
                      </span>
                    </div>
                  ))}
                </div>

                {/* Totals */}
                <div className="flex items-center justify-between border-t border-crema-200 pt-2.5">
                  <div className="text-[11px] text-espresso-700">
                    KOT: <strong>{order.kotPrintedCount}</strong> • Bill:{' '}
                    <strong>{order.receiptPrintedCount}</strong>
                    {order.discountPaise > 0 && (
                      <span className="ml-2 text-emerald-700">
                        Disc: -{formatCurrency(order.discountPaise, currency)}
                      </span>
                    )}
                  </div>
                  <div className="text-right">
                    <span className="block text-[10px] uppercase tracking-wide text-espresso-700/70">
                      Total
                    </span>
                    <span className="text-lg font-bold text-espresso-950">
                      {formatCurrency(order.grandTotalPaise, currency)}
                    </span>
                  </div>
                </div>

                {/* Direct Action Buttons */}
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={kotBusy}
                    onClick={() => void handleDirectPrint(order, 'kot')}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-espresso-900 px-3 py-2 text-xs font-semibold text-white hover:bg-espresso-800 disabled:opacity-60"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    {kotBusy ? 'Printing...' : 'Print KOT'}
                  </button>

                  <button
                    type="button"
                    disabled={billBusy || order.paymentStatus !== 'paid'}
                    onClick={() => void handleDirectPrint(order, 'receipt')}
                    title={
                      order.paymentStatus !== 'paid'
                        ? 'Bill prints after payment is verified'
                        : undefined
                    }
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-amber-600 px-3 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    {billBusy ? 'Printing...' : 'Print Bill'}
                  </button>
                </div>

                {/* Secondary Actions */}
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(order.status === 'completed' ||
                      order.status === 'pending_payment') && (
                      <button
                        type="button"
                        onClick={() => setAddItemsOrder(order)}
                        className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
                        title="Add more items to this order"
                      >
                        <Plus className="h-3 w-3" />
                        Add Items
                      </button>
                    )}
                    {order.paymentMethod === 'upi' &&
                      order.status === 'pending_payment' && (
                        <button
                          type="button"
                          onClick={() => setUpiQrOrder(order)}
                          className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
                        >
                          <QrCode className="h-3 w-3" />
                          UPI QR
                        </button>
                      )}
                    <button
                      type="button"
                      onClick={() =>
                        void shareOrderOnWhatsApp(order, settings, token).then(
                          () => void loadOrders()
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-lg bg-green-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-green-700"
                    >
                      <MessageCircle className="h-3 w-3" />
                      {order.whatsappSharedAt ? 'Resend' : 'WhatsApp'}
                    </button>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => void handleDeleteOrder(order)}
                        className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-100"
                        title="Delete order"
                      >
                        <Trash2 className="h-3 w-3" />
                        Delete
                      </button>
                    )}
                  </div>

                  <div>
                    {order.status === 'pending_payment' && (
                      <button
                        type="button"
                        onClick={() => void handleOrderAction(order, 'cancel')}
                        className="text-[11px] font-semibold text-red-700 hover:underline"
                      >
                        Cancel
                      </button>
                    )}
                    {isAdmin && order.status === 'completed' && (
                      <button
                        type="button"
                        onClick={() => void handleOrderAction(order, 'refund')}
                        className="text-[11px] font-semibold text-red-700 hover:underline"
                      >
                        Refund
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {upiQrOrder && (
        <UpiQrModal
          order={upiQrOrder}
          onClose={() => setUpiQrOrder(null)}
          onPaymentVerified={() => void loadOrders()}
        />
      )}

      {addItemsOrder && (
        <AddItemsModal
          order={addItemsOrder}
          onClose={() => setAddItemsOrder(null)}
          onAdded={(updated) => {
            setFeedback({
              type: 'success',
              text: `Items added to ${updated.orderNumber}! New total: ${formatCurrency(
                updated.grandTotalPaise,
                currency
              )}`,
            });
            void loadOrders();
          }}
        />
      )}
    </div>
  );
}
