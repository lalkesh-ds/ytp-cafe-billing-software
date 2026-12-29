# YTP Cafe POS — SQLite Database Schema

All monetary amounts are stored in **integer paise** (`1 INR = 100 paise`) to prevent floating-point rounding discrepancies. Tax rates are stored in **basis points** (`500 = 5.00%`).

## Core Tables

1. **`schema_migrations`** — Applied SQL migration versions and timestamps.
2. **`cafe_settings`** — Single-row configuration (`id = 1`) for cafe identity, configurable GST (`gst_enabled`, `gstin`, `default_gst_rate_bps`, `tax_inclusive`), NGX TP900 printer settings, payment gateway settings, and backup retention.
3. **`users` & `sessions`** — Owner/Admin (`admin`) and Staff (`staff`) accounts with `scrypt` salted password hashes and token sessions.
4. **`categories` & `products`** — Cafe menu items and packaged goods. Each product declares `inventory_mode` (`'none' | 'direct' | 'recipe'`).
5. **`ingredients` & `product_recipes`** — Raw cafe ingredients (`ml`, `g`, `kg`, `l`, `pcs`) and per-product recipe quantities.
6. **`stock_movements`** — Full audit trail for deductions (`order_deduction`), cancellation/refund reversals (`order_reversal`), restocks, wastage, and manual adjustments.
7. **`customers`** — Customer CRM (name, optional unique mobile, preferences, `whatsapp_consent`, cumulative order count & spend).
8. **`orders` & `order_items`** — Counter orders (`dine_in | takeaway | delivery`), payment status, tax breakdown, `inventory_deducted` idempotency flag, print counts, and line-item price/cost snapshots.
9. **`kot_tickets`** — Independent Kitchen Order Ticket print tracking per order.
10. **`payments`** — Payment records with `idempotency_key`, optional `gateway_payment_id` uniqueness, verification source (`cashier_cash | webhook | api_poll`), and sanitized verified payload.
11. **`expenses`**, **`activity_logs`**, **`backup_logs`** — Operational expenses, security/audit trail, and SHA-256 verified backup history.
