import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import cors from 'cors';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import QRCode from 'qrcode';
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  ActivityLog,
  CafeSettings,
  Category,
  Customer,
  DiscountType,
  ExpenseCategory,
  Ingredient,
  InventoryMode,
  Order,
  OrderItem,
  OrderStatus,
  OrderType,
  PaymentGatewayProvider,
  PaymentMethod,
  PaymentStatus,
  PrinterInterfaceMode,
  Product,
  ProductRecipeItem,
  UserRecord,
  UserRole,
} from '../shared/types';
import {
  categorySchema,
  createOrderSchema,
  createUserSchema,
  customerSchema,
  expenseSchema,
  ingredientSchema,
  loginSchema,
  productSchema,
  recipeItemInputSchema,
  stockAdjustmentSchema,
  updateSettingsSchema,
} from '../shared/validation';
import { normalizeSearchText, smartSearchProducts } from '../shared/smartSearch';
import { hashPassword, verifyPassword } from './services/authService';
import {
  formatKotPreviewText,
  formatReceiptPreviewText,
} from './hardware/escposFormatter';
import { MockPrinterDriver } from './hardware/mockPrinterDriver';
import type {
  CustomerReceiptPayload,
  IPrinterDriver,
  KotPrintPayload,
} from './hardware/printerInterface';
import { TcpEscPosDriver } from './hardware/tcpEscPosDriver';
import { WindowsSpoolerDriver } from './hardware/windowsSpoolerDriver';
import { CashfreeGateway } from './payments/cashfreeGateway';
import type { IPaymentGateway } from './payments/paymentGatewayInterface';
import { RazorpayGateway } from './payments/razorpayGateway';
import {
  buildReportExcelBuffer,
  buildReportPdfBuffer,
} from './services/exportService';
import type { SalesReportSummary } from './repositories/reportRepo';
import {
  createRateLimiter,
  safeErrorHandler,
  securityHeadersMiddleware,
} from './middleware/securityMiddleware';

const SESSION_TTL_HOURS = 16;
const ALLOWED_IMAGE_MIME: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

interface AuthedReq extends Request {
  authUser?: UserRecord;
  authToken?: string;
  rawBody?: string;
}

