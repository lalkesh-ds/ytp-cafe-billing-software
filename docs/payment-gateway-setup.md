# UPI Payment Gateway Setup (Razorpay / Cashfree)

## 1. Non-GST Sole Proprietor KYC Checklist
Both **Razorpay** and **Cashfree** support non-GST sole proprietor onboarding in India using:
- Proprietor PAN Card & Aadhaar Card
- Free **Udyam Registration Certificate** (or Shop & Establishment / FSSAI License)
- Business Current Account (or verified bank account + cancelled cheque)

> Always check active promotional pricing on the official Razorpay / Cashfree pricing page before submitting KYC. Standard online API platform fees typically apply once any introductory waiver expires.

## 2. Environment Configuration (`.env`)
Never put secret keys into React frontend code. Configure them only in your local `.env` file:

```env
PAYMENT_GATEWAY_PROVIDER=razorpay   # or cashfree
PAYMENT_GATEWAY_KEY_ID=rzp_live_xxxxxxxxx
PAYMENT_GATEWAY_KEY_SECRET=your_secret_here
PAYMENT_GATEWAY_WEBHOOK_SECRET=your_webhook_secret_here
```

## 3. Verification Modes
1. **Direct API Polling (Zero Hosting — Active by Default):**
   - While the UPI QR modal is open, the local Node.js backend checks payment status with the gateway every **3 seconds** (plus manual **Check Status Now**).
2. **Optional Cloud Webhook Relay (Cloudflare Workers Free Tier):**
   - See `relay/cloudflare-worker.js` and `relay/wrangler.toml` if you want instant webhooks forwarded to your counter PC behind a NAT router.

## 4. Security Guarantees
- Orders **never** become `PAID` simply because a QR was generated, scanned, or a screenshot was shown.
- Every webhook is verified via **HMAC-SHA256** (`crypto.timingSafeEqual`) against the raw request body.
- Duplicate `gateway_payment_id` values are rejected by SQLite uniqueness constraints.
- Offline mode clearly blocks new online UPI QR generation; cash billing and local printing keep working.
