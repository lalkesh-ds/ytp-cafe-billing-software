import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  QrCode,
  RefreshCw,
  ShieldCheck,
  WifiOff,
  X,
} from 'lucide-react';
import type { Order } from '../../shared/types';
import { apiRequest } from '../lib/api';
import { formatCurrency } from '../lib/format';
import { useAuthStore } from '../store/authStore';

interface UpiQrModalProps {
  order: Order;
  onClose: () => void;
  onPaymentVerified: (updatedOrder: Order) => void;
}

interface CreateQrResponse {
  payment: {
    id: number;
    gatewayQrId: string | null;
    provider: string;
    status: string;
  };
  qrDataUrl: string;
  expiresAt?: string;
}

interface StatusResponse {
  status: 'pending' | 'paid' | 'failed';
  source?: string;
  order?: Order;
  error?: string;
  warning?: string;
}

export function UpiQrModal({
  order,
  onClose,
  onPaymentVerified,
}: UpiQrModalProps) {
  const { token, settings } = useAuthStore();
  const currency =
    settings?.currencySymbol === 'Rs.' ? '₹' : (settings?.currencySymbol ?? '₹');

  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);
  const [paymentId, setPaymentId] = useState<number | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [provider, setProvider] = useState<string | null>(null);
  const [status, setStatus] = useState<'pending' | 'paid' | 'failed'>('pending');
  const [source, setSource] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const up = () => setIsOnline(true);
    const down = () => setIsOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);

  useEffect(() => {
    if (!token) return;
    if (!navigator.onLine) {
      setLoading(false);
      setError('No internet connection. Cannot generate or verify online UPI QR while offline.');
      return;
    }

    setLoading(true);
    setError(null);
    apiRequest<CreateQrResponse>('/api/payments/upi/create-qr', {
      method: 'POST',
      token,
      body: { orderId: order.id },
    })
      .then((res) => {
        setPaymentId(res.payment.id);
        setQrDataUrl(res.qrDataUrl);
        setProvider(res.payment.provider);
      })
      .catch((err) => {
        setError(
          err instanceof Error ? err.message : 'Unable to create dynamic UPI QR'
        );
      })
      .finally(() => setLoading(false));
  }, [order.id, token]);

  const checkStatus = useCallback(async () => {
    if (!token || !paymentId || status === 'paid') return;
    if (!navigator.onLine) {
      setError('Offline — waiting for internet connection to verify payment.');
      return;
    }
    setChecking(true);
    try {
      const res = await apiRequest<StatusResponse>(
        `/api/payments/${paymentId}/status`,
        { token }
      );
      if (res.status === 'paid' && res.order) {
        setStatus('paid');
        setSource(res.source ?? 'verified');
        setError(null);
        onPaymentVerified(res.order);
      } else if (res.status === 'failed') {
        setStatus('failed');
      } else if (res.error) {
        setError(res.error);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Status check failed'
      );
    } finally {
      setChecking(false);
    }
  }, [token, paymentId, status, onPaymentVerified]);

  useEffect(() => {
    if (!paymentId || status !== 'pending' || !isOnline) return;
    const timer = window.setInterval(() => {
      void checkStatus();
    }, 3000);
    return () => window.clearInterval(timer);
  }, [paymentId, status, isOnline, checkStatus]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
        <div className="mb-4 flex items-center justify-between border-b border-crema-200 pb-3">
          <div className="flex items-center gap-2">
            <QrCode className="h-5 w-5 text-amber-700" />
            <div>
              <h3 className="text-base font-bold text-espresso-950">
                UPI Dynamic QR Payment
              </h3>
              <p className="text-xs text-espresso-700">
                Order {order.orderNumber}
                {provider ? ` • via ${provider.toUpperCase()}` : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-espresso-700 hover:bg-crema-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mb-4 rounded-xl bg-crema-50 p-3 text-center">
          <p className="text-xs font-semibold uppercase tracking-wide text-espresso-700">
            Exact Amount Payable
          </p>
          <p className="text-3xl font-bold text-espresso-950">
            {formatCurrency(order.grandTotalPaise, currency)}
          </p>
        </div>

        {!isOnline && (
          <div className="mb-3 flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">
            <WifiOff className="h-4 w-4 shrink-0" />
            Offline — UPI verification paused. Never accept screenshots.
          </div>
        )}

        {status === 'paid' ? (
          <div className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50 p-6 text-center">
            <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-600" />
            <h4 className="text-lg font-bold text-emerald-900">
              Payment Verified!
            </h4>
            <p className="text-xs text-emerald-800">
              Confirmed by server ({source === 'webhook' ? 'instant webhook' : 'gateway API'}). Inventory deducted and receipt auto-print triggered.
            </p>
            <button
              type="button"
              onClick={onClose}
              className="mt-2 rounded-xl bg-emerald-700 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-800"
            >
              Done
            </button>
          </div>
        ) : loading ? (
          <div className="flex h-64 flex-col items-center justify-center gap-2 text-sm text-espresso-700">
            <Loader2 className="h-7 w-7 animate-spin text-amber-600" />
            <span>Requesting dynamic QR from payment gateway...</span>
          </div>
        ) : error && !qrDataUrl ? (
          <div className="space-y-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <p>{error}</p>
            </div>
            <p className="text-xs text-red-700/90">
              You can keep this order pending or accept Cash instead from the counter.
            </p>
          </div>
        ) : (
          <div className="flex flex-col items-center space-y-3">
            {qrDataUrl && (
              <div className="rounded-xl border border-crema-200 bg-white p-3 shadow-sm">
                <img
                  src={qrDataUrl}
                  alt={`UPI QR for ${order.orderNumber}`}
                  className="h-56 w-56"
                />
              </div>
            )}

            <p className="text-center text-xs text-espresso-700">
              Scan with Google Pay, PhonePe, Paytm, or any UPI app.
            </p>

            <div
              className={`inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-semibold ${
                status === 'failed'
                  ? 'bg-red-100 text-red-800'
                  : 'bg-amber-100 text-amber-900'
              }`}
            >
              {status === 'failed' ? (
                <>
                  <AlertCircle className="h-3.5 w-3.5" />
                  Last payment attempt failed — customer can retry
                </>
              ) : (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Waiting for server-verified payment...
                </>
              )}
            </div>

            {error && (
              <p className="text-center text-xs text-red-700">{error}</p>
            )}

            <button
              type="button"
              disabled={checking || !isOnline}
              onClick={() => void checkStatus()}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-espresso-900 py-2.5 text-sm font-semibold text-white hover:bg-espresso-800 disabled:opacity-50"
            >
              <RefreshCw
                className={`h-4 w-4 ${checking ? 'animate-spin' : ''}`}
              />
              Check Status Now
            </button>
          </div>
        )}

        <div className="mt-4 flex items-center gap-2 border-t border-crema-100 pt-3 text-[11px] text-espresso-700/80">
          <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-700" />
          <span>
            Orders are marked PAID only after authenticated gateway verification — never from screenshots.
          </span>
        </div>
      </div>
    </div>
  );
}
