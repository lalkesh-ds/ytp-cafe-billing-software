/**
 * Safe, repeatable (idempotent) local SQLite -> Supabase PostgreSQL migration script.
 *
 * Usage:
 *   1. Ensure .env contains SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.
 *   2. Run: node scripts/migrate-sqlite-to-supabase.cjs
 *
 * Safety guarantees:
 *   - Read-only against local SQLite (never deletes or modifies local data).
 *   - Preserves existing IDs, timestamps, financial amounts (paise), and hashed passwords.
 *   - Uses upsert with ignoreDuplicates / onConflict so re-running never creates duplicates.
 *   - Never prints passwords, password hashes, or API keys.
 */
const fs = require('node:fs');
const path = require('node:path');
const dotenv = require('dotenv');
const Database = require('better-sqlite3');
const { createClient } = require('@supabase/supabase-js');

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const SUPABASE_URL = (process.env.SUPABASE_URL || '').trim();
const SUPABASE_SERVICE_ROLE_KEY = (
  process.env.SUPABASE_SERVICE_ROLE_KEY || ''
).trim();

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error(
    '[migrate] Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env'
  );
  process.exit(1);
}

const defaultAppDb = path.join(
  process.env.APPDATA || '',
  'ytp-cafe-pos',
  'data',
  'ytp-cafe.db'
);
const sourceDbPath = process.env.MIGRATE_SOURCE_DB || defaultAppDb;

if (!fs.existsSync(sourceDbPath)) {
  console.error(`[migrate] Source SQLite DB not found: ${sourceDbPath}`);
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function toBool(v) {
  return v === 1 || v === true;
}

function toIso(v) {
  if (!v) return null;
  const s = String(v);
  return s.includes('T') ? s : s.replace(' ', 'T') + 'Z';
}

function toJson(v, fallback) {
  if (v === null || v === undefined || v === '') return fallback;
  if (typeof v === 'object') return v;
  try {
    return JSON.parse(v);
  } catch {
    return fallback;
  }
}

async function migrateTable(name, rows, conflictCol = 'id') {
  if (rows.length === 0) {
    console.log(`[migrate] ${name}: 0 rows (nothing to migrate)`);
    return { table: name, total: 0, migrated: 0, failed: 0 };
  }

  const chunkSize = 100;
  let migrated = 0;
  let failed = 0;

  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);
    const { error } = await supabase
      .from(name)
      .upsert(chunk, { onConflict: conflictCol, ignoreDuplicates: true });

    if (error) {
      failed += chunk.length;
      console.error(
        `[migrate] ERROR in ${name} chunk ${i}-${i + chunk.length}: ${error.message}`
      );
    } else {
      migrated += chunk.length;
    }
  }

  const { count } = await supabase
    .from(name)
    .select('*', { count: 'exact', head: true });

  console.log(
    `[migrate] ${name}: source=${rows.length}, upserted=${migrated}, failed=${failed}, supabase_total=${count ?? '?'}`
  );
  return { table: name, total: rows.length, migrated, failed };
}

