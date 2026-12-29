import crypto from 'node:crypto';
import {
  maskUpiVpa,
  type CreateDynamicQrRequest,
  type CreateDynamicQrResponse,
  type IPaymentGateway,
  type PaymentStatusResult,
  type VerifiedWebhookEvent,
} from './paymentGatewayInterface';

export interface RazorpayConfig {
  keyId: string;
  keySecret: string;
  webhookSecret: string;
  apiBaseUrl?: string;
}

/**
 * Razorpay Dynamic UPI QR adapter.
 * Uses authenticated server-side API calls and HMAC-SHA256 webhook verification.
 * Credentials are read strictly from backend environment variables.
 */
export class RazorpayGateway implements IPaymentGateway {
  readonly provider = 'razorpay' as const;
  private readonly baseUrl: string;

  constructor(private readonly config: RazorpayConfig) {
    this.baseUrl = config.apiBaseUrl ?? 'https://api.razorpay.com/v1';
  }

  isConfigured(): boolean {
    return Boolean(this.config.keyId && this.config.keySecret);
  }

  private getAuthHeader(): string {
    const token = Buffer.from(
      `${this.config.keyId}:${this.config.keySecret}`
    ).toString('base64');
    return `Basic ${token}`;
  }

  async createDynamicQr(
    request: CreateDynamicQrRequest
  ): Promise<CreateDynamicQrResponse> {
    if (!this.isConfigured()) {
      throw new Error('Razorpay credentials are not configured');
    }

    const closeBy =
      Math.floor(Date.now() / 1000) + (request.expiresInSeconds ?? 600);

    const response = await fetch(`${this.baseUrl}/payments/qr_codes`, {
      method: 'POST',
      headers: {
        Authorization: this.getAuthHeader(),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        type: 'upi_qr',
        name: request.orderNumber,
        usage: 'single_use',
        fixed_amount: true,
        payment_amount: request.amountPaise,
        description: request.description.slice(0, 100),
        close_by: closeBy,
        notes: {
          order_id: String(request.orderId),
          order_number: request.orderNumber,
        },
      }),
    });

    const data = (await response.json().catch(() => ({}))) as {
      id?: string;
      image_content?: string;
      error?: { description?: string };
    };

    if (!response.ok || !data.id || !data.image_content) {
      throw new Error(
        data.error?.description ??
          `Razorpay QR creation failed (${response.status})`
      );
    }

    return {
      gatewayQrId: data.id,
      gatewayOrderId: null,
      qrPayload: data.image_content,
      expiresAt: new Date(closeBy * 1000).toISOString(),
      raw: data,
    };
  }

  async fetchPaymentStatus(params: {
    gatewayQrId?: string | null;
    gatewayOrderId?: string | null;
  }): Promise<PaymentStatusResult> {
    if (!this.isConfigured()) {
      throw new Error('Razorpay credentials are not configured');
    }
    if (!params.gatewayQrId) {
      throw new Error('Missing Razorpay QR ID');
    }

    const response = await fetch(
      `${this.baseUrl}/payments/qr_codes/${encodeURIComponent(params.gatewayQrId)}/payments`,
      {
        headers: {
          Authorization: this.getAuthHeader(),
        },
      }
    );

    const data = (await response.json().catch(() => ({}))) as {
      items?: Array<{
        id: string;
        status: string;
        vpa?: string;
        created_at?: number;
      }>;
      error?: { description?: string };
    };

    if (!response.ok) {
      throw new Error(
        data.error?.description ??
          `Razorpay status check failed (${response.status})`
      );
    }

    const items = data.items ?? [];
    const captured = items.find((i) => i.status === 'captured');
    if (captured) {
      return {
        status: 'paid',
        gatewayPaymentId: captured.id,
        upiVpaMasked: maskUpiVpa(captured.vpa),
        verifiedAt: new Date().toISOString(),
        raw: captured,
      };
    }

    const hasFailed =
      items.length > 0 && items.every((i) => i.status === 'failed');
    return {
      status: hasFailed ? 'failed' : 'pending',
      raw: items,
    };
  }

  verifyWebhookSignature(params: {
    rawBody: string;
    headers: Record<string, string | undefined>;
  }): VerifiedWebhookEvent {
    const secret = this.config.webhookSecret;
    if (!secret) {
      return { valid: false, error: 'Razorpay webhook secret is not configured' };
    }

    const signature = params.headers['x-razorpay-signature'];
    if (!signature) {
      return { valid: false, error: 'Missing x-razorpay-signature header' };
    }

    const expected = crypto
      .createHmac('sha256', secret)
      .update(params.rawBody, 'utf8')
      .digest('hex');

    const sigBuf = Buffer.from(signature, 'utf8');
    const expBuf = Buffer.from(expected, 'utf8');
    if (
      sigBuf.length !== expBuf.length ||
      !crypto.timingSafeEqual(sigBuf, expBuf)
    ) {
      return { valid: false, error: 'Invalid webhook signature' };
    }

    try {
      const payload = JSON.parse(params.rawBody) as {
        event?: string;
        payload?: {
          payment?: {
            entity?: {
              id?: string;
              amount?: number;
              status?: string;
              vpa?: string;
              notes?: { order_number?: string };
            };
          };
          qr_code?: {
            entity?: {
              id?: string;
              notes?: { order_number?: string };
            };
          };
        };
      };

      const paymentEntity = payload.payload?.payment?.entity;
      const qrEntity = payload.payload?.qr_code?.entity;
      const event = payload.event ?? '';

      let status: VerifiedWebhookEvent['status'] = 'ignored';
      if (event === 'qr_code.credited' || event === 'payment.captured') {
        status = 'paid';
      } else if (event === 'payment.failed') {
        status = 'failed';
      }

      return {
        valid: true,
        eventType: event,
        status,
        gatewayPaymentId: paymentEntity?.id ?? null,
        gatewayQrId: qrEntity?.id ?? null,
        orderNumber:
          qrEntity?.notes?.order_number ??
          paymentEntity?.notes?.order_number ??
          null,
        amountPaise: paymentEntity?.amount ?? null,
        upiVpaMasked: maskUpiVpa(paymentEntity?.vpa),
        rawPayload: params.rawBody,
      };
    } catch {
      return { valid: false, error: 'Malformed webhook JSON payload' };
    }
  }
}
