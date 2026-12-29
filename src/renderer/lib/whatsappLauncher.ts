import type { CafeSettings, Order } from '../../shared/types';
import {
  buildWhatsAppClickToChatUrl,
  formatWhatsAppReceiptMessage,
} from '../../shared/whatsapp';
import { apiRequest } from './api';

export async function shareOrderOnWhatsApp(
  order: Order,
  settings: CafeSettings | null,
  token: string | null
): Promise<Order | null> {
  const message = formatWhatsAppReceiptMessage(order, {
    cafeName: settings?.cafeName ?? 'YTP Cafe',
    gstEnabled: settings?.gstEnabled ?? false,
  });

  const url = buildWhatsAppClickToChatUrl(
    order.customerMobileSnapshot,
    message
  );

  if (window.ytpDesktop?.openWhatsAppUrl) {
    await window.ytpDesktop.openWhatsAppUrl(url);
  } else {
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  if (!token) return null;
  return apiRequest<Order>(`/api/orders/${order.id}/whatsapp-shared`, {
    method: 'POST',
    token,
  });
}
