/**
 * OPTIONAL Cloud Webhook Relay (Cloudflare Worker - Free Tier: 100k req/day)
 *
 * Deploy ONLY if you want instant webhook receipt from Razorpay/Cashfree
 * while your Windows 11 counter PC sits behind a home/cafe NAT router.
 * Otherwise, direct API polling built into the POS backend works with zero hosting.
 *
 * Required Worker Secrets (set via `wrangler secret put`):
 *   - RAZORPAY_WEBHOOK_SECRET or CASHFREE_WEBHOOK_SECRET
 *   - POS_RELAY_TOKEN (shared Bearer token used by your local POS to fetch events)
 *
 * Required KV Namespace binding:
 *   - WEBHOOK_EVENTS
 */

async function hmacSha256Hex(secret, message) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // 1. Receive Razorpay Webhook
    if (request.method === 'POST' && url.pathname === '/webhook/razorpay') {
      const rawBody = await request.text();
      const signature = request.headers.get('x-razorpay-signature') || '';
      const expected = await hmacSha256Hex(env.RAZORPAY_WEBHOOK_SECRET, rawBody);

      if (!signature || !timingSafeEqual(signature, expected)) {
        return new Response('Invalid signature', { status: 401 });
      }

      const payload = JSON.parse(rawBody);
      const orderNumber =
        payload?.payload?.qr_code?.entity?.notes?.order_number ||
        payload?.payload?.payment?.entity?.notes?.order_number;

      if (orderNumber) {
        await env.WEBHOOK_EVENTS.put(
          `order:${orderNumber}`,
          JSON.stringify({
            provider: 'razorpay',
            rawBody,
            signature,
            receivedAt: new Date().toISOString(),
          }),
          { expirationTtl: 86400 }
        );
      }

      return Response.json({ ok: true });
    }

    // 2. Local POS fetches verified event by orderNumber
    if (request.method === 'GET' && url.pathname.startsWith('/events/')) {
      const auth = request.headers.get('authorization') || '';
      if (auth !== `Bearer ${env.POS_RELAY_TOKEN}`) {
        return new Response('Unauthorized', { status: 401 });
      }

      const orderNumber = decodeURIComponent(url.pathname.slice('/events/'.length));
      const stored = await env.WEBHOOK_EVENTS.get(`order:${orderNumber}`);
      if (!stored) {
        return new Response('Not found', { status: 404 });
      }
      return new Response(stored, {
        headers: { 'Content-Type': 'application/json' },
      });
    }

    return new Response('YTP Cafe Webhook Relay', { status: 200 });
  },
};