(async () => {
  console.log(`[migrate] Source SQLite DB (read-only): ${sourceDbPath}`);
  console.log(`[migrate] Target Supabase URL: ${SUPABASE_URL}`);

  const db = new Database(sourceDbPath, { readonly: true });
  const results = [];

  try {
    results.push(
      await migrateTable(
        'cafe_settings',
        db.prepare('SELECT * FROM cafe_settings').all().map((r) => ({
          id: r.id,
          cafe_name: r.cafe_name,
          address: r.address,
          phone: r.phone,
          email: r.email,
          logo_path: r.logo_path,
          gst_enabled: toBool(r.gst_enabled),
          gstin: r.gstin,
          default_gst_rate_bps: r.default_gst_rate_bps,
          tax_inclusive: toBool(r.tax_inclusive),
          receipt_footer_message: r.receipt_footer_message,
          kot_header_note: r.kot_header_note,
          currency_symbol: r.currency_symbol,
          order_id_prefix: r.order_id_prefix,
          printer_name: r.printer_name,
          printer_interface: r.printer_interface,
          printer_ip: r.printer_ip,
          printer_port: r.printer_port,
          printer_paper_width_mm: r.printer_paper_width_mm,
          printer_auto_cut: toBool(r.printer_auto_cut),
          printer_print_kot_auto: toBool(r.printer_print_kot_auto),
          printer_print_receipt_auto: toBool(r.printer_print_receipt_auto),
          payment_gateway_provider: r.payment_gateway_provider,
          cloud_relay_enabled: toBool(r.cloud_relay_enabled),
          cloud_relay_url: r.cloud_relay_url,
          backup_auto_daily: toBool(r.backup_auto_daily),
          backup_dir_path: r.backup_dir_path,
          backup_retention_days: r.backup_retention_days,
          last_backup_at: toIso(r.last_backup_at),
          updated_at: toIso(r.updated_at) || new Date().toISOString(),
        }))
      )
    );

    results.push(
      await migrateTable(
        'users',
        db.prepare('SELECT * FROM users ORDER BY id').all().map((r) => ({
          id: r.id,
          username: r.username,
          full_name: r.full_name,
          role: r.role,
          password_hash: r.password_hash,
          is_active: toBool(r.is_active),
          last_login_at: toIso(r.last_login_at),
          created_at: toIso(r.created_at) || new Date().toISOString(),
          updated_at: toIso(r.updated_at) || new Date().toISOString(),
        }))
      )
    );

    results.push(
      await migrateTable(
        'categories',
        db.prepare('SELECT * FROM categories ORDER BY id').all().map((r) => ({
          id: r.id,
          name: r.name,
          description: r.description,
          sort_order: r.sort_order,
          is_active: toBool(r.is_active),
          created_at: toIso(r.created_at) || new Date().toISOString(),
          updated_at: toIso(r.updated_at) || new Date().toISOString(),
        }))
      )
    );

    results.push(
      await migrateTable(
        'products',
        db.prepare('SELECT * FROM products ORDER BY id').all().map((r) => ({
          id: r.id,
          category_id: r.category_id,
          sku: r.sku,
          name: r.name,
          normalized_name: r.normalized_name || '',
          description: r.description,
          aliases: toJson(r.aliases, []),
          search_keywords: r.search_keywords || '',
          display_order: r.display_order || 0,
          image_path: r.image_path,
          selling_price_paise: r.selling_price_paise,
          purchase_cost_paise: r.purchase_cost_paise,
          gst_rate_bps: r.gst_rate_bps,
          inventory_mode: r.inventory_mode,
          direct_stock_qty: r.direct_stock_qty,
          low_stock_threshold: r.low_stock_threshold,
          is_available: toBool(r.is_available),
          is_deleted: toBool(r.is_deleted),
          created_at: toIso(r.created_at) || new Date().toISOString(),
          updated_at: toIso(r.updated_at) || new Date().toISOString(),
        }))
      )
    );

    results.push(
      await migrateTable(
        'ingredients',
        db.prepare('SELECT * FROM ingredients ORDER BY id').all().map((r) => ({
          id: r.id,
          name: r.name,
          unit: r.unit,
          current_stock: r.current_stock,
          low_stock_threshold: r.low_stock_threshold,
          cost_per_unit_paise: r.cost_per_unit_paise,
          is_active: toBool(r.is_active),
          created_at: toIso(r.created_at) || new Date().toISOString(),
          updated_at: toIso(r.updated_at) || new Date().toISOString(),
        }))
      )
    );

    results.push(
      await migrateTable(
        'product_recipes',
        db.prepare('SELECT * FROM product_recipes ORDER BY id').all()
      )
    );

    results.push(
      await migrateTable(
        'customers',
        db.prepare('SELECT * FROM customers ORDER BY id').all().map((r) => ({
          id: r.id,
          name: r.name,
          mobile: r.mobile,
          email: r.email,
          preferences: r.preferences,
          whatsapp_consent: toBool(r.whatsapp_consent),
          total_orders: r.total_orders,
          total_spent_paise: r.total_spent_paise,
          last_visit_at: toIso(r.last_visit_at),
          created_at: toIso(r.created_at) || new Date().toISOString(),
          updated_at: toIso(r.updated_at) || new Date().toISOString(),
        }))
      )
    );

    results.push(
      await migrateTable(
        'orders',
        db.prepare('SELECT * FROM orders ORDER BY id').all().map((r) => ({
          id: r.id,
          order_number: r.order_number,
          order_type: r.order_type,
          status: r.status,
          payment_method: r.payment_method,
          payment_status: r.payment_status,
          customer_id: r.customer_id,
          customer_name_snapshot: r.customer_name_snapshot,
          customer_mobile_snapshot: r.customer_mobile_snapshot,
          subtotal_paise: r.subtotal_paise,
          discount_type: r.discount_type,
          discount_value: r.discount_value,
          discount_paise: r.discount_paise,
          tax_paise: r.tax_paise,
          cgst_paise: r.cgst_paise,
          sgst_paise: r.sgst_paise,
          grand_total_paise: r.grand_total_paise,
          inventory_deducted: toBool(r.inventory_deducted),
          kot_printed_count: r.kot_printed_count,
          receipt_printed_count: r.receipt_printed_count,
          whatsapp_shared_at: toIso(r.whatsapp_shared_at),
          notes: r.notes,
          created_by_user_id: r.created_by_user_id,
          paid_at: toIso(r.paid_at),
          cancelled_at: toIso(r.cancelled_at),
          refunded_at: toIso(r.refunded_at),
          created_at: toIso(r.created_at) || new Date().toISOString(),
          updated_at: toIso(r.updated_at) || new Date().toISOString(),
        }))
      )
    );

    results.push(
      await migrateTable(
        'order_items',
        db.prepare('SELECT * FROM order_items ORDER BY id').all()
      )
    );

    results.push(
      await migrateTable(
        'kot_tickets',
        db.prepare('SELECT * FROM kot_tickets ORDER BY id').all().map((r) => ({
          id: r.id,
          order_id: r.order_id,
          kot_number: r.kot_number,
          status: r.status,
          printer_name: r.printer_name,
          error_message: r.error_message,
          printed_at: toIso(r.printed_at),
          created_at: toIso(r.created_at) || new Date().toISOString(),
        }))
      )
    );

    results.push(
      await migrateTable(
        'payments',
        db.prepare('SELECT * FROM payments ORDER BY id').all().map((r) => ({
          id: r.id,
          order_id: r.order_id,
          method: r.method,
          provider: r.provider,
          amount_paise: r.amount_paise,
          status: r.status,
          idempotency_key: r.idempotency_key,
          gateway_qr_id: r.gateway_qr_id,
          gateway_payment_id: r.gateway_payment_id,
          gateway_order_id: r.gateway_order_id,
          qr_payload: r.qr_payload,
          upi_vpa_masked: r.upi_vpa_masked,
          verification_source: r.verification_source,
          raw_verified_payload: r.raw_verified_payload,
          verified_at: toIso(r.verified_at),
          created_at: toIso(r.created_at) || new Date().toISOString(),
          updated_at: toIso(r.updated_at) || new Date().toISOString(),
        }))
      )
    );

    results.push(
      await migrateTable(
        'stock_movements',
        db.prepare('SELECT * FROM stock_movements ORDER BY id').all().map((r) => ({
          id: r.id,
          item_type: r.item_type,
          product_id: r.product_id,
          ingredient_id: r.ingredient_id,
          change_qty: r.change_qty,
          balance_after: r.balance_after,
          reason: r.reason,
          reference_order_id: r.reference_order_id,
          notes: r.notes,
          created_by_user_id: r.created_by_user_id,
          created_at: toIso(r.created_at) || new Date().toISOString(),
        }))
      )
    );

    results.push(
      await migrateTable(
        'expenses',
        db.prepare('SELECT * FROM expenses ORDER BY id').all().map((r) => ({
          id: r.id,
          title: r.title,
          category: r.category,
          amount_paise: r.amount_paise,
          expense_date: r.expense_date,
          notes: r.notes,
          created_by_user_id: r.created_by_user_id,
          created_at: toIso(r.created_at) || new Date().toISOString(),
        }))
      )
    );

    results.push(
      await migrateTable(
        'activity_logs',
        db.prepare('SELECT * FROM activity_logs ORDER BY id').all().map((r) => ({
          id: r.id,
          user_id: r.user_id,
          action: r.action,
          entity_type: r.entity_type,
          entity_id: r.entity_id,
          details_json: toJson(r.details_json, null),
          created_at: toIso(r.created_at) || new Date().toISOString(),
        }))
      )
    );

    results.push(
      await migrateTable(
        'backup_logs',
        db.prepare('SELECT * FROM backup_logs ORDER BY id').all().map((r) => ({
          id: r.id,
          backup_type: r.backup_type,
          file_path: r.file_path,
          file_size_bytes: r.file_size_bytes,
          checksum_sha256: r.checksum_sha256,
          status: r.status,
          error_message: r.error_message,
          created_by_user_id: r.created_by_user_id,
          created_at: toIso(r.created_at) || new Date().toISOString(),
        }))
      )
    );

    // Financial total check
    const localSales = db
      .prepare(
        "SELECT COALESCE(SUM(grand_total_paise), 0) AS s FROM orders WHERE status = 'completed' AND payment_status = 'paid'"
      )
      .get().s;
    const { data: remoteOrders } = await supabase
      .from('orders')
      .select('grand_total_paise')
      .eq('status', 'completed')
      .eq('payment_status', 'paid');
    const remoteSales = (remoteOrders || []).reduce(
      (sum, r) => sum + Number(r.grand_total_paise || 0),
      0
    );

    const totalFailed = results.reduce((sum, r) => sum + r.failed, 0);
    console.log(
      `\n[migrate] Completed. Failed rows: ${totalFailed} | Local paid sales: Rs.${(localSales / 100).toFixed(2)} | Supabase paid sales: Rs.${(remoteSales / 100).toFixed(2)}`
    );

    if (totalFailed > 0) {
      process.exitCode = 1;
    }
  } finally {
    db.close();
  }
})();
