# YTP Cafe POS — Production Hosting & Deployment Guide

## Architecture Summary
- **Database:** Supabase PostgreSQL (`doefvpazqfudrnqkktov`), RLS enabled on all 16 `public` tables, `anon`/`authenticated` revoked.
- **Backend API:** Node.js + Express (`dist-electron/src/backend/startStandalone.js`) holding `SUPABASE_SERVICE_ROLE_KEY` and Payment Gateway secrets.
- **Frontend:** React + TypeScript + Vite static bundle (`dist/`), zero secret keys in browser code.
- **USB Thermal Printer (NGX TP900):** Physically connected to the Windows 11 counter PC via USB (`XP-90` on `USB004`).

## Recommended Hybrid Production Topology
1. **Counter PC (Windows 11):** Run the **YTP Cafe POS Desktop App** (`YTP Cafe POS Setup 0.1.0.exe`) with `%APPDATA%\ytp-cafe-pos\.env` configured. This gives:
   - Direct connection to **Supabase** (central cloud DB shared across all laptops).
   - Direct local USB printing to the **NGX TP900 (`XP-90`)** without exposing any local printer port to the public internet.
2. **Optional Online Web Hosting (Docker / VPS / Railway / Render):**
   - Deploy `Dockerfile` (or `npm run build && npm run start:server`) behind HTTPS (Nginx/Caddy/Cloudflare).
   - Set environment variables on the host:
     - `NODE_ENV=production`
     - `SUPABASE_URL=https://doefvpazqfudrnqkktov.supabase.co`
     - `SUPABASE_SERVICE_ROLE_KEY=<your-service-role-key>`
     - `CORS_ALLOWED_ORIGINS=https://pos.yourdomain.com`
     - Optional: `PAYMENT_GATEWAY_PROVIDER`, `PAYMENT_GATEWAY_KEY_ID`, `PAYMENT_GATEWAY_KEY_SECRET`, `PAYMENT_GATEWAY_WEBHOOK_SECRET`
   - Point Razorpay/Cashfree webhook URL to: `https://pos.yourdomain.com/api/payments/webhook/razorpay` (or `/cashfree`).

## Health Check & Rollback
- **Health endpoint:** `GET /api/health` → returns `200 { ok: true, database: "supabase" }`.
- **Rollback:**
  - Keep pre-migration SQLite backups in `backups/pre-supabase-migration/`.
  - Supabase Point-in-Time / daily backups can be restored from Supabase Dashboard → Database → Backups.
  - To roll back an app release, re-install the previous `.exe` or redeploy the previous Docker image tag.
