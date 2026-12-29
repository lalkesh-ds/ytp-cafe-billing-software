import type { SqliteDatabase } from '../db/connection';
import type {
  CafeSettings,
  PaymentGatewayProvider,
  PrinterInterfaceMode,
} from '../../shared/types';

interface SettingsRow {
  id: number;
  cafe_name: string;
  address: string;
  phone: string;
  email: string | null;
  logo_path: string | null;
  gst_enabled: number;
  gstin: string | null;
  default_gst_rate_bps: number;
  tax_inclusive: number;
  receipt_footer_message: string;
  kot_header_note: string;
  currency_symbol: string;
  order_id_prefix: string;
  printer_name: string | null;
  printer_interface: PrinterInterfaceMode;
  printer_ip: string | null;
  printer_port: number;
  printer_paper_width_mm: number;
  printer_auto_cut: number;
  printer_print_kot_auto: number;
  printer_print_receipt_auto: number;
  payment_gateway_provider: PaymentGatewayProvider;
  cloud_relay_enabled: number;
  cloud_relay_url: string | null;
  backup_auto_daily: number;
  backup_dir_path: string | null;
  backup_retention_days: number;
  last_backup_at: string | null;
  updated_at: string;
}

function mapSettings(row: SettingsRow): CafeSettings {
  return {
    id: row.id,
    cafeName: row.cafe_name,
    address: row.address,
    phone: row.phone,
    email: row.email,
    logoPath: row.logo_path,
    gstEnabled: row.gst_enabled === 1,
    gstin: row.gstin,
    defaultGstRateBps: row.default_gst_rate_bps,
    taxInclusive: row.tax_inclusive === 1,
    receiptFooterMessage: row.receipt_footer_message,
    kotHeaderNote: row.kot_header_note,
    currencySymbol: row.currency_symbol,
    orderIdPrefix: row.order_id_prefix,
    printerName: row.printer_name,
    printerInterface: row.printer_interface,
    printerIp: row.printer_ip,
    printerPort: row.printer_port,
    printerPaperWidthMm: row.printer_paper_width_mm,
    printerAutoCut: row.printer_auto_cut === 1,
    printerPrintKotAuto: row.printer_print_kot_auto === 1,
    printerPrintReceiptAuto: row.printer_print_receipt_auto === 1,
    paymentGatewayProvider: row.payment_gateway_provider,
    cloudRelayEnabled: row.cloud_relay_enabled === 1,
    cloudRelayUrl: row.cloud_relay_url,
    backupAutoDaily: row.backup_auto_daily === 1,
    backupDirPath: row.backup_dir_path,
    backupRetentionDays: row.backup_retention_days,
    lastBackupAt: row.last_backup_at,
    updatedAt: row.updated_at,
  };
}

export function getSettings(db: SqliteDatabase): CafeSettings {
  const row = db
    .prepare('SELECT * FROM cafe_settings WHERE id = 1')
    .get() as SettingsRow | undefined;

  if (!row) {
    throw new Error('cafe_settings row (id=1) is missing; run seedInitialData');
  }

  return mapSettings(row);
}

const COLUMN_MAP: Record<string, { column: string; isBool?: boolean }> = {
  cafeName: { column: 'cafe_name' },
  address: { column: 'address' },
  phone: { column: 'phone' },
  email: { column: 'email' },
  logoPath: { column: 'logo_path' },
  gstEnabled: { column: 'gst_enabled', isBool: true },
  gstin: { column: 'gstin' },
  defaultGstRateBps: { column: 'default_gst_rate_bps' },
  taxInclusive: { column: 'tax_inclusive', isBool: true },
  receiptFooterMessage: { column: 'receipt_footer_message' },
  kotHeaderNote: { column: 'kot_header_note' },
  currencySymbol: { column: 'currency_symbol' },
  orderIdPrefix: { column: 'order_id_prefix' },
  printerName: { column: 'printer_name' },
  printerInterface: { column: 'printer_interface' },
  printerIp: { column: 'printer_ip' },
  printerPort: { column: 'printer_port' },
  printerPaperWidthMm: { column: 'printer_paper_width_mm' },
  printerAutoCut: { column: 'printer_auto_cut', isBool: true },
  printerPrintKotAuto: { column: 'printer_print_kot_auto', isBool: true },
  printerPrintReceiptAuto: { column: 'printer_print_receipt_auto', isBool: true },
  paymentGatewayProvider: { column: 'payment_gateway_provider' },
  cloudRelayEnabled: { column: 'cloud_relay_enabled', isBool: true },
  cloudRelayUrl: { column: 'cloud_relay_url' },
  backupAutoDaily: { column: 'backup_auto_daily', isBool: true },
  backupDirPath: { column: 'backup_dir_path' },
  backupRetentionDays: { column: 'backup_retention_days' },
};

export function updateSettings(
  db: SqliteDatabase,
  patch: Partial<Omit<CafeSettings, 'id' | 'updatedAt' | 'lastBackupAt'>>
): CafeSettings {
  const assignments: string[] = [];
  const values: unknown[] = [];

  for (const [key, value] of Object.entries(patch)) {
    const meta = COLUMN_MAP[key];
    if (!meta || value === undefined) continue;
    assignments.push(`${meta.column} = ?`);
    values.push(meta.isBool ? (value ? 1 : 0) : value);
  }

  if (assignments.length > 0) {
    assignments.push("updated_at = datetime('now')");
    db.prepare(
      `UPDATE cafe_settings SET ${assignments.join(', ')} WHERE id = 1`
    ).run(...values);
  }

  return getSettings(db);
}
