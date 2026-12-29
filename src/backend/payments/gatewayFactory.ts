import type { SqliteDatabase } from '../db/connection';
import type { PaymentGatewayProvider } from '../../shared/types';
import { getSettings } from '../repositories/settingsRepo';
import { CashfreeGateway } from './cashfreeGateway';
import type { IPaymentGateway } from './paymentGatewayInterface';
import { RazorpayGateway } from './razorpayGateway';

export function resolveActiveGateway(
  db: SqliteDatabase,
  providerOverride?: PaymentGatewayProvider
): IPaymentGateway | null {
  const settings = getSettings(db);
  const provider =
    providerOverride ??
    ((process.env.PAYMENT_GATEWAY_PROVIDER as PaymentGatewayProvider | undefined) ||
      settings.paymentGatewayProvider);

  if (provider === 'razorpay') {
    return new RazorpayGateway({
      keyId: process.env.PAYMENT_GATEWAY_KEY_ID ?? '',
      keySecret: process.env.PAYMENT_GATEWAY_KEY_SECRET ?? '',
      webhookSecret: process.env.PAYMENT_GATEWAY_WEBHOOK_SECRET ?? '',
    });
  }

  if (provider === 'cashfree') {
    return new CashfreeGateway({
      appId: process.env.PAYMENT_GATEWAY_KEY_ID ?? '',
      secretKey: process.env.PAYMENT_GATEWAY_KEY_SECRET ?? '',
      webhookSecret: process.env.PAYMENT_GATEWAY_WEBHOOK_SECRET ?? '',
      sandbox: process.env.PAYMENT_GATEWAY_SANDBOX === 'true',
    });
  }

  return null;
}
