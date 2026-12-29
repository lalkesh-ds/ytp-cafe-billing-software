import crypto from 'node:crypto';
import {
  maskUpiVpa,
  type CreateDynamicQrRequest,
  type CreateDynamicQrResponse,
  type IPaymentGateway,
  type PaymentStatusResult,
  type VerifiedWebhookEvent,
} from './paymentGatewayInterface';

export interface CashfreeConfig {
  appId: string;
  secretKey: string;
  webhookSecret?: string;
  sandbox?: boolean;
}

/**
 * Cashfree PG Dynamic UPI QR adapter.
 * Uses authenticated server-side API calls and HMAC-SHA256 webhook verification.
 */
export class CashfreeGateway implements IPaymentGateway {
  readonly provider = 'cashfree' as const;
  private readonly baseUrl: string;

  constructor(private readonly config: CashfreeConfig) {
    this.baseUrl = config.sandbox
      ? 'https://sandbox.cashfree.com/pg'
      : 'https://api.cashfree.com/pg';
  }

  isConfigured(): boolean {
    return Boolean(this.config.appId && this.config.secretKey);
  }

  private getHeaders(): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      'x-api-version': '2023-08-01',
      'x-client-id': this.config.appId,
      'x-client-secret': this.config.secretKey,
    };
  }

  async createDynamicQr(
    request: CreateDynamicQrRequest
  ): Promise<CreateDynamicQrResponse> {
    if (!this.isConfigured()) {
      throw new Error('Cashfree credentials are not configured');
    }

    const expiresAt = new Date(
      Date.now() + (request.expiresInSeconds ?? 600) * 1000
    ).toISOString();

    const orderRes = await fetch(`${this.baseUrl}/orders`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({
        order_id: request.orderNumber,
        order_amount: Number((request.amountPaise / 100).toFixed(2)),
        order_currency: 'INR',
        customer_details: {
          customer_id: `cust_${request.orderId}`,
          customer_name: request.customerName || 'Walk-in Guest',
          customer_phone: request.customerMobile || '9999999999',
        },
        order_meta: {
          payment_methods: 'upi',
        },
        order_expiry_time: expiresAt,
      }),
    });

    const orderData = (await orderRes.json().catch(() => ({}))) as {
      cf_order_id?: string;
      order_id?: string;
      payment_session_id?: string;
      message?: string;
    };

    if (!orderRes.ok || !orderData.payment_session_id) {
      throw new Error(
        orderData.message ?? `Cashfree order creation failed (${orderRes.status})`
      );
    }

    const sessionRes = await fetch(`${this.baseUrl}/orders/sessions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-version': '2023-08-01',
      },
      body: JSON.stringify({
        payment_session_id: orderData.payment_session_id,
        payment_method: {
          upi: {
            channel: 'qrcode',
          },
        },
      }),
    });

    const sessionData = (await sessionRes.json().catch(() => ({}))) as {
      data?: { payload?: { qrcode?: string } };
      message?: string;
    };

    const qrPayload = sessionData.data?.payload?.qrcode;
    if (!sessionRes.ok || !qrPayload) {
      throw new Error(
        sessionData.message ??
          `Cashfree UPI QR session failed (${sessionRes.status})`
      );
    }

    return {
      gatewayQrId: String(orderData.cf_order_id ?? request.orderNumber),
      gatewayOrderId: orderData.order_id ?? request.orderNumber,
      qrPayload,
      expiresAt,
      raw: { order: orderData, session: sessionData },
    };
  }

  async fetchPaymentStatus(params: {
    gatewayQrId?: string | null;
    gatewayOrderId?: string | null;
  }): Promise<PaymentStatusResult> {
    if (!this.isConfigured()) {
      throw new Error('Cashfree credentials are not configured');
    }
    const orderId = params.gatewayOrderId ?? params.gatewayQrId;
    if (!orderId) {
      throw new Error('Missing Cashfree order ID');
    }

    const response = await fetch(
      `${this.baseUrl}/orders/${encodeURIComponent(orderId)}/payments`,
      { headers: this.getHeaders() }
    );

    const data = (await response.json().catch(() => [])) as Array<{
      cf_payment_id?: number | string;
      payment_status?: string;
      payment_method?: { upi?: { upi_id?: string } };
    }>;

    if (!response.ok || !Array.isArray(data)) {
      throw new Error(`Cashfree status check failed (${response.status})`);
    }

    const paid = data.find((p) => p.payment_status === 'SUCCESS');
    if (paid) {
      return {
        status: 'paid',
        gatewayPaymentId: String(paid.cf_payment_id ?? ''),
        upiVpaMasked: maskUpiVpa(paid.payment_method?.upi?.upi_id),
        verifiedAt: new Date().toISOString(),
        raw: paid,
      };
    }

    const allFailed =
      data.length > 0 && data.every((p) => p.payment_status === 'FAILED');
    return {
      status: allFailed ? 'failed' : 'pending',
      raw: data,
    };
  }

  verifyWebhookSignature(params: {
    rawBody: string;
    headers: Record<string, string | undefined>;
  }): VerifiedWebhookEvent {
    const secret = this.config.webhookSecret || this.config.secretKey;
    if (!secret) {
      return { valid: false, error: 'Cashfree webhook secret is not configured' };
    }

    const signature = params.headers['x-webhook-signature'];
    const timestamp = params.headers['x-webhook-timestamp'];
    if (!signature || !timestamp) {
      return {
        valid: false,
        error: 'Missing x-webhook-signature or x-webhook-timestamp header',
      };
    }

    const expected = crypto
      .createHmac('sha256', secret)
      .update(`${timestamp}${params.rawBody}`, 'utf8')
      .digest('base64');

    const sigBuf = Buffer.from(signature, 'utf8');
    const expBuf = Buffer.from(expected, 'utf8');
    if (
      sigBuf.length !== expBuf.length ||
      !crypto.timingSafeEqual(sigBuf, expBuf)
    ) {
      return { valid: false, error: 'Invalid Cashfree webhook signature' };
    }

    try {
      const payload = JSON.parse(params.rawBody) as {
        type?: string;
        data?: {
          order?: { order_id?: string; order_amount?: number };
          payment?: {
            cf_payment_id?: number | string;
            payment_status?: string;
            payment_method?: { upi?: { upi_id?: string } };
          };
        };
      };

      const paymentStatus = payload.data?.payment?.payment_status;
      let status: VerifiedWebhookEvent['status'] = 'ignored';
      if (
        payload.type === 'PAYMENT_SUCCESS_WEBHOOK' ||
        paymentStatus === 'SUCCESS'
      ) {
        status = 'paid';
      } else if (
        payload.type === 'PAYMENT_FAILED_WEBHOOK' ||
        paymentStatus === 'FAILED'
      ) {
        status = 'failed';
      }

      const amountRupees = payload.data?.order?.order_amount;
      return {
        valid: true,
        eventType: payload.type ?? '',
        status,
        orderNumber: payload.data?.order?.order_id ?? null,
        gatewayOrderId: payload.data?.order?.order_id ?? null,
        gatewayPaymentId:
          payload.data?.payment?.cf_payment_id !== undefined
            ? String(payload.data.payment.cf_payment_id)
            : null,
        amountPaise:
          amountRupees !== undefined ? Math.round(amountRupees * 100) : null,
        upiVpaMasked: maskUpiVpa(
          payload.data?.payment?.payment_method?.upi?.upi_id
        ),
        rawPayload: params.rawBody,
      };
    } catch {
      return { valid: false, error: 'Malformed Cashfree webhook JSON' };
    }
  }
}
