import type { CafeSettings, Order } from './types';

function formatRupees(paise: number): string {
  return (paise / 100).toFixed(2);
}

export function formatWhatsAppReceiptMessage(
  order: Order,
  settings: Pick<CafeSettings, 'cafeName' | 'gstEnabled'>
): string {
  const customerName = order.customerNameSnapshot?.trim() || 'Guest';
  const lines = (order.items ?? [])
    .map(
      (item) =>
        `• ${item.productNameSnapshot} x ${item.quantity} = ₹${formatRupees(
          item.lineTotalPaise
        )}`
    )
    .join('\n');

  const parts: string[] = [
    `Hello ${customerName}!`,
    `Thank you for visiting *${settings.cafeName}*!`,
    '',
    `*Order ID:* ${order.orderNumber}`,
    `*Order Type:* ${order.orderType.replace('_', '-').toUpperCase()}`,
    '',
    '*Order Details:*',
    lines,
    '',
    `Subtotal: ₹${formatRupees(order.subtotalPaise)}`,
  ];

  if (order.discountPaise > 0) {
    parts.push(`Discount: -₹${formatRupees(order.discountPaise)}`);
  }
  if (settings.gstEnabled && order.taxPaise > 0) {
    parts.push(`GST (CGST + SGST): ₹${formatRupees(order.taxPaise)}`);
  }

  parts.push(
    `*Total Amount:* ₹${formatRupees(order.grandTotalPaise)}`,
    `*Payment:* ${order.paymentMethod.toUpperCase()} (${order.paymentStatus.toUpperCase()})`,
    '',
    'Thank you for choosing us! We look forward to serving you again.'
  );

  return parts.join('\n');
}

export function normalizeIndianWhatsAppNumber(
  mobile?: string | null
): string | null {
  if (!mobile) return null;
  const digits = mobile.replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 12 && digits.startsWith('91')) return digits;
  if (digits.length >= 10 && digits.length <= 15) return digits;
  return null;
}

export function buildWhatsAppClickToChatUrl(
  mobile: string | null | undefined,
  message: string
): string {
  const normalized = normalizeIndianWhatsAppNumber(mobile);
  const encoded = encodeURIComponent(message);
  return normalized
    ? `https://wa.me/${normalized}?text=${encoded}`
    : `https://wa.me/?text=${encoded}`;
}
