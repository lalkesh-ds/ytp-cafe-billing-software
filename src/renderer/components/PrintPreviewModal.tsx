import { useEffect, useState } from 'react';
import { Printer, X } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuthStore } from '../store/authStore';

interface PrintPreviewModalProps {
  orderId: number;
  orderNumber: string;
  paymentStatus: string;
  onClose: () => void;
  onPrinted?: () => void;
}

export function PrintPreviewModal({
  orderId,
  orderNumber,
  paymentStatus,
  onClose,
  onPrinted,
}: PrintPreviewModalProps) {
  const token = useAuthStore((s) => s.token);
  const [kotText, setKotText] = useState('');
  const [receiptText, setReceiptText] = useState('');
  const [loading, setLoading] = useState(true);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    setLoading(true);
    apiRequest<{ kotText: string; receiptText: string }>(
      `/api/orders/${orderId}/preview`,
      { token }
    )
      .then((res) => {
        setKotText(res.kotText);
        setReceiptText(res.receiptText);
      })
      .catch((err) => {
        setStatusMsg(
          err instanceof Error ? err.message : 'Failed to load preview'
        );
      })
      .finally(() => setLoading(false));
  }, [orderId, token]);

  const handlePrint = async (kind: 'kot' | 'receipt') => {
    if (!token) return;
    setStatusMsg(null);
    const endpoint =
      kind === 'kot'
        ? `/api/orders/${orderId}/print-kot`
        : `/api/orders/${orderId}/print-receipt`;
    try {
      const res = await apiRequest<{ success: boolean; bytesWritten: number }>(
        endpoint,
        { method: 'POST', token }
      );
      setStatusMsg(
        `${kind === 'kot' ? 'KOT' : 'Customer Receipt'} sent (${res.bytesWritten} bytes).`
      );
      onPrinted?.();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Print failed');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col rounded-2xl bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-crema-200 px-6 py-4">
          <div>
            <h3 className="text-lg font-bold text-espresso-950">
              Print Preview — {orderNumber}
            </h3>
            <p className="text-xs text-espresso-700">
              Independent KOT & Customer Receipt preview (80mm thermal layout)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-espresso-700 hover:bg-crema-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {statusMsg && (
          <div className="mx-6 mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-semibold text-amber-900">
            {statusMsg}
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-6">
          {loading ? (
            <p className="text-sm text-espresso-700">Generating preview...</p>
          ) : (
            <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
              <div className="flex flex-col rounded-xl border border-crema-200 bg-crema-50 p-4">
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wide text-espresso-800">
                    Kitchen Order Ticket (KOT)
                  </span>
                  <button
                    type="button"
                    onClick={() => void handlePrint('kot')}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-espresso-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-espresso-800"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    Print KOT
                  </button>
                </div>
                <pre className="overflow-x-auto rounded-lg bg-white p-3 font-mono text-[11px] leading-relaxed text-espresso-950 shadow-inner">
                  {kotText}
                </pre>
              </div>

              <div className="flex flex-col rounded-xl border border-crema-200 bg-crema-50 p-4">
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wide text-espresso-800">
                    Customer Receipt
                  </span>
                  <button
                    type="button"
                    disabled={paymentStatus !== 'paid'}
                    onClick={() => void handlePrint('receipt')}
                    title={
                      paymentStatus !== 'paid'
                        ? 'Payment must be verified before printing Customer Receipt'
                        : undefined
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    Print Receipt
                  </button>
                </div>
                <pre className="overflow-x-auto rounded-lg bg-white p-3 font-mono text-[11px] leading-relaxed text-espresso-950 shadow-inner">
                  {receiptText}
                </pre>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