function mapUser(r: Record<string, unknown>): UserRecord {
  return {
    id: Number(r.id),
    username: String(r.username),
    fullName: String(r.full_name),
    role: r.role as UserRole,
    isActive: Boolean(r.is_active),
    lastLoginAt: (r.last_login_at as string | null) ?? null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function mapSettings(r: Record<string, unknown>): CafeSettings {
  return {
    id: Number(r.id),
    cafeName: String(r.cafe_name),
    address: String(r.address ?? ''),
    phone: String(r.phone ?? ''),
    email: (r.email as string | null) ?? null,
    logoPath: (r.logo_path as string | null) ?? null,
    gstEnabled: Boolean(r.gst_enabled),
    gstin: (r.gstin as string | null) ?? null,
    defaultGstRateBps: Number(r.default_gst_rate_bps ?? 0),
    taxInclusive: Boolean(r.tax_inclusive),
    receiptFooterMessage: String(r.receipt_footer_message ?? ''),
    kotHeaderNote: String(r.kot_header_note ?? ''),
    currencySymbol: String(r.currency_symbol ?? 'Rs.'),
    orderIdPrefix: String(r.order_id_prefix ?? 'YTP'),
    printerName: (r.printer_name as string | null) ?? null,
    printerInterface: (r.printer_interface as PrinterInterfaceMode) ?? 'windows_spooler',
    printerIp: (r.printer_ip as string | null) ?? null,
    printerPort: Number(r.printer_port ?? 9100),
    printerPaperWidthMm: Number(r.printer_paper_width_mm ?? 80),
    printerAutoCut: Boolean(r.printer_auto_cut),
    printerPrintKotAuto: Boolean(r.printer_print_kot_auto),
    printerPrintReceiptAuto: Boolean(r.printer_print_receipt_auto),
    paymentGatewayProvider: (r.payment_gateway_provider as PaymentGatewayProvider) ?? 'none',
    cloudRelayEnabled: Boolean(r.cloud_relay_enabled),
    cloudRelayUrl: (r.cloud_relay_url as string | null) ?? null,
    backupAutoDaily: Boolean(r.backup_auto_daily),
    backupDirPath: (r.backup_dir_path as string | null) ?? null,
    backupRetentionDays: Number(r.backup_retention_days ?? 30),
    lastBackupAt: (r.last_backup_at as string | null) ?? null,
    updatedAt: String(r.updated_at),
  };
}

function mapCategory(r: Record<string, unknown>): Category {
  return {
    id: Number(r.id),
    name: String(r.name),
    description: (r.description as string | null) ?? null,
    sortOrder: Number(r.sort_order ?? 0),
    isActive: Boolean(r.is_active),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function mapProduct(r: Record<string, unknown>): Product {
  const aliases = Array.isArray(r.aliases)
    ? r.aliases.filter((x): x is string => typeof x === 'string')
    : [];
  return {
    id: Number(r.id),
    categoryId: Number(r.category_id),
    sku: (r.sku as string | null) ?? null,
    name: String(r.name),
    normalizedName: String(r.normalized_name || normalizeSearchText(String(r.name))),
    description: (r.description as string | null) ?? null,
    aliases,
    searchKeywords: String(r.search_keywords ?? ''),
    displayOrder: Number(r.display_order ?? 0),
    imagePath: (r.image_path as string | null) ?? null,
    sellingPricePaise: Number(r.selling_price_paise),
    purchaseCostPaise: Number(r.purchase_cost_paise ?? 0),
    gstRateBps: Number(r.gst_rate_bps ?? 0),
    inventoryMode: r.inventory_mode as InventoryMode,
    directStockQty: Number(r.direct_stock_qty ?? 0),
    lowStockThreshold: Number(r.low_stock_threshold ?? 5),
    isAvailable: Boolean(r.is_available),
    isDeleted: Boolean(r.is_deleted),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function mapIngredient(r: Record<string, unknown>): Ingredient {
  return {
    id: Number(r.id),
    name: String(r.name),
    unit: r.unit as Ingredient['unit'],
    currentStock: Number(r.current_stock ?? 0),
    lowStockThreshold: Number(r.low_stock_threshold ?? 0),
    costPerUnitPaise: Number(r.cost_per_unit_paise ?? 0),
    isActive: Boolean(r.is_active),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function mapCustomer(r: Record<string, unknown>): Customer {
  return {
    id: Number(r.id),
    name: String(r.name),
    mobile: (r.mobile as string | null) ?? null,
    email: (r.email as string | null) ?? null,
    preferences: (r.preferences as string | null) ?? null,
    whatsappConsent: Boolean(r.whatsapp_consent),
    totalOrders: Number(r.total_orders ?? 0),
    totalSpentPaise: Number(r.total_spent_paise ?? 0),
    lastVisitAt: (r.last_visit_at as string | null) ?? null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function mapOrderItem(r: Record<string, unknown>): OrderItem {
  return {
    id: Number(r.id),
    orderId: Number(r.order_id),
    productId: Number(r.product_id),
    productNameSnapshot: String(r.product_name_snapshot),
    unitPricePaise: Number(r.unit_price_paise),
    unitCostPaise: Number(r.unit_cost_paise ?? 0),
    quantity: Number(r.quantity),
    gstRateBps: Number(r.gst_rate_bps ?? 0),
    taxPaise: Number(r.tax_paise ?? 0),
    lineTotalPaise: Number(r.line_total_paise),
    notes: (r.notes as string | null) ?? null,
  };
}

function mapOrder(r: Record<string, unknown>, items?: OrderItem[]): Order {
  return {
    id: Number(r.id),
    orderNumber: String(r.order_number),
    orderType: r.order_type as OrderType,
    status: r.status as OrderStatus,
    paymentMethod: r.payment_method as PaymentMethod,
    paymentStatus: r.payment_status as PaymentStatus,
    customerId: r.customer_id !== null ? Number(r.customer_id) : null,
    customerNameSnapshot: (r.customer_name_snapshot as string | null) ?? null,
    customerMobileSnapshot: (r.customer_mobile_snapshot as string | null) ?? null,
    subtotalPaise: Number(r.subtotal_paise),
    discountType: r.discount_type as DiscountType,
    discountValue: Number(r.discount_value ?? 0),
    discountPaise: Number(r.discount_paise ?? 0),
    taxPaise: Number(r.tax_paise ?? 0),
    cgstPaise: Number(r.cgst_paise ?? 0),
    sgstPaise: Number(r.sgst_paise ?? 0),
    grandTotalPaise: Number(r.grand_total_paise),
    inventoryDeducted: Boolean(r.inventory_deducted),
    kotPrintedCount: Number(r.kot_printed_count ?? 0),
    receiptPrintedCount: Number(r.receipt_printed_count ?? 0),
    whatsappSharedAt: (r.whatsapp_shared_at as string | null) ?? null,
    notes: (r.notes as string | null) ?? null,
    createdByUserId: Number(r.created_by_user_id),
    paidAt: (r.paid_at as string | null) ?? null,
    cancelledAt: (r.cancelled_at as string | null) ?? null,
    refundedAt: (r.refunded_at as string | null) ?? null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
    items,
  };
}

function localDateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

function createPrinterDriverFromSettings(settings: CafeSettings): IPrinterDriver {
  if (settings.printerInterface === 'mock') {
    return new MockPrinterDriver({
      cafeName: settings.cafeName,
      paperWidthMm: settings.printerPaperWidthMm,
      autoCut: settings.printerAutoCut,
    });
  }
  if (settings.printerInterface === 'tcp_escpos') {
    return new TcpEscPosDriver({
      ip: settings.printerIp,
      port: settings.printerPort,
      cafeName: settings.cafeName,
      paperWidthMm: settings.printerPaperWidthMm,
      autoCut: settings.printerAutoCut,
    });
  }
  return new WindowsSpoolerDriver({
    printerName: settings.printerName,
    cafeName: settings.cafeName,
    paperWidthMm: settings.printerPaperWidthMm,
    autoCut: settings.printerAutoCut,
  });
}

function resolveGateway(
  settings: CafeSettings,
  providerOverride?: PaymentGatewayProvider
): IPaymentGateway | null {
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

export interface SupabaseServerOptions {
  uploadsDir?: string;
  host?: string;
  allowedOrigins?: string[];
}

function buildCorsOriginCheck(allowedOrigins?: string[]) {
  const configured = new Set(
    allowedOrigins ??
      (process.env.CORS_ALLOWED_ORIGINS ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
  );

  for (const vercelHost of [
    process.env.VERCEL_URL,
    process.env.VERCEL_PROJECT_PRODUCTION_URL,
    process.env.VERCEL_BRANCH_URL,
    process.env.RENDER_EXTERNAL_HOSTNAME,
  ]) {
    if (vercelHost && vercelHost.trim()) {
      configured.add(`https://${vercelHost.trim()}`);
    }
  }

  if (process.env.RENDER_EXTERNAL_URL && process.env.RENDER_EXTERNAL_URL.trim()) {
    configured.add(process.env.RENDER_EXTERNAL_URL.trim().replace(/\/+$/, ''));
  }

  return (
    origin: string | undefined,
    callback: (err: Error | null, allow?: boolean) => void
  ) => {
    // Allow Electron file:// / desktop requests with no Origin header
    if (!origin) {
      callback(null, true);
      return;
    }
    if (
      configured.has(origin) ||
      origin.startsWith('http://127.0.0.1:') ||
      origin.startsWith('http://localhost:') ||
      origin.startsWith('file://')
    ) {
      callback(null, true);
      return;
    }
    callback(new Error('Origin not allowed by CORS policy'));
  };
}

export function createSupabaseApiApp(
  supabase: SupabaseClient,
  options: SupabaseServerOptions = {}
): Express {
  const app = express();
  const uploadsDir =
    options.uploadsDir ?? path.resolve(process.cwd(), 'data', 'uploads');

  app.disable('x-powered-by');
  app.use(securityHeadersMiddleware);
  app.use(
    cors({
      origin: buildCorsOriginCheck(options.allowedOrigins),
      methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Idempotency-Key'],
    })
  );
  app.use(
    express.json({
      limit: '4mb',
      verify: (req, _res, buf) => {
        (req as AuthedReq).rawBody = buf.toString('utf8');
      },
    })
  );
  app.use('/uploads', express.static(uploadsDir));

  const loginRateLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 15,
    message: 'Too many login attempts. Please wait 1 minute and try again.',
  });
  const apiRateLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 300,
  });
  app.use('/api', apiRateLimiter);

  // Helpers
  const getSettings = async (): Promise<CafeSettings> => {
    const { data, error } = await supabase
      .from('cafe_settings')
      .select('*')
      .eq('id', 1)
      .single();
    if (error || !data) throw new Error(error?.message ?? 'cafe_settings missing');
    return mapSettings(data);
  };

  const logActivity = async (input: {
    userId?: number | null;
    action: string;
    entityType?: string | null;
    entityId?: string | null;
    details?: Record<string, unknown>;
  }) => {
    await supabase.from('activity_logs').insert({
      user_id: input.userId ?? null,
      action: input.action,
      entity_type: input.entityType ?? null,
      entity_id: input.entityId ?? null,
      details_json: input.details ?? null,
    });
  };

  const getOrderById = async (id: number): Promise<Order | null> => {
    const { data: orderRow, error } = await supabase
      .from('orders')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (error || !orderRow) return null;

    const { data: itemRows } = await supabase
      .from('order_items')
      .select('*')
      .eq('order_id', id)
      .order('id', { ascending: true });

    return mapOrder(
      orderRow,
      (itemRows ?? []).map((r) => mapOrderItem(r))
    );
  };

  const deductInventoryForItems = async (
    orderId: number,
    orderNumber: string,
    items: Array<{ productId: number; quantity: number }>,
    userId: number
  ) => {
    for (const item of items) {
      const { data: prod } = await supabase
        .from('products')
        .select('id, name, inventory_mode, direct_stock_qty')
        .eq('id', item.productId)
        .maybeSingle();
      if (!prod) continue;

      if (prod.inventory_mode === 'direct') {
        const available = Number(prod.direct_stock_qty ?? 0);
        const deduct = Math.min(available, item.quantity);
        if (deduct <= 0) continue;
        const nextBal = Number((available - deduct).toFixed(4));
        await supabase
          .from('products')
          .update({ direct_stock_qty: nextBal, updated_at: new Date().toISOString() })
          .eq('id', prod.id);
        await supabase.from('stock_movements').insert({
          item_type: 'product',
          product_id: prod.id,
          ingredient_id: null,
          change_qty: -deduct,
          balance_after: nextBal,
          reason: 'order_deduction',
          reference_order_id: orderId,
          notes: `Order ${orderNumber}`,
          created_by_user_id: userId,
        });
      } else if (prod.inventory_mode === 'recipe') {
        const { data: recipeRows } = await supabase
          .from('product_recipes')
          .select('ingredient_id, quantity_required')
          .eq('product_id', prod.id);
        for (const r of recipeRows ?? []) {
          const { data: ing } = await supabase
            .from('ingredients')
            .select('id, current_stock')
            .eq('id', r.ingredient_id)
            .maybeSingle();
          if (!ing) continue;
          const reqQty = Number((Number(r.quantity_required) * item.quantity).toFixed(4));
          const available = Number(ing.current_stock ?? 0);
          const deduct = Math.min(available, reqQty);
          if (deduct <= 0) continue;
          const nextBal = Number((available - deduct).toFixed(4));
          await supabase
            .from('ingredients')
            .update({ current_stock: nextBal, updated_at: new Date().toISOString() })
            .eq('id', ing.id);
          await supabase.from('stock_movements').insert({
            item_type: 'ingredient',
            product_id: null,
            ingredient_id: ing.id,
            change_qty: -deduct,
            balance_after: nextBal,
            reason: 'order_deduction',
            reference_order_id: orderId,
            notes: `Order ${orderNumber} (${prod.name})`,
            created_by_user_id: userId,
          });
        }
      }
    }
  };

  const reverseInventoryForOrder = async (
    orderId: number,
    orderNumber: string,
    userId: number,
    label: string
  ) => {
    const { data: deductions } = await supabase
      .from('stock_movements')
      .select('item_type, product_id, ingredient_id, change_qty')
      .eq('reference_order_id', orderId)
      .eq('reason', 'order_deduction');

    for (const mov of deductions ?? []) {
      const restore = Number(Math.abs(Number(mov.change_qty)).toFixed(4));
      if (restore <= 0) continue;
      if (mov.item_type === 'product' && mov.product_id) {
        const { data: prod } = await supabase
          .from('products')
          .select('direct_stock_qty')
          .eq('id', mov.product_id)
          .maybeSingle();
        const nextBal = Number((Number(prod?.direct_stock_qty ?? 0) + restore).toFixed(4));
        await supabase
          .from('products')
          .update({ direct_stock_qty: nextBal, updated_at: new Date().toISOString() })
          .eq('id', mov.product_id);
        await supabase.from('stock_movements').insert({
          item_type: 'product',
          product_id: mov.product_id,
          ingredient_id: null,
          change_qty: restore,
          balance_after: nextBal,
          reason: 'order_reversal',
          reference_order_id: orderId,
          notes: `Order ${orderNumber} ${label} reversal`,
          created_by_user_id: userId,
        });
      } else if (mov.item_type === 'ingredient' && mov.ingredient_id) {
        const { data: ing } = await supabase
          .from('ingredients')
          .select('current_stock')
          .eq('id', mov.ingredient_id)
          .maybeSingle();
        const nextBal = Number((Number(ing?.current_stock ?? 0) + restore).toFixed(4));
        await supabase
          .from('ingredients')
          .update({ current_stock: nextBal, updated_at: new Date().toISOString() })
          .eq('id', mov.ingredient_id);
        await supabase.from('stock_movements').insert({
          item_type: 'ingredient',
          product_id: null,
          ingredient_id: mov.ingredient_id,
          change_qty: restore,
          balance_after: nextBal,
          reason: 'order_reversal',
          reference_order_id: orderId,
          notes: `Order ${orderNumber} ${label} reversal`,
          created_by_user_id: userId,
        });
      }
    }

    await supabase
      .from('orders')
      .update({ inventory_deducted: false, updated_at: new Date().toISOString() })
      .eq('id', orderId);
  };

  const buildOrderPrintPayloads = async (order: Order) => {
    const settings = await getSettings();
    const { data: kotRow } = await supabase
      .from('kot_tickets')
      .select('kot_number')
      .eq('order_id', order.id)
      .limit(1)
      .maybeSingle();

    const kot: KotPrintPayload = {
      cafeName: settings.cafeName,
      kotNumber: (kotRow?.kot_number as string | undefined) ?? `KOT-${order.orderNumber}`,
      orderNumber: order.orderNumber,
      orderType: order.orderType,
      createdAt: order.createdAt,
      notes: order.notes,
      items: (order.items ?? []).map((i) => ({
        name: i.productNameSnapshot,
        quantity: i.quantity,
        notes: i.notes,
      })),
    };

    const receipt: CustomerReceiptPayload = {
      cafeName: settings.cafeName,
      address: settings.address,
      phone: settings.phone,
      gstEnabled: settings.gstEnabled,
      gstin: settings.gstin,
      logoPath: settings.logoPath,
      orderNumber: order.orderNumber,
      orderType: order.orderType,
      createdAt: order.createdAt,
      customerName: order.customerNameSnapshot,
      customerMobile: order.customerMobileSnapshot,
      currencySymbol: settings.currencySymbol,
      items: (order.items ?? []).map((i) => ({
        name: i.productNameSnapshot,
        quantity: i.quantity,
        unitPricePaise: i.unitPricePaise,
        lineTotalPaise: i.lineTotalPaise,
      })),
      subtotalPaise: order.subtotalPaise,
      discountPaise: order.discountPaise,
      taxPaise: order.taxPaise,
      cgstPaise: order.cgstPaise,
      sgstPaise: order.sgstPaise,
      grandTotalPaise: order.grandTotalPaise,
      paymentMethod: order.paymentMethod,
      paymentStatus: order.paymentStatus,
      footerMessage: settings.receiptFooterMessage,
    };

    return { settings, kot, receipt };
  };

  const printOrderKot = async (orderId: number) => {
    const order = await getOrderById(orderId);
    if (!order) return { success: false, bytesWritten: 0, error: 'Order not found' };
    const { settings, kot } = await buildOrderPrintPayloads(order);
    const driver = createPrinterDriverFromSettings(settings);
    const result = await driver.printKot(kot);

    if (result.success) {
      await supabase
        .from('kot_tickets')
        .update({
          status: 'printed',
          printer_name: settings.printerName ?? settings.printerInterface,
          error_message: null,
          printed_at: new Date().toISOString(),
        })
        .eq('order_id', order.id);
      await supabase
        .from('orders')
        .update({
          kot_printed_count: order.kotPrintedCount + 1,
          updated_at: new Date().toISOString(),
        })
        .eq('id', order.id);
    }
    return result;
  };

  const printOrderReceipt = async (orderId: number) => {
    const order = await getOrderById(orderId);
    if (!order) return { success: false, bytesWritten: 0, error: 'Order not found' };
    if (order.paymentStatus !== 'paid') {
      return {
        success: false,
        bytesWritten: 0,
        error: 'Customer receipt can only be printed for paid orders',
      };
    }
    const { settings, receipt } = await buildOrderPrintPayloads(order);
    const driver = createPrinterDriverFromSettings(settings);
    const result = await driver.printCustomerReceipt(receipt);
    if (result.success) {
      await supabase
        .from('orders')
        .update({
          receipt_printed_count: order.receiptPrintedCount + 1,
          updated_at: new Date().toISOString(),
        })
        .eq('id', order.id);
    }
    return result;
  };

  const markOrderPaidVerified = async (input: {
    orderId: number;
    userId: number;
    provider: 'razorpay' | 'cashfree';
    verificationSource: 'webhook' | 'api_poll';
    idempotencyKey: string;
    gatewayPaymentId?: string | null;
    gatewayQrId?: string | null;
    gatewayOrderId?: string | null;
    rawVerifiedPayload?: string | null;
  }): Promise<Order> => {
    const order = await getOrderById(input.orderId);
    if (!order) throw new Error('Order not found');
    if (order.paymentStatus === 'paid' && order.status === 'completed') return order;

    await supabase.from('payments').upsert(
      {
        order_id: order.id,
        method: order.paymentMethod,
        provider: input.provider,
        amount_paise: order.grandTotalPaise,
        status: 'verified',
        idempotency_key: input.idempotencyKey,
        gateway_qr_id: input.gatewayQrId ?? null,
        gateway_payment_id: input.gatewayPaymentId ?? null,
        gateway_order_id: input.gatewayOrderId ?? null,
        verification_source: input.verificationSource,
        raw_verified_payload: input.rawVerifiedPayload ?? null,
        verified_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'idempotency_key' }
    );

    await supabase
      .from('orders')
      .update({
        status: 'completed',
        payment_status: 'paid',
        paid_at: order.paidAt ?? new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', order.id);

    if (!order.inventoryDeducted && order.items) {
      await deductInventoryForItems(
        order.id,
        order.orderNumber,
        order.items.map((i) => ({ productId: i.productId, quantity: i.quantity })),
        input.userId
      );
      await supabase
        .from('orders')
        .update({ inventory_deducted: true })
        .eq('id', order.id);
    }

    if (order.customerId) {
      const { data: cust } = await supabase
        .from('customers')
        .select('total_orders, total_spent_paise')
        .eq('id', order.customerId)
        .maybeSingle();
      if (cust) {
        await supabase
          .from('customers')
          .update({
            total_orders: Number(cust.total_orders ?? 0) + 1,
            total_spent_paise: Number(cust.total_spent_paise ?? 0) + order.grandTotalPaise,
            last_visit_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq('id', order.customerId);
      }
    }

    return (await getOrderById(order.id))!;
  };

  // Auth middleware
  const requireAuth = async (
    req: AuthedReq,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const token = header.slice('Bearer '.length).trim();
    const { data: sessionRow } = await supabase
      .from('sessions')
      .select('token, expires_at, user_id')
      .eq('token', token)
      .gt('expires_at', new Date().toISOString())
      .maybeSingle();

    if (!sessionRow) {
      res.status(401).json({ error: 'Invalid or expired session' });
      return;
    }

    const { data: userRow } = await supabase
      .from('users')
      .select('id, username, full_name, role, is_active, last_login_at, created_at, updated_at')
      .eq('id', sessionRow.user_id)
      .eq('is_active', true)
      .maybeSingle();

    if (!userRow) {
      res.status(401).json({ error: 'Invalid or expired session' });
      return;
    }

    req.authUser = mapUser(userRow);
    req.authToken = token;
    next();
  };

  const requireAdmin = (
    req: AuthedReq,
    res: Response,
    next: NextFunction
  ): void => {
    if (!req.authUser || req.authUser.role !== 'admin') {
      res.status(403).json({ error: 'Insufficient permissions for this action' });
      return;
    }
    next();
  };

  // Health & Diagnostics
  app.get('/api/health', async (_req, res) => {
    try {
      const settings = await getSettings();
      res.json({
        ok: true,
        service: 'ytp-cafe-pos-backend-supabase',
        database: 'supabase',
        cafeName: settings.cafeName,
        gstEnabled: settings.gstEnabled,
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      res.status(503).json({
        ok: false,
        database: 'supabase',
        error: err instanceof Error ? err.message : 'Supabase unavailable',
      });
    }
  });

  app.get('/api/diagnostics/db', requireAuth, requireAdmin, async (_req, res) => {
    const [{ count: userCount }, { count: activeUserCount }, { count: orderCount }, { count: productCount }] =
      await Promise.all([
        supabase.from('users').select('*', { count: 'exact', head: true }),
        supabase.from('users').select('*', { count: 'exact', head: true }).eq('is_active', true),
        supabase.from('orders').select('*', { count: 'exact', head: true }),
        supabase.from('products').select('*', { count: 'exact', head: true }).eq('is_deleted', false),
      ]);
    res.json({
      dbPath: 'supabase://doefvpazqfudrnqkktov',
      resolutionSource: 'supabase_cloud',
      exists: true,
      connectionOk: true,
      usersTableExists: true,
      userCount: userCount ?? 0,
      activeUserCount: activeUserCount ?? 0,
      orderCount: orderCount ?? 0,
      activeProductCount: productCount ?? 0,
    });
  });

  // Auth
  app.post('/api/auth/login', loginRateLimiter, async (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' });
      return;
    }

    const { data: userRow } = await supabase
      .from('users')
      .select('*')
      .ilike('username', parsed.data.username.trim())
      .limit(1)
      .maybeSingle();

    if (!userRow || !userRow.is_active || !verifyPassword(parsed.data.password, String(userRow.password_hash))) {
      console.warn(
        `[auth] Supabase login failed: reason=${
          !userRow ? 'user_not_found' : !userRow.is_active ? 'user_inactive' : 'invalid_password'
        }`
      );
      res.status(401).json({ error: 'Invalid username or password' });
      return;
    }

    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + SESSION_TTL_HOURS * 3600 * 1000).toISOString();
    const now = new Date().toISOString();

    await supabase.from('sessions').insert({
      token,
      user_id: userRow.id,
      expires_at: expiresAt,
    });
    await supabase
      .from('users')
      .update({ last_login_at: now, updated_at: now })
      .eq('id', userRow.id);
    await logActivity({
      userId: Number(userRow.id),
      action: 'user.login',
      entityType: 'user',
      entityId: String(userRow.id),
      details: { username: userRow.username },
    });

    res.json({
      token,
      expiresAt,
      user: mapUser({ ...userRow, last_login_at: now, updated_at: now }),
    });
  });

  app.post('/api/auth/logout', requireAuth, async (req: AuthedReq, res) => {
    if (req.authToken) {
      await supabase.from('sessions').delete().eq('token', req.authToken);
    }
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedReq, res) => {
    res.json({ user: req.authUser });
  });

  // Settings
  app.get('/api/settings', requireAuth, async (_req, res) => {
    res.json(await getSettings());
  });

  app.patch('/api/settings', requireAuth, requireAdmin, async (req: AuthedReq, res) => {
    const parsed = updateSettingsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid settings' });
      return;
    }
    const map: Record<string, string> = {
      cafeName: 'cafe_name',
      address: 'address',
      phone: 'phone',
      email: 'email',
      logoPath: 'logo_path',
      gstEnabled: 'gst_enabled',
      gstin: 'gstin',
      defaultGstRateBps: 'default_gst_rate_bps',
      taxInclusive: 'tax_inclusive',
      receiptFooterMessage: 'receipt_footer_message',
      kotHeaderNote: 'kot_header_note',
      currencySymbol: 'currency_symbol',
      orderIdPrefix: 'order_id_prefix',
      printerName: 'printer_name',
      printerInterface: 'printer_interface',
      printerIp: 'printer_ip',
      printerPort: 'printer_port',
      printerPaperWidthMm: 'printer_paper_width_mm',
      printerAutoCut: 'printer_auto_cut',
      printerPrintKotAuto: 'printer_print_kot_auto',
      printerPrintReceiptAuto: 'printer_print_receipt_auto',
      paymentGatewayProvider: 'payment_gateway_provider',
      cloudRelayEnabled: 'cloud_relay_enabled',
      cloudRelayUrl: 'cloud_relay_url',
      backupAutoDaily: 'backup_auto_daily',
      backupDirPath: 'backup_dir_path',
      backupRetentionDays: 'backup_retention_days',
    };
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    for (const [k, v] of Object.entries(parsed.data)) {
      if (map[k] && v !== undefined) patch[map[k]] = v;
    }
    const { data, error } = await supabase
      .from('cafe_settings')
      .update(patch)
      .eq('id', 1)
      .select('*')
      .single();
    if (error || !data) {
      res.status(400).json({ error: error?.message ?? 'Failed to update settings' });
      return;
    }
    await logActivity({
      userId: req.authUser!.id,
      action: 'settings.update',
      entityType: 'cafe_settings',
      entityId: '1',
      details: { updatedKeys: Object.keys(parsed.data) },
    });
    res.json(mapSettings(data));
  });

  // Users
  app.get('/api/users', requireAuth, requireAdmin, async (_req, res) => {
    const { data } = await supabase
      .from('users')
      .select('id, username, full_name, role, is_active, last_login_at, created_at, updated_at')
      .order('role', { ascending: true })
      .order('full_name', { ascending: true });
    res.json((data ?? []).map(mapUser));
  });

  app.post('/api/users', requireAuth, requireAdmin, async (req: AuthedReq, res) => {
    const parsed = createUserSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid user data' });
      return;
    }
    const { data, error } = await supabase
      .from('users')
      .insert({
        username: parsed.data.username.trim(),
        full_name: parsed.data.fullName.trim(),
        role: parsed.data.role,
        password_hash: hashPassword(parsed.data.password),
        is_active: true,
      })
      .select('id, username, full_name, role, is_active, last_login_at, created_at, updated_at')
      .single();
    if (error || !data) {
      res.status(409).json({ error: error?.message ?? 'Username already exists' });
      return;
    }
    await logActivity({
      userId: req.authUser!.id,
      action: 'user.create',
      entityType: 'user',
      entityId: String(data.id),
      details: { username: data.username, role: data.role },
    });
    res.status(201).json(mapUser(data));
  });

  app.patch('/api/users/:id/status', requireAuth, requireAdmin, async (req: AuthedReq, res) => {
    const targetId = Number.parseInt(String(req.params.id), 10);
    if (Number.isNaN(targetId)) {
      res.status(400).json({ error: 'Invalid user id' });
      return;
    }
    if (targetId === req.authUser!.id) {
      res.status(400).json({ error: 'You cannot deactivate your own account' });
      return;
    }
    const isActive = Boolean(req.body?.isActive);
    const { data, error } = await supabase
      .from('users')
      .update({ is_active: isActive, updated_at: new Date().toISOString() })
      .eq('id', targetId)
      .select('id, username, full_name, role, is_active, last_login_at, created_at, updated_at')
      .maybeSingle();
    if (error || !data) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    if (!isActive) {
      await supabase.from('sessions').delete().eq('user_id', targetId);
    }
    res.json(mapUser(data));
  });

  app.get('/api/activity-logs', requireAuth, requireAdmin, async (_req, res) => {
    const { data } = await supabase
      .from('activity_logs')
      .select('*')
      .order('id', { ascending: false })
      .limit(100);
    const logs: ActivityLog[] = (data ?? []).map((r) => ({
      id: Number(r.id),
      userId: r.user_id !== null ? Number(r.user_id) : null,
      action: String(r.action),
      entityType: (r.entity_type as string | null) ?? null,
      entityId: (r.entity_id as string | null) ?? null,
      detailsJson: r.details_json ? JSON.stringify(r.details_json) : null,
      createdAt: String(r.created_at),
    }));
    res.json(logs);
  });

  // Dashboard
  app.get('/api/dashboard/summary', requireAuth, async (_req, res) => {
    const todayKey = localDateKey(new Date());
    const [{ data: orders }, { count: totalCustomers }, { data: lowProducts }, { data: lowIngredients }, { data: allItems }] =
      await Promise.all([
        supabase.from('orders').select('*').order('id', { ascending: false }),
        supabase.from('customers').select('*', { count: 'exact', head: true }),
        supabase.from('products').select('id, name, direct_stock_qty, low_stock_threshold').eq('is_deleted', false).eq('inventory_mode', 'direct'),
        supabase.from('ingredients').select('id, name, current_stock, low_stock_threshold, unit').eq('is_active', true),
        supabase.from('order_items').select('order_id, product_id, product_name_snapshot, quantity, line_total_paise'),
      ]);

    const orderList = orders ?? [];
    const paidOrderIds = new Set(
      orderList
        .filter((o) => o.status === 'completed' && o.payment_status === 'paid')
        .map((o) => Number(o.id))
    );

    const todayOrders = orderList.filter(
      (o) => localDateKey(new Date(String(o.created_at))) === todayKey
    );
    const todaySalesPaise = todayOrders
      .filter((o) => o.status === 'completed' && o.payment_status === 'paid')
      .reduce((s, o) => s + Number(o.grand_total_paise), 0);
    const todayTotalOrders = todayOrders.filter((o) => o.status !== 'cancelled').length;
    const todayPaidOrders = todayOrders.filter(
      (o) => o.status === 'completed' && o.payment_status === 'paid'
    ).length;

    const pendingOrders = orderList.filter(
      (o) => o.status === 'pending_payment' && o.payment_status === 'pending'
    );

    const bestMap = new Map<number, { productId: number; productName: string; totalQuantity: number; totalRevenuePaise: number }>();
    for (const item of allItems ?? []) {
      if (!paidOrderIds.has(Number(item.order_id))) continue;
      const pid = Number(item.product_id);
      const prev = bestMap.get(pid) ?? {
        productId: pid,
        productName: String(item.product_name_snapshot),
        totalQuantity: 0,
        totalRevenuePaise: 0,
      };
      prev.totalQuantity += Number(item.quantity);
      prev.totalRevenuePaise += Number(item.line_total_paise);
      bestMap.set(pid, prev);
    }

    const dailyRevenue = [];
    for (let offset = 13; offset >= 0; offset -= 1) {
      const dt = new Date();
      dt.setDate(dt.getDate() - offset);
      const key = localDateKey(dt);
      const dayOrders = orderList.filter(
        (o) =>
          o.status === 'completed' &&
          o.payment_status === 'paid' &&
          localDateKey(new Date(String(o.created_at))) === key
      );
      dailyRevenue.push({
        date: key,
        label: dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }),
        revenuePaise: dayOrders.reduce((s, o) => s + Number(o.grand_total_paise), 0),
        orderCount: dayOrders.length,
      });
    }

    const monthlyRevenue = [];
    for (let offset = 5; offset >= 0; offset -= 1) {
      const dt = new Date();
      dt.setDate(1);
      dt.setMonth(dt.getMonth() - offset);
      const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
      const mOrders = orderList.filter((o) => {
        if (o.status !== 'completed' || o.payment_status !== 'paid') return false;
        const od = new Date(String(o.created_at));
        return `${od.getFullYear()}-${String(od.getMonth() + 1).padStart(2, '0')}` === key;
      });
      monthlyRevenue.push({
        month: key,
        label: dt.toLocaleDateString('en-IN', { month: 'short', year: '2-digit' }),
        revenuePaise: mOrders.reduce((s, o) => s + Number(o.grand_total_paise), 0),
        orderCount: mOrders.length,
      });
    }

    const lowStockItems = [
      ...(lowIngredients ?? [])
        .filter((i) => Number(i.current_stock) <= Number(i.low_stock_threshold))
        .map((i) => ({
          itemType: 'ingredient' as const,
          id: Number(i.id),
          name: String(i.name),
          currentQty: Number(i.current_stock),
          threshold: Number(i.low_stock_threshold),
          unit: String(i.unit),
        })),
      ...(lowProducts ?? [])
        .filter((p) => Number(p.direct_stock_qty) <= Number(p.low_stock_threshold))
        .map((p) => ({
          itemType: 'product' as const,
          id: Number(p.id),
          name: String(p.name),
          currentQty: Number(p.direct_stock_qty),
          threshold: Number(p.low_stock_threshold),
          unit: 'pcs',
        })),
    ];

    res.json({
      todaySalesPaise,
      todayTotalOrders,
      todayPaidOrders,
      pendingPaymentsCount: pendingOrders.length,
      pendingPaymentsPaise: pendingOrders.reduce((s, o) => s + Number(o.grand_total_paise), 0),
      totalCustomers: totalCustomers ?? 0,
      bestSellingProducts: [...bestMap.values()]
        .sort((a, b) => b.totalQuantity - a.totalQuantity)
        .slice(0, 6),
      dailyRevenue,
      monthlyRevenue,
      lowStockItems,
      recentTransactions: orderList.slice(0, 10).map((r) => ({
        id: Number(r.id),
        orderNumber: String(r.order_number),
        orderType: String(r.order_type),
        paymentMethod: String(r.payment_method),
        paymentStatus: String(r.payment_status),
        status: String(r.status),
        grandTotalPaise: Number(r.grand_total_paise),
        customerName: (r.customer_name_snapshot as string | null) ?? null,
        createdAt: String(r.created_at),
      })),
    });
  });

  // Categories
  app.get('/api/categories', requireAuth, async (req, res) => {
    let q = supabase.from('categories').select('*').order('sort_order').order('name');
    if (req.query.includeInactive !== 'true') q = q.eq('is_active', true);
    const { data } = await q;
    res.json((data ?? []).map(mapCategory));
  });

  app.post('/api/categories', requireAuth, requireAdmin, async (req: AuthedReq, res) => {
    const parsed = categorySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid category' });
      return;
    }
    const { data, error } = await supabase
      .from('categories')
      .insert({
        name: parsed.data.name.trim(),
        description: parsed.data.description ?? null,
        sort_order: parsed.data.sortOrder,
        is_active: parsed.data.isActive,
      })
      .select('*')
      .single();
    if (error || !data) {
      res.status(409).json({ error: 'Category name already exists' });
      return;
    }
    res.status(201).json(mapCategory(data));
  });

  app.delete('/api/categories/:id', requireAuth, requireAdmin, async (req, res) => {
    const id = Number.parseInt(String(req.params.id), 10);
    const { count: activeCount } = await supabase
      .from('products')
      .select('*', { count: 'exact', head: true })
      .eq('category_id', id)
      .eq('is_deleted', false);
    if ((activeCount ?? 0) > 0) {
      res.status(409).json({
        error: `Cannot delete category: ${activeCount} active product(s) still belong to it.`,
      });
      return;
    }
    const { count: totalCount } = await supabase
      .from('products')
      .select('*', { count: 'exact', head: true })
      .eq('category_id', id);
    if ((totalCount ?? 0) > 0) {
      await supabase.from('categories').update({ is_active: false }).eq('id', id);
      res.json({ ok: true, deleted: false, deactivated: true });
      return;
    }
    await supabase.from('categories').delete().eq('id', id);
    res.json({ ok: true, deleted: true, deactivated: false });
  });

  // Products
  app.get('/api/products', requireAuth, async (req, res) => {
    let q = supabase
      .from('products')
      .select('*')
      .eq('is_deleted', false)
      .order('display_order', { ascending: true })
      .order('name', { ascending: true });
    if (req.query.categoryId) q = q.eq('category_id', Number(req.query.categoryId));
    if (req.query.includeUnavailable !== 'true') q = q.eq('is_available', true);
    const { data } = await q;
    res.json((data ?? []).map(mapProduct));
  });

  app.get('/api/products/search', requireAuth, async (req, res) => {
    const query = String(req.query.q ?? '');
    const [{ data: cats }, { data: prods }] = await Promise.all([
      supabase.from('categories').select('id, name'),
      supabase.from('products').select('*').eq('is_deleted', false).eq('is_available', true),
    ]);
    const catMap = new Map((cats ?? []).map((c) => [Number(c.id), String(c.name)]));
    res.json(smartSearchProducts((prods ?? []).map(mapProduct), query, catMap));
  });

  app.get('/api/products/:id', requireAuth, async (req, res) => {
    const { data } = await supabase
      .from('products')
      .select('*')
      .eq('id', Number(req.params.id))
      .eq('is_deleted', false)
      .maybeSingle();
    if (!data) {
      res.status(404).json({ error: 'Product not found' });
      return;
    }
    res.json(mapProduct(data));
  });

  app.post('/api/products', requireAuth, requireAdmin, async (req, res) => {
    const parsed = productSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid product' });
      return;
    }
    const { data, error } = await supabase
      .from('products')
      .insert({
        category_id: parsed.data.categoryId,
        sku: parsed.data.sku ?? null,
        name: parsed.data.name.trim(),
        normalized_name: normalizeSearchText(parsed.data.name),
        description: parsed.data.description ?? null,
        aliases: parsed.data.aliases ?? [],
        search_keywords: parsed.data.searchKeywords ?? '',
        display_order: parsed.data.displayOrder ?? 0,
        image_path: parsed.data.imagePath ?? null,
        selling_price_paise: parsed.data.sellingPricePaise,
        purchase_cost_paise: parsed.data.purchaseCostPaise,
        gst_rate_bps: parsed.data.gstRateBps,
        inventory_mode: parsed.data.inventoryMode,
        direct_stock_qty: parsed.data.directStockQty,
        low_stock_threshold: parsed.data.lowStockThreshold,
        is_available: parsed.data.isAvailable,
      })
      .select('*')
      .single();
    if (error || !data) {
      res.status(400).json({ error: error?.message ?? 'Failed to create product' });
      return;
    }
    res.status(201).json(mapProduct(data));
  });

  app.patch('/api/products/:id', requireAuth, requireAdmin, async (req, res) => {
    const id = Number(req.params.id);
    const parsed = productSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid product' });
      return;
    }
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (parsed.data.categoryId !== undefined) patch.category_id = parsed.data.categoryId;
    if (parsed.data.name !== undefined) {
      patch.name = parsed.data.name.trim();
      patch.normalized_name = normalizeSearchText(parsed.data.name);
    }
    if (parsed.data.description !== undefined) patch.description = parsed.data.description;
    if (parsed.data.aliases !== undefined) patch.aliases = parsed.data.aliases;
    if (parsed.data.searchKeywords !== undefined) patch.search_keywords = parsed.data.searchKeywords;
    if (parsed.data.imagePath !== undefined) patch.image_path = parsed.data.imagePath;
    if (parsed.data.sellingPricePaise !== undefined) patch.selling_price_paise = parsed.data.sellingPricePaise;
    if (parsed.data.purchaseCostPaise !== undefined) patch.purchase_cost_paise = parsed.data.purchaseCostPaise;
    if (parsed.data.gstRateBps !== undefined) patch.gst_rate_bps = parsed.data.gstRateBps;
    if (parsed.data.inventoryMode !== undefined) patch.inventory_mode = parsed.data.inventoryMode;
    if (parsed.data.directStockQty !== undefined) patch.direct_stock_qty = parsed.data.directStockQty;
    if (parsed.data.lowStockThreshold !== undefined) patch.low_stock_threshold = parsed.data.lowStockThreshold;
    if (parsed.data.isAvailable !== undefined) patch.is_available = parsed.data.isAvailable;

    const { data, error } = await supabase
      .from('products')
      .update(patch)
      .eq('id', id)
      .eq('is_deleted', false)
      .select('*')
      .maybeSingle();
    if (error || !data) {
      res.status(404).json({ error: 'Product not found' });
      return;
    }
    res.json(mapProduct(data));
  });

  app.delete('/api/products/:id', requireAuth, requireAdmin, async (req, res) => {
    const id = Number(req.params.id);
    await supabase
      .from('products')
      .update({ is_deleted: true, is_available: false, updated_at: new Date().toISOString() })
      .eq('id', id);
    res.json({ ok: true });
  });

  app.post('/api/uploads/product-image', requireAuth, requireAdmin, (req, res) => {
    const dataUrl = String(req.body?.dataUrl ?? '');
    const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
    if (!match) {
      res.status(400).json({ error: 'Invalid image data URL' });
      return;
    }
    const ext = ALLOWED_IMAGE_MIME[match[1]];
    if (!ext) {
      res.status(400).json({ error: 'Only PNG, JPEG, and WEBP images are supported' });
      return;
    }
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.length > 2 * 1024 * 1024) {
      res.status(400).json({ error: 'Image size must be 2 MB or smaller' });
      return;
    }
    const productsDir = path.join(uploadsDir, 'products');
    if (!fs.existsSync(productsDir)) fs.mkdirSync(productsDir, { recursive: true });
    const filename = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${ext}`;
    fs.writeFileSync(path.join(productsDir, filename), buffer);
    res.status(201).json({ imagePath: `/uploads/products/${filename}` });
  });

  // Ingredients & Recipes
  app.get('/api/ingredients', requireAuth, async (req, res) => {
    let q = supabase.from('ingredients').select('*').order('name');
    if (req.query.includeInactive !== 'true') q = q.eq('is_active', true);
    const { data } = await q;
    res.json((data ?? []).map(mapIngredient));
  });

  app.get('/api/ingredients/low-stock', requireAuth, async (_req, res) => {
    const { data } = await supabase.from('ingredients').select('*').eq('is_active', true);
    res.json(
      (data ?? [])
        .map(mapIngredient)
        .filter((i) => i.currentStock <= i.lowStockThreshold)
    );
  });

  app.post('/api/ingredients', requireAuth, requireAdmin, async (req, res) => {
    const parsed = ingredientSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid ingredient' });
      return;
    }
    const { data, error } = await supabase
      .from('ingredients')
      .insert({
        name: parsed.data.name.trim(),
        unit: parsed.data.unit,
        current_stock: parsed.data.currentStock,
        low_stock_threshold: parsed.data.lowStockThreshold,
        cost_per_unit_paise: parsed.data.costPerUnitPaise,
        is_active: parsed.data.isActive,
      })
      .select('*')
      .single();
    if (error || !data) {
      res.status(409).json({ error: 'Ingredient name already exists' });
      return;
    }
    res.status(201).json(mapIngredient(data));
  });

  app.get('/api/products/:id/recipe', requireAuth, async (req, res) => {
    const productId = Number(req.params.id);
    const { data } = await supabase
      .from('product_recipes')
      .select('id, product_id, ingredient_id, quantity_required, ingredients(name, unit)')
      .eq('product_id', productId);
    const result: ProductRecipeItem[] = (data ?? []).map((r) => {
      const ing = r.ingredients as unknown as { name: string; unit: Ingredient['unit'] } | null;
      return {
        id: Number(r.id),
        productId: Number(r.product_id),
        ingredientId: Number(r.ingredient_id),
        ingredientName: ing?.name,
        ingredientUnit: ing?.unit,
        quantityRequired: Number(r.quantity_required),
      };
    });
    res.json(result);
  });

  app.put('/api/products/:id/recipe', requireAuth, requireAdmin, async (req, res) => {
    const productId = Number(req.params.id);
    const parsed = z.array(recipeItemInputSchema).safeParse(req.body?.items);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid recipe items' });
      return;
    }
    await supabase.from('product_recipes').delete().eq('product_id', productId);
    if (parsed.data.length > 0) {
      await supabase.from('product_recipes').insert(
        parsed.data.map((i) => ({
          product_id: productId,
          ingredient_id: i.ingredientId,
          quantity_required: i.quantityRequired,
        }))
      );
    }
    await supabase
      .from('products')
      .update({ inventory_mode: parsed.data.length > 0 ? 'recipe' : 'none' })
      .eq('id', productId);
    res.json({ ok: true });
  });

  app.post('/api/inventory/adjust', requireAuth, requireAdmin, async (req: AuthedReq, res) => {
    const parsed = stockAdjustmentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid stock adjustment' });
      return;
    }
    const { itemType, itemId, deltaQty, reason, notes } = parsed.data;
    let newBalance = 0;
    if (itemType === 'product') {
      const { data } = await supabase.from('products').select('direct_stock_qty').eq('id', itemId).maybeSingle();
      if (!data) {
        res.status(404).json({ error: 'Product not found' });
        return;
      }
      newBalance = Number((Number(data.direct_stock_qty) + deltaQty).toFixed(4));
      if (newBalance < 0) {
        res.status(400).json({ error: 'Resulting stock cannot be negative' });
        return;
      }
      await supabase.from('products').update({ direct_stock_qty: newBalance }).eq('id', itemId);
    } else {
      const { data } = await supabase.from('ingredients').select('current_stock').eq('id', itemId).maybeSingle();
      if (!data) {
        res.status(404).json({ error: 'Ingredient not found' });
        return;
      }
      newBalance = Number((Number(data.current_stock) + deltaQty).toFixed(4));
      if (newBalance < 0) {
        res.status(400).json({ error: 'Resulting stock cannot be negative' });
        return;
      }
      await supabase.from('ingredients').update({ current_stock: newBalance }).eq('id', itemId);
    }
    const { data: mov } = await supabase
      .from('stock_movements')
      .insert({
        item_type: itemType,
        product_id: itemType === 'product' ? itemId : null,
        ingredient_id: itemType === 'ingredient' ? itemId : null,
        change_qty: deltaQty,
        balance_after: newBalance,
        reason,
        notes: notes ?? null,
        created_by_user_id: req.authUser!.id,
      })
      .select('*')
      .single();
    res.status(201).json(mov);
  });

  app.get('/api/inventory/movements', requireAuth, async (_req, res) => {
    const { data } = await supabase
      .from('stock_movements')
      .select('*, products(name), ingredients(name, unit), users(full_name)')
      .order('id', { ascending: false })
      .limit(100);
    res.json(
      (data ?? []).map((r) => {
        const p = r.products as unknown as { name: string } | null;
        const i = r.ingredients as unknown as { name: string; unit: string } | null;
        const u = r.users as unknown as { full_name: string } | null;
        return {
          id: Number(r.id),
          itemType: r.item_type,
          itemName: r.item_type === 'product' ? p?.name ?? null : i?.name ?? null,
          unit: r.item_type === 'product' ? 'pcs' : i?.unit ?? null,
          changeQty: Number(r.change_qty),
          balanceAfter: Number(r.balance_after),
          reason: r.reason,
          notes: r.notes ?? null,
          userName: u?.full_name ?? null,
          createdAt: r.created_at,
        };
      })
    );
  });

  // Customers
  app.get('/api/customers', requireAuth, async (req, res) => {
    const q = String(req.query.q ?? '').trim();
    let query = supabase.from('customers').select('*').order('last_visit_at', { ascending: false }).limit(50);
    if (q) query = query.or(`name.ilike.%${q}%,mobile.ilike.%${q}%`);
    const { data } = await query;
    res.json((data ?? []).map(mapCustomer));
  });

  app.get('/api/customers/by-mobile/:mobile', requireAuth, async (req, res) => {
    const { data } = await supabase
      .from('customers')
      .select('*')
      .eq('mobile', String(req.params.mobile).trim())
      .maybeSingle();
    if (!data) {
      res.status(404).json({ error: 'Customer not found' });
      return;
    }
    res.json(mapCustomer(data));
  });

  app.get('/api/customers/:id', requireAuth, async (req, res) => {
    const id = Number(req.params.id);
    const { data: cust } = await supabase.from('customers').select('*').eq('id', id).maybeSingle();
    if (!cust) {
      res.status(404).json({ error: 'Customer not found' });
      return;
    }
    const { data: orders } = await supabase
      .from('orders')
      .select('id, order_number, order_type, payment_method, payment_status, status, grand_total_paise, created_at')
      .eq('customer_id', id)
      .order('id', { ascending: false })
      .limit(50);
    res.json({
      customer: mapCustomer(cust),
      orders: (orders ?? []).map((o) => ({
        id: Number(o.id),
        orderNumber: String(o.order_number),
        orderType: String(o.order_type),
        paymentMethod: String(o.payment_method),
        paymentStatus: String(o.payment_status),
        status: String(o.status),
        grandTotalPaise: Number(o.grand_total_paise),
        createdAt: String(o.created_at),
      })),
    });
  });

  app.post('/api/customers', requireAuth, async (req, res) => {
    const parsed = customerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid customer data' });
      return;
    }
    const mobile = parsed.data.mobile?.trim() || null;
    if (mobile) {
      const { data: existing } = await supabase
        .from('customers')
        .select('*')
        .eq('mobile', mobile)
        .maybeSingle();
      if (existing) {
        const { data: updated } = await supabase
          .from('customers')
          .update({
            name: parsed.data.name.trim(),
            email: parsed.data.email ?? existing.email,
            preferences: parsed.data.preferences ?? existing.preferences,
            whatsapp_consent: parsed.data.whatsappConsent,
            updated_at: new Date().toISOString(),
          })
          .eq('id', existing.id)
          .select('*')
          .single();
        res.status(201).json(mapCustomer(updated!));
        return;
      }
    }
    const { data, error } = await supabase
      .from('customers')
      .insert({
        name: parsed.data.name.trim(),
        mobile,
        email: parsed.data.email ?? null,
        preferences: parsed.data.preferences ?? null,
        whatsapp_consent: parsed.data.whatsappConsent,
      })
      .select('*')
      .single();
    if (error || !data) {
      res.status(400).json({ error: error?.message ?? 'Failed to save customer' });
      return;
    }
    res.status(201).json(mapCustomer(data));
  });

  // Orders
  app.get('/api/orders', requireAuth, async (req, res) => {
    const limit = Math.min(Math.max(Number(req.query.limit ?? 50), 1), 200);
    let q = supabase.from('orders').select('*').order('id', { ascending: false }).limit(limit);
    if (req.query.status) q = q.eq('status', String(req.query.status));
    if (req.query.search) {
      const s = String(req.query.search).trim();
      if (s) q = q.or(`order_number.ilike.%${s}%,customer_name_snapshot.ilike.%${s}%,customer_mobile_snapshot.ilike.%${s}%`);
    }
    const { data: orderRows } = await q;
    const ids = (orderRows ?? []).map((o) => Number(o.id));
    const itemsByOrder = new Map<number, OrderItem[]>();
    if (ids.length > 0) {
      const { data: items } = await supabase
        .from('order_items')
        .select('*')
        .in('order_id', ids)
        .order('id', { ascending: true });
      for (const row of items ?? []) {
        const oid = Number(row.order_id);
        const list = itemsByOrder.get(oid) ?? [];
        list.push(mapOrderItem(row));
        itemsByOrder.set(oid, list);
      }
    }
    res.json((orderRows ?? []).map((r) => mapOrder(r, itemsByOrder.get(Number(r.id)) ?? [])));
  });

  app.get('/api/orders/:id', requireAuth, async (req, res) => {
    const order = await getOrderById(Number(req.params.id));
    if (!order) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }
    res.json(order);
  });

  const recentIdempotencyKeys = new Map<string, { orderId: number; expiresAt: number }>();

  app.post('/api/orders', requireAuth, async (req: AuthedReq, res) => {
    const idempotencyKeyHeader =
      typeof req.headers['x-idempotency-key'] === 'string'
        ? req.headers['x-idempotency-key'].trim()
        : '';
    if (idempotencyKeyHeader) {
      const cached = recentIdempotencyKeys.get(idempotencyKeyHeader);
      if (cached && cached.expiresAt > Date.now()) {
        const existingOrder = await getOrderById(cached.orderId);
        if (existingOrder) {
          res.status(200).json(existingOrder);
          return;
        }
      }
    }

    const parsed = createOrderSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid order payload' });
      return;
    }

    try {
      const settings = await getSettings();
      const now = new Date();
      const dayPrefix = `${settings.orderIdPrefix}-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}-`;
      const { data: lastOrder } = await supabase
        .from('orders')
        .select('order_number')
        .like('order_number', `${dayPrefix}%`)
        .order('id', { ascending: false })
        .limit(1)
        .maybeSingle();
      let seq = 1;
      if (lastOrder?.order_number) {
        const suffix = Number.parseInt(String(lastOrder.order_number).slice(dayPrefix.length), 10);
        if (!Number.isNaN(suffix)) seq = suffix + 1;
      }
      const orderNumber = `${dayPrefix}${String(seq).padStart(4, '0')}`;

      let resolvedCustomerId = parsed.data.customerId ?? null;
      let resolvedCustomerName = parsed.data.customerName?.trim() || null;
      let resolvedCustomerMobile = parsed.data.customerMobile?.trim() || null;

      if (!resolvedCustomerId && (resolvedCustomerMobile || resolvedCustomerName)) {
        if (resolvedCustomerMobile) {
          const { data: found } = await supabase
            .from('customers')
            .select('id, name, mobile')
            .eq('mobile', resolvedCustomerMobile)
            .maybeSingle();
          if (found) {
            resolvedCustomerId = Number(found.id);
            resolvedCustomerName = resolvedCustomerName ?? String(found.name);
          }
        }
        if (!resolvedCustomerId) {
          const { data: createdCust } = await supabase
            .from('customers')
            .insert({
              name: resolvedCustomerName || 'Walk-in Customer',
              mobile: resolvedCustomerMobile,
              whatsapp_consent: parsed.data.whatsappConsent ?? false,
            })
            .select('id, name, mobile')
            .single();
          if (createdCust) {
            resolvedCustomerId = Number(createdCust.id);
            resolvedCustomerName = String(createdCust.name);
            resolvedCustomerMobile = (createdCust.mobile as string | null) ?? null;
          }
        }
      }

      const productIds = parsed.data.items.map((i) => i.productId);
      const { data: prodRows } = await supabase
        .from('products')
        .select('id, name, selling_price_paise, purchase_cost_paise, gst_rate_bps, is_available, is_deleted')
        .in('id', productIds);
      const prodMap = new Map((prodRows ?? []).map((p) => [Number(p.id), p]));

      let subtotalPaise = 0;
      const prepared = parsed.data.items.map((item) => {
        const prod = prodMap.get(item.productId);
        if (!prod || prod.is_deleted) throw new Error(`Product ${item.productId} does not exist`);
        if (!prod.is_available) throw new Error(`Product "${prod.name}" is currently unavailable`);
        const lineSubtotal = Number(prod.selling_price_paise) * item.quantity;
        subtotalPaise += lineSubtotal;
        return {
          productId: Number(prod.id),
          productName: String(prod.name),
          unitPricePaise: Number(prod.selling_price_paise),
          unitCostPaise: Number(prod.purchase_cost_paise ?? 0),
          quantity: item.quantity,
          gstRateBps: Number(prod.gst_rate_bps) > 0 ? Number(prod.gst_rate_bps) : settings.defaultGstRateBps,
          lineSubtotal,
          notes: item.notes ?? null,
        };
      });

      let discountPaise = 0;
      if (parsed.data.discountType === 'flat') {
        discountPaise = Math.min(parsed.data.discountValue, subtotalPaise);
      } else if (parsed.data.discountType === 'percent') {
        discountPaise = Math.round((subtotalPaise * Math.min(parsed.data.discountValue, 10000)) / 10000);
      }

      const taxableSubtotal = Math.max(0, subtotalPaise - discountPaise);
      let totalTaxPaise = 0;
      const lineTaxes = prepared.map((line) => {
        if (!settings.gstEnabled || line.gstRateBps <= 0 || subtotalPaise === 0) return 0;
        const share = Math.round((line.lineSubtotal / subtotalPaise) * taxableSubtotal);
        const tax = settings.taxInclusive
          ? Math.round(share - (share * 10000) / (10000 + line.gstRateBps))
          : Math.round((share * line.gstRateBps) / 10000);
        totalTaxPaise += tax;
        return tax;
      });
      const cgstPaise = Math.floor(totalTaxPaise / 2);
      const sgstPaise = totalTaxPaise - cgstPaise;
      const grandTotalPaise = settings.taxInclusive ? taxableSubtotal : taxableSubtotal + totalTaxPaise;
      const isImmediatePaid = parsed.data.paymentMethod !== 'upi';

      const { data: createdOrder, error: orderErr } = await supabase
        .from('orders')
        .insert({
          order_number: orderNumber,
          order_type: parsed.data.orderType,
          status: isImmediatePaid ? 'completed' : 'pending_payment',
          payment_method: parsed.data.paymentMethod,
          payment_status: isImmediatePaid ? 'paid' : 'pending',
          customer_id: resolvedCustomerId,
          customer_name_snapshot: resolvedCustomerName,
          customer_mobile_snapshot: resolvedCustomerMobile,
          subtotal_paise: subtotalPaise,
          discount_type: parsed.data.discountType,
          discount_value: parsed.data.discountValue,
          discount_paise: discountPaise,
          tax_paise: totalTaxPaise,
          cgst_paise: cgstPaise,
          sgst_paise: sgstPaise,
          grand_total_paise: grandTotalPaise,
          inventory_deducted: false,
          notes: parsed.data.notes ?? null,
          created_by_user_id: req.authUser!.id,
          paid_at: isImmediatePaid ? now.toISOString() : null,
        })
        .select('*')
        .single();

      if (orderErr || !createdOrder) {
        throw new Error(orderErr?.message ?? 'Failed to insert order');
      }

      const orderId = Number(createdOrder.id);
      await supabase.from('order_items').insert(
        prepared.map((line, i) => ({
          order_id: orderId,
          product_id: line.productId,
          product_name_snapshot: line.productName,
          unit_price_paise: line.unitPricePaise,
          unit_cost_paise: line.unitCostPaise,
          quantity: line.quantity,
          gst_rate_bps: settings.gstEnabled ? line.gstRateBps : 0,
          tax_paise: lineTaxes[i] ?? 0,
          line_total_paise: line.lineSubtotal,
          notes: line.notes,
        }))
      );

      await supabase.from('kot_tickets').insert({
        order_id: orderId,
        kot_number: `KOT-${orderNumber}`,
        status: 'pending',
      });

      if (isImmediatePaid) {
        await supabase.from('payments').insert({
          order_id: orderId,
          method: parsed.data.paymentMethod,
          provider: parsed.data.paymentMethod === 'cash' ? 'cash' : 'manual_card',
          amount_paise: grandTotalPaise,
          status: 'verified',
          idempotency_key: `local-${orderNumber}-${crypto.randomUUID()}`,
          verification_source: 'cashier_cash',
          verified_at: now.toISOString(),
        });
        await deductInventoryForItems(
          orderId,
          orderNumber,
          prepared.map((p) => ({ productId: p.productId, quantity: p.quantity })),
          req.authUser!.id
        );
        await supabase.from('orders').update({ inventory_deducted: true }).eq('id', orderId);

        if (resolvedCustomerId) {
          const { data: c } = await supabase
            .from('customers')
            .select('total_orders, total_spent_paise')
            .eq('id', resolvedCustomerId)
            .maybeSingle();
          if (c) {
            await supabase
              .from('customers')
              .update({
                total_orders: Number(c.total_orders ?? 0) + 1,
                total_spent_paise: Number(c.total_spent_paise ?? 0) + grandTotalPaise,
                last_visit_at: now.toISOString(),
              })
              .eq('id', resolvedCustomerId);
          }
        }
      }

      await logActivity({
        userId: req.authUser!.id,
        action: 'order.create',
        entityType: 'order',
        entityId: String(orderId),
        details: { orderNumber, paymentMethod: parsed.data.paymentMethod, grandTotalPaise },
      });

      const isServerlessCloud = process.env.VERCEL === '1';
      const canAutoPrint =
        !isServerlessCloud &&
        (settings.printerInterface === 'mock' ||
          (settings.printerInterface === 'windows_spooler' && Boolean(settings.printerName)) ||
          (settings.printerInterface === 'tcp_escpos' && Boolean(settings.printerIp)));

      if (canAutoPrint && settings.printerPrintKotAuto) {
        await printOrderKot(orderId);
      }
      if (canAutoPrint && settings.printerPrintReceiptAuto && isImmediatePaid) {
        await printOrderReceipt(orderId);
      }

      if (idempotencyKeyHeader) {
        recentIdempotencyKeys.set(idempotencyKeyHeader, {
          orderId,
          expiresAt: Date.now() + 30_000,
        });
      }

      res.status(201).json(await getOrderById(orderId));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create order' });
    }
  });

  app.post('/api/orders/:id/items', requireAuth, async (req: AuthedReq, res) => {
    const orderId = Number(req.params.id);
    const order = await getOrderById(orderId);
    if (!order) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }
    if (order.status === 'cancelled' || order.status === 'refunded') {
      res.status(400).json({ error: `Cannot add items to a ${order.status} order` });
      return;
    }
    const itemsSchema = z.object({
      items: z.array(z.object({ productId: z.number().int().positive(), quantity: z.number().int().positive().max(500) })).min(1),
    });
    const parsed = itemsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid items payload' });
      return;
    }

    const { data: prodRows } = await supabase
      .from('products')
      .select('id, name, selling_price_paise, purchase_cost_paise, gst_rate_bps')
      .in('id', parsed.data.items.map((i) => i.productId));
    const prodMap = new Map((prodRows ?? []).map((p) => [Number(p.id), p]));

    for (const item of parsed.data.items) {
      const prod = prodMap.get(item.productId);
      if (!prod) continue;
      const existing = order.items?.find((x) => x.productId === item.productId && !x.notes);
      if (existing) {
        const nextQty = existing.quantity + item.quantity;
        await supabase
          .from('order_items')
          .update({ quantity: nextQty, line_total_paise: existing.unitPricePaise * nextQty })
          .eq('id', existing.id);
      } else {
        await supabase.from('order_items').insert({
          order_id: orderId,
          product_id: Number(prod.id),
          product_name_snapshot: String(prod.name),
          unit_price_paise: Number(prod.selling_price_paise),
          unit_cost_paise: Number(prod.purchase_cost_paise ?? 0),
          quantity: item.quantity,
          gst_rate_bps: 0,
          tax_paise: 0,
          line_total_paise: Number(prod.selling_price_paise) * item.quantity,
        });
      }
    }

    const { data: allItems } = await supabase
      .from('order_items')
      .select('line_total_paise')
      .eq('order_id', orderId);
    const subtotalPaise = (allItems ?? []).reduce((s, r) => s + Number(r.line_total_paise), 0);
    let discountPaise = 0;
    if (order.discountType === 'flat') discountPaise = Math.min(order.discountValue, subtotalPaise);
    else if (order.discountType === 'percent') discountPaise = Math.round((subtotalPaise * Math.min(order.discountValue, 10000)) / 10000);
    const grandTotalPaise = Math.max(0, subtotalPaise - discountPaise);

    await supabase
      .from('orders')
      .update({
        subtotal_paise: subtotalPaise,
        discount_paise: discountPaise,
        grand_total_paise: grandTotalPaise,
        updated_at: new Date().toISOString(),
      })
      .eq('id', orderId);

    if (order.inventoryDeducted) {
      await deductInventoryForItems(orderId, order.orderNumber, parsed.data.items, req.authUser!.id);
    }

    res.json(await getOrderById(orderId));
  });

  app.post('/api/orders/:id/cancel', requireAuth, async (req: AuthedReq, res) => {
    const orderId = Number(req.params.id);
    const order = await getOrderById(orderId);
    if (!order) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }
    if (order.inventoryDeducted) {
      await reverseInventoryForOrder(orderId, order.orderNumber, req.authUser!.id, 'cancelled');
    }
    await supabase
      .from('orders')
      .update({
        status: 'cancelled',
        payment_status: order.paymentStatus === 'paid' ? 'refunded' : 'failed',
        cancelled_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', orderId);
    res.json(await getOrderById(orderId));
  });

  app.post('/api/orders/:id/refund', requireAuth, requireAdmin, async (req: AuthedReq, res) => {
    const orderId = Number(req.params.id);
    const order = await getOrderById(orderId);
    if (!order) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }
    if (order.inventoryDeducted) {
      await reverseInventoryForOrder(orderId, order.orderNumber, req.authUser!.id, 'refunded');
    }
    await supabase
      .from('orders')
      .update({
        status: 'refunded',
        payment_status: 'refunded',
        refunded_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', orderId);
    await supabase.from('payments').update({ status: 'refunded' }).eq('order_id', orderId).eq('status', 'verified');
    res.json(await getOrderById(orderId));
  });

  app.delete('/api/orders/:id', requireAuth, requireAdmin, async (req: AuthedReq, res) => {
    const orderId = Number(req.params.id);
    const order = await getOrderById(orderId);
    if (!order) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }
    if (order.inventoryDeducted) {
      await reverseInventoryForOrder(orderId, order.orderNumber, req.authUser!.id, 'cancelled');
    }
    if (order.paymentStatus === 'paid' && order.customerId) {
      const { data: cust } = await supabase
        .from('customers')
        .select('total_orders, total_spent_paise')
        .eq('id', order.customerId)
        .maybeSingle();
      if (cust) {
        await supabase
          .from('customers')
          .update({
            total_orders: Math.max(0, Number(cust.total_orders ?? 0) - 1),
            total_spent_paise: Math.max(
              0,
              Number(cust.total_spent_paise ?? 0) - order.grandTotalPaise
            ),
            updated_at: new Date().toISOString(),
          })
          .eq('id', order.customerId);
      }
    }
    await logActivity({
      userId: req.authUser!.id,
      action: 'order.delete',
      entityType: 'order',
      entityId: String(orderId),
      details: { orderNumber: order.orderNumber, grandTotalPaise: order.grandTotalPaise },
    });
    await supabase.from('orders').delete().eq('id', orderId);
    res.json({ ok: true, orderNumber: order.orderNumber });
  });

  app.post('/api/orders/:id/whatsapp-shared', requireAuth, async (req: AuthedReq, res) => {
    const orderId = Number(req.params.id);
    await supabase
      .from('orders')
      .update({ whatsapp_shared_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq('id', orderId);
    res.json(await getOrderById(orderId));
  });

  // Printer routes (local NGX TP900 hardware)
  app.get('/api/printer/detect', requireAuth, async (_req, res) => {
    const settings = await getSettings();
    const driver = createPrinterDriverFromSettings(settings);
    const printers = await driver.detectPrinters();
    const status = await driver.getStatus();
    res.json({ printers, status });
  });

  app.get('/api/printer/status', requireAuth, async (_req, res) => {
    const settings = await getSettings();
    const driver = createPrinterDriverFromSettings(settings);
    res.json(await driver.getStatus());
  });

  app.post('/api/printer/test-print', requireAuth, async (_req, res) => {
    const settings = await getSettings();
    const driver = createPrinterDriverFromSettings(settings);
    const result = await driver.printTestPage();
    res.status(result.success ? 200 : 400).json(result);
  });

  app.get('/api/orders/:id/preview', requireAuth, async (req, res) => {
    const order = await getOrderById(Number(req.params.id));
    if (!order) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }
    const { settings, kot, receipt } = await buildOrderPrintPayloads(order);
    res.json({
      kotText: formatKotPreviewText(kot, settings.printerPaperWidthMm),
      receiptText: formatReceiptPreviewText(receipt, settings.printerPaperWidthMm),
    });
  });

  app.get('/api/orders/:id/print-payload', requireAuth, async (req, res) => {
    const order = await getOrderById(Number(req.params.id));
    if (!order) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }
    const { settings, kot, receipt } = await buildOrderPrintPayloads(order);
    res.json({
      settings,
      kot,
      receipt,
      canPrintReceipt: order.paymentStatus === 'paid',
    });
  });

  app.post('/api/orders/:id/mark-printed', requireAuth, async (req, res) => {
    const order = await getOrderById(Number(req.params.id));
    if (!order) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }
    const type = req.body?.type;
    if (type !== 'kot' && type !== 'receipt') {
      res.status(400).json({ error: 'type must be "kot" or "receipt"' });
      return;
    }
    const now = new Date().toISOString();
    if (type === 'kot') {
      const settings = await getSettings();
      await supabase
        .from('kot_tickets')
        .update({
          status: 'printed',
          printer_name: settings.printerName ?? settings.printerInterface,
          error_message: null,
          printed_at: now,
        })
        .eq('order_id', order.id);
      await supabase
        .from('orders')
        .update({
          kot_printed_count: order.kotPrintedCount + 1,
          updated_at: now,
        })
        .eq('id', order.id);
    } else {
      await supabase
        .from('orders')
        .update({
          receipt_printed_count: order.receiptPrintedCount + 1,
          updated_at: now,
        })
        .eq('id', order.id);
    }
    res.json({ ok: true, order: await getOrderById(order.id) });
  });

  app.post('/api/orders/:id/print-kot', requireAuth, async (req, res) => {
    const result = await printOrderKot(Number(req.params.id));
    res.status(result.success ? 200 : 400).json(result);
  });

  app.post('/api/orders/:id/print-receipt', requireAuth, async (req, res) => {
    const result = await printOrderReceipt(Number(req.params.id));
    res.status(result.success ? 200 : 400).json(result);
  });

  // Payments (UPI Dynamic QR)
  app.get('/api/payments/config', requireAuth, async (_req, res) => {
    const settings = await getSettings();
    const gw = resolveGateway(settings);
    res.json({
      provider: gw?.provider ?? settings.paymentGatewayProvider,
      configured: gw?.isConfigured() ?? false,
      cloudRelayEnabled: settings.cloudRelayEnabled,
      cloudRelayConfigured: Boolean(settings.cloudRelayUrl || process.env.CLOUD_RELAY_URL),
    });
  });

  app.post('/api/payments/upi/create-qr', requireAuth, async (req: AuthedReq, res) => {
    const order = await getOrderById(Number(req.body?.orderId));
    if (!order) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }
    const settings = await getSettings();
    const gw = resolveGateway(settings);
    if (!gw || !gw.isConfigured()) {
      res.status(503).json({
        error: 'UPI payment gateway is not configured yet. Add gateway credentials in .env after merchant KYC approval.',
      });
      return;
    }
    try {
      const qr = await gw.createDynamicQr({
        orderId: order.id,
        orderNumber: order.orderNumber,
        amountPaise: order.grandTotalPaise,
        customerName: order.customerNameSnapshot,
        customerMobile: order.customerMobileSnapshot,
        description: `${settings.cafeName} ${order.orderNumber}`,
      });
      const { data: payRow } = await supabase
        .from('payments')
        .insert({
          order_id: order.id,
          method: 'upi',
          provider: gw.provider,
          amount_paise: order.grandTotalPaise,
          status: 'pending',
          idempotency_key: `upi-${gw.provider}-${order.orderNumber}-${crypto.randomUUID()}`,
          gateway_qr_id: qr.gatewayQrId,
          gateway_order_id: qr.gatewayOrderId ?? null,
          qr_payload: qr.qrPayload,
        })
        .select('*')
        .single();
      const qrDataUrl = await QRCode.toDataURL(qr.qrPayload, { width: 280, margin: 2 });
      res.status(201).json({ payment: payRow, qrDataUrl, expiresAt: qr.expiresAt });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'QR creation failed' });
    }
  });

  app.get('/api/payments/:paymentId/status', requireAuth, async (req: AuthedReq, res) => {
    const { data: payment } = await supabase
      .from('payments')
      .select('*')
      .eq('id', Number(req.params.paymentId))
      .maybeSingle();
    if (!payment) {
      res.status(404).json({ error: 'Payment not found' });
      return;
    }
    if (payment.status === 'verified') {
      res.json({
        payment,
        order: await getOrderById(Number(payment.order_id)),
        status: 'paid',
        source: payment.verification_source,
      });
      return;
    }
    const settings = await getSettings();
    const gw = resolveGateway(settings, payment.provider as PaymentGatewayProvider);
    if (!gw || !gw.isConfigured()) {
      res.json({ payment, status: 'pending' });
      return;
    }
    const result = await gw.fetchPaymentStatus({
      gatewayQrId: payment.gateway_qr_id as string | null,
      gatewayOrderId: payment.gateway_order_id as string | null,
    });
    if (result.status === 'paid' && result.gatewayPaymentId) {
      const updated = await markOrderPaidVerified({
        orderId: Number(payment.order_id),
        userId: req.authUser!.id,
        provider: gw.provider,
        verificationSource: 'api_poll',
        idempotencyKey: String(payment.idempotency_key),
        gatewayPaymentId: result.gatewayPaymentId,
        gatewayQrId: payment.gateway_qr_id as string | null,
        gatewayOrderId: payment.gateway_order_id as string | null,
        rawVerifiedPayload: result.raw ? JSON.stringify(result.raw) : null,
      });
      if (settings.printerPrintReceiptAuto && updated.receiptPrintedCount === 0) {
        await printOrderReceipt(updated.id);
      }
      res.json({ status: 'paid', source: 'api_poll', order: await getOrderById(updated.id) });
      return;
    }
    res.json({ payment, status: result.status });
  });

  // Authenticated webhook receiver (HMAC-SHA256 verified against raw body)
  app.post('/api/payments/webhook/:provider', async (req: AuthedReq, res) => {
    const provider = String(req.params.provider) as PaymentGatewayProvider;
    if (provider !== 'razorpay' && provider !== 'cashfree') {
      res.status(400).json({ error: 'Unsupported payment webhook provider' });
      return;
    }

    const settings = await getSettings();
    const gw = resolveGateway(settings, provider);
    if (!gw) {
      res.status(503).json({ error: `Provider ${provider} is not configured` });
      return;
    }

    const rawBody = req.rawBody ?? JSON.stringify(req.body ?? {});
    const headers: Record<string, string | undefined> = {};
    for (const [k, v] of Object.entries(req.headers)) {
      headers[k.toLowerCase()] = Array.isArray(v) ? v[0] : v;
    }

    const verified = gw.verifyWebhookSignature({ rawBody, headers });
    if (!verified.valid) {
      await logActivity({
        action: 'payment.webhook_rejected',
        entityType: 'payment_webhook',
        details: { provider, reason: verified.error ?? 'invalid_signature' },
      });
      res.status(401).json({ error: verified.error ?? 'Invalid signature' });
      return;
    }

    if (verified.status === 'ignored') {
      res.json({ ok: true, ignored: true, eventType: verified.eventType });
      return;
    }

    let paymentRow: Record<string, unknown> | null = null;
    if (verified.gatewayQrId) {
      const { data } = await supabase
        .from('payments')
        .select('*')
        .eq('gateway_qr_id', verified.gatewayQrId)
        .maybeSingle();
      paymentRow = data;
    }
    if (!paymentRow && verified.gatewayOrderId) {
      const { data } = await supabase
        .from('payments')
        .select('*')
        .eq('gateway_order_id', verified.gatewayOrderId)
        .maybeSingle();
      paymentRow = data;
    }

    let targetOrderId = paymentRow ? Number(paymentRow.order_id) : undefined;
    if (!targetOrderId && verified.orderNumber) {
      const { data: orderRow } = await supabase
        .from('orders')
        .select('id')
        .eq('order_number', verified.orderNumber)
        .maybeSingle();
      targetOrderId = orderRow ? Number(orderRow.id) : undefined;
    }

    if (!targetOrderId) {
      res.status(404).json({ error: 'Matching order not found for webhook' });
      return;
    }

    const order = await getOrderById(targetOrderId);
    if (!order) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }

    if (
      verified.amountPaise !== null &&
      verified.amountPaise !== undefined &&
      verified.amountPaise !== order.grandTotalPaise
    ) {
      await logActivity({
        action: 'payment.webhook_amount_mismatch',
        entityType: 'order',
        entityId: String(order.id),
        details: {
          expectedPaise: order.grandTotalPaise,
          receivedPaise: verified.amountPaise,
        },
      });
      res.status(400).json({ error: 'Payment amount mismatch' });
      return;
    }

    if (verified.gatewayPaymentId) {
      const { data: dup } = await supabase
        .from('payments')
        .select('id, order_id')
        .eq('gateway_payment_id', verified.gatewayPaymentId)
        .eq('status', 'verified')
        .maybeSingle();
      if (dup && Number(dup.order_id) !== order.id) {
        res.status(409).json({ error: 'Duplicate gateway payment ID' });
        return;
      }
    }

    if (verified.status === 'failed') {
      if (paymentRow && paymentRow.status !== 'verified') {
        await supabase
          .from('payments')
          .update({ status: 'failed', updated_at: new Date().toISOString() })
          .eq('id', Number(paymentRow.id));
      }
      res.json({ ok: true, status: 'failed', orderId: order.id });
      return;
    }

    const updatedOrder = await markOrderPaidVerified({
      orderId: order.id,
      userId: order.createdByUserId,
      provider,
      verificationSource: 'webhook',
      idempotencyKey:
        (paymentRow?.idempotency_key as string | undefined) ??
        `wh-${provider}-${verified.gatewayPaymentId ?? order.orderNumber}`,
      gatewayQrId:
        verified.gatewayQrId ?? (paymentRow?.gateway_qr_id as string | null) ?? null,
      gatewayOrderId:
        verified.gatewayOrderId ??
        (paymentRow?.gateway_order_id as string | null) ??
        null,
      gatewayPaymentId: verified.gatewayPaymentId ?? null,
      rawVerifiedPayload: verified.rawPayload ?? null,
    });

    if (settings.printerPrintReceiptAuto && updatedOrder.receiptPrintedCount === 0) {
      await printOrderReceipt(updatedOrder.id);
    }

    res.json({ ok: true, status: 'paid', orderId: order.id });
  });

  // Reports & Expenses
  const buildReport = async (fromDate: string, toDate: string): Promise<SalesReportSummary> => {
    const [{ data: orders }, { data: items }, { data: expenses }] = await Promise.all([
      supabase.from('orders').select('*').eq('status', 'completed').eq('payment_status', 'paid'),
      supabase.from('order_items').select('*'),
      supabase.from('expenses').select('*').gte('expense_date', fromDate).lte('expense_date', toDate).order('expense_date', { ascending: false }),
    ]);

    const filteredOrders = (orders ?? []).filter((o) => {
      const d = localDateKey(new Date(String(o.created_at)));
      return d >= fromDate && d <= toDate;
    });
    const orderIds = new Set(filteredOrders.map((o) => Number(o.id)));
    const relevantItems = (items ?? []).filter((i) => orderIds.has(Number(i.order_id)));

    const grossSubtotalPaise = filteredOrders.reduce((s, o) => s + Number(o.subtotal_paise), 0);
    const totalDiscountPaise = filteredOrders.reduce((s, o) => s + Number(o.discount_paise), 0);
    const totalTaxPaise = filteredOrders.reduce((s, o) => s + Number(o.tax_paise), 0);
    const totalCgstPaise = filteredOrders.reduce((s, o) => s + Number(o.cgst_paise), 0);
    const totalSgstPaise = filteredOrders.reduce((s, o) => s + Number(o.sgst_paise), 0);
    const netSalesPaise = filteredOrders.reduce((s, o) => s + Number(o.grand_total_paise), 0);
    const estimatedCogsPaise = relevantItems.reduce(
      (s, i) => s + Number(i.unit_cost_paise ?? 0) * Number(i.quantity),
      0
    );
    const expList = (expenses ?? []).map((e) => ({
      id: Number(e.id),
      title: String(e.title),
      category: e.category as ExpenseCategory,
      amountPaise: Number(e.amount_paise),
      expenseDate: String(e.expense_date),
      notes: (e.notes as string | null) ?? null,
      createdByUserId: Number(e.created_by_user_id),
      createdAt: String(e.created_at),
    }));
    const totalExpensesPaise = expList.reduce((s, e) => s + e.amountPaise, 0);
    const estimatedGrossProfitPaise = Math.max(0, grossSubtotalPaise - totalDiscountPaise) - estimatedCogsPaise;

    const payMap = new Map<string, { method: string; orderCount: number; amountPaise: number }>();
    for (const o of filteredOrders) {
      const m = String(o.payment_method);
      const prev = payMap.get(m) ?? { method: m, orderCount: 0, amountPaise: 0 };
      prev.orderCount += 1;
      prev.amountPaise += Number(o.grand_total_paise);
      payMap.set(m, prev);
    }

    const prodMap = new Map<number, { productId: number; productName: string; quantity: number; revenuePaise: number; cogsPaise: number; grossProfitPaise: number }>();
    for (const i of relevantItems) {
      const pid = Number(i.product_id);
      const prev = prodMap.get(pid) ?? {
        productId: pid,
        productName: String(i.product_name_snapshot),
        quantity: 0,
        revenuePaise: 0,
        cogsPaise: 0,
        grossProfitPaise: 0,
      };
      const cogs = Number(i.unit_cost_paise ?? 0) * Number(i.quantity);
      prev.quantity += Number(i.quantity);
      prev.revenuePaise += Number(i.line_total_paise);
      prev.cogsPaise += cogs;
      prev.grossProfitPaise = prev.revenuePaise - prev.cogsPaise;
      prodMap.set(pid, prev);
    }

    return {
      fromDate,
      toDate,
      totalOrders: filteredOrders.length,
      grossSubtotalPaise,
      totalDiscountPaise,
      totalTaxPaise,
      totalCgstPaise,
      totalSgstPaise,
      netSalesPaise,
      averageOrderValuePaise: filteredOrders.length > 0 ? Math.round(netSalesPaise / filteredOrders.length) : 0,
      estimatedCogsPaise,
      totalExpensesPaise,
      estimatedGrossProfitPaise,
      estimatedNetProfitPaise: estimatedGrossProfitPaise - totalExpensesPaise,
      paymentBreakdown: [...payMap.values()],
      productSales: [...prodMap.values()].sort((a, b) => b.revenuePaise - a.revenuePaise),
      expensesByCategory: [],
      expenses: expList,
    };
  };

  app.get('/api/reports/summary', requireAuth, async (req, res) => {
    const today = localDateKey(new Date());
    const from = String(req.query.from || today);
    const to = String(req.query.to || today);
    res.json(await buildReport(from, to));
  });

  app.get('/api/reports/export/excel', requireAuth, async (req, res) => {
    const today = localDateKey(new Date());
    const from = String(req.query.from || today);
    const to = String(req.query.to || today);
    const buffer = await buildReportExcelBuffer(await buildReport(from, to), await getSettings());
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="ytp-cafe-report-${from}-to-${to}.xlsx"`);
    res.send(buffer);
  });

  app.get('/api/reports/export/pdf', requireAuth, async (req, res) => {
    const today = localDateKey(new Date());
    const from = String(req.query.from || today);
    const to = String(req.query.to || today);
    const buffer = await buildReportPdfBuffer(await buildReport(from, to), await getSettings());
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="ytp-cafe-report-${from}-to-${to}.pdf"`);
    res.send(buffer);
  });

  app.post('/api/expenses', requireAuth, async (req: AuthedReq, res) => {
    const parsed = expenseSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid expense' });
      return;
    }
    const { data, error } = await supabase
      .from('expenses')
      .insert({
        title: parsed.data.title.trim(),
        category: parsed.data.category,
        amount_paise: parsed.data.amountPaise,
        expense_date: parsed.data.expenseDate,
        notes: parsed.data.notes ?? null,
        created_by_user_id: req.authUser!.id,
      })
      .select('*')
      .single();
    if (error || !data) {
      res.status(400).json({ error: error?.message ?? 'Failed to add expense' });
      return;
    }
    res.status(201).json(data);
  });

  app.delete('/api/expenses/:id', requireAuth, requireAdmin, async (req, res) => {
    await supabase.from('expenses').delete().eq('id', Number(req.params.id));
    res.json({ ok: true });
  });

  app.get('/api/backups', requireAuth, requireAdmin, async (_req, res) => {
    const { data } = await supabase.from('backup_logs').select('*').order('id', { ascending: false }).limit(50);
    res.json({
      defaultBackupDir: 'Supabase Managed Cloud Backups (PITR / Daily Snapshots)',
      logs: (data ?? []).map((b) => ({
        id: Number(b.id),
        backupType: b.backup_type,
        filePath: b.file_path,
        fileSizeBytes: Number(b.file_size_bytes),
        checksumSha256: b.checksum_sha256,
        status: b.status,
        errorMessage: b.error_message,
        createdByUserId: b.created_by_user_id,
        createdAt: b.created_at,
      })),
    });
  });

  app.use(safeErrorHandler);

  return app;
}

export function startSupabaseApiServer(
  supabase: SupabaseClient,
  port: number,
  options: SupabaseServerOptions = {}
): Promise<{ server: http.Server; port: number }> {
  const app = createSupabaseApiApp(supabase, options);
  const host = options.host ?? '127.0.0.1';
  return new Promise((resolve, reject) => {
    const server = app.listen(port, host, () => {
      const address = server.address();
      const resolvedPort =
        typeof address === 'object' && address ? address.port : port;
      resolve({ server, port: resolvedPort });
    });
    server.on('error', reject);
  });
}
