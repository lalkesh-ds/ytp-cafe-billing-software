# YTP Cafe POS — Smart Cafe Billing, Inventory & Customer Management

A production-ready, offline-first Windows 11 desktop POS system built with **Electron**, **React**, **TypeScript**, **Tailwind CSS**, **Node.js / Express**, **SQLite (WAL mode)**, and **ESC/POS thermal printing** for the **NGX TP900**.

## Key Features
- **Offline-First Counter Billing:** Fast POS screen with product images, categories, search, dine-in/takeaway/delivery order types, flat/% discounts, configurable non-GST / GST calculation, and automatic unique order IDs.
- **Independent KOT & Customer Receipts (NGX TP900):** Hardware abstraction layer supporting Windows Spooler RAW (USB), LAN TCP/ESC-POS, and Mock mode. KOT prints automatically on order placement; Customer Receipt prints independently after payment verification.
- **Verified Dynamic UPI QR Payments:** Gateway-agnostic adapter (`Razorpay` & `Cashfree`) with HMAC-SHA256 webhook verification, 3-second API polling fallback, offline guard, and optional Cloudflare Worker webhook relay. Never accepts screenshots.
- **Free WhatsApp Click-to-Chat (`wa.me`):** Zero-cost receipt sharing via WhatsApp Desktop/Web with optional customer phone number and consent tracking.
- **Hybrid Inventory (Recipes + Direct Stock):** Automatic ingredient deduction (milk, beans, sugar, cups) and packaged item deduction ONLY after payment, with automatic reversal on cancellations/refunds and Admin-only stock adjustments.
- **Customer CRM:** Mobile lookup, preferences, WhatsApp opt-in consent, and full order history.
- **Reports, Expenses & Exports:** Live SQLite dashboard, sales/profit/GST/payment reports, expense tracker, and offline **Excel (`.xlsx`)** & **PDF (`.pdf`)** exports.
- **Security & Backups:** Role-based login (`Owner/Admin` vs `Staff`), `scrypt` password hashing, activity logs, automatic daily SQLite backups, manual USB backups, integrity verification, and safe restore.

## Project Structure
```text
ytp-cafe/
├── electron/               # Electron main process, preload bridge, auto-backup
├── src/
│   ├── backend/
│   │   ├── config/         # Environment configuration
│   │   ├── db/             # SQLite connection, migrator, SQL migrations, seed
│   │   ├── hardware/       # Printer HAL (WindowsSpooler, TcpEscPos, Mock, ESC/POS)
│   │   ├── middleware/     # Auth & RBAC middleware
│   │   ├── payments/       # Razorpay & Cashfree Dynamic UPI QR adapters
│   │   ├── repositories/   # Settings, Users, Catalog, Orders, Inventory, Reports, Backup
│   │   ├── routes/         # Express REST API routers
│   │   └── services/       # Auth, Inventory engine, Printer service, PDF/Excel export
│   ├── renderer/           # React + TypeScript + Tailwind CSS + Zustand UI
│   └── shared/             # Shared TypeScript types, Zod schemas, WhatsApp formatter
├── relay/                  # Optional free-tier Cloudflare Worker webhook relay
├── tests/                  # Automated Vitest test suite (runs under Electron 35 ABI)
└── docs/                   # Setup, schema, printer, payment & recovery documentation
```

## Setup & Commands
```bash
npm install                # Installs deps and rebuilds better-sqlite3 for Electron 35
cp .env.example .env       # Configure admin password & optional payment gateway keys
npm run typecheck          # Type-check renderer and backend/Electron code
npm test                   # Run full automated test suite (under Electron 35 runtime)
npm run build              # Compile backend (dist-electron/) and renderer (dist/)
npm run dist:win           # Build Windows 11 x64 NSIS installer (.exe) in release/
```

## Default First-Time Login
- **Username:** `admin`
- **Password:** value of `POS_DEFAULT_ADMIN_PASSWORD` in `.env` (defaults to `ChangeMe@123`). Change/add staff accounts in **Settings & Users**.
