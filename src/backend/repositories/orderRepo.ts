import crypto from 'node:crypto';
import type { SqliteDatabase } from '../db/connection';
import type {
  DiscountType,
  Order,
  OrderItem,
  OrderStatus,
  OrderType,
  PaymentMethod,
  PaymentStatus,
} from '../../shared/types';
import { getSettings } from './settingsRepo';
import { upsertCustomerByMobile } from './customerRepo';
import {
  deductInventoryForItems,
  deductInventoryForOrder,
  reverseInventoryForOrder,
} from '../services/inventoryService';

interface OrderRow {
  id: number;
  order_number: string;
  order_type: OrderType;
  status: OrderStatus;
  payment_method: PaymentMethod;
  payment_status: PaymentStatus;
  customer_id: number | null;
  customer_name_snapshot: string | null;
  customer_mobile_snapshot: string | null;
  subtotal_paise: number;
  discount_type: DiscountType;
  discount_value: number;
  discount_paise: number;
  tax_paise: number;
  cgst_paise: number;
  sgst_paise: number;
  grand_total_paise: number;
  inventory_deducted: number;
  kot_printed_count: number;
  receipt_printed_count: number;
  whatsapp_shared_at: string | null;
  notes: string | null;
  created_by_user_id: number;
  paid_at: string | null;
  cancelled_at: string | null;
  refunded_at: string | null;
  created_at: string;
  updated_at: string;
}

interface OrderItemRow {
  id: number;
  order_id: number;
  product_id: number;
  product_name_snapshot: string;
  unit_price_paise: number;
  unit_cost_paise: number;
  quantity: number;
  gst_rate_bps: number;
  tax_paise: number;
  line_total_paise: number;
  notes: string | null;
}

function mapOrderItem(row: OrderItemRow): OrderItem {
  return {
    id: row.id,
    orderId: row.order_id,
    productId: row.product_id,
    productNameSnapshot: row.product_name_snapshot,
    unitPricePaise: row.unit_price_paise,
    unitCostPaise: row.unit_cost_paise,
    quantity: row.quantity,
    gstRateBps: row.gst_rate_bps,
    taxPaise: row.tax_paise,
    lineTotalPaise: row.line_total_paise,
    notes: row.notes,
  };
}

function mapOrder(row: OrderRow, items?: OrderItem[]): Order {
  return {
    id: row.id,
    orderNumber: row.order_number,
    orderType: row.order_type,
    status: row.status,
    paymentMethod: row.payment_method,
    paymentStatus: row.payment_status,
    customerId: row.customer_id,
    customerNameSnapshot: row.customer_name_snapshot,
    customerMobileSnapshot: row.customer_mobile_snapshot,
    subtotalPaise: row.subtotal_paise,
    discountType: row.discount_type,
    discountValue: row.discount_value,
    discountPaise: row.discount_paise,
    taxPaise: row.tax_paise,
    cgstPaise: row.cgst_paise,
    sgstPaise: row.sgst_paise,
    grandTotalPaise: row.grand_total_paise,
    inventoryDeducted: row.inventory_deducted === 1,
    kotPrintedCount: row.kot_printed_count,
    receiptPrintedCount: row.receipt_printed_count,
    whatsappSharedAt: row.whatsapp_shared_at,
    notes: row.notes,
    createdByUserId: row.created_by_user_id,
    paidAt: row.paid_at,
    cancelledAt: row.cancelled_at,
    refundedAt: row.refunded_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    items,
  };
}

function generateNextOrderNumber(db: SqliteDatabase, prefix: string): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const dayPrefix = `${prefix}-${y}${m}${d}-`;

  const last = db
    .prepare(
      'SELECT order_number FROM orders WHERE order_number LIKE ? ORDER BY id DESC LIMIT 1'
    )
    .get(`${dayPrefix}%`) as { order_number: string } | undefined;

  let nextSeq = 1;
  if (last) {
    const suffix = last.order_number.slice(dayPrefix.length);
    const parsed = Number.parseInt(suffix, 10);
    if (!Number.isNaN(parsed)) {
      nextSeq = parsed + 1;
    }
  }

  return `${dayPrefix}${String(nextSeq).padStart(4, '0')}`;
}

export interface CreateOrderInput {
  orderType: OrderType;
  paymentMethod: PaymentMethod;
  customerId?: number | null;
  customerName?: string | null;
  customerMobile?: string | null;
  whatsappConsent?: boolean;
  discountType?: DiscountType;
  discountValue?: number;
  notes?: string | null;
  items: Array<{
    productId: number;
    quantity: number;
    notes?: string | null;
  }>;
  createdByUserId: number;
  /**
   * Only set true for immediate offline/counter cash or card settlement.
   * UPI orders MUST remain 'pending_payment' until server-side verification.
   */
  markCashOrCardPaid?: boolean;
}

export function createOrder(
  db: SqliteDatabase,
  input: CreateOrderInput
): Order {
  const tx = db.transaction(() => {
    const settings = getSettings(db);
    const orderNumber = generateNextOrderNumber(db, settings.orderIdPrefix);

    let resolvedCustomerId = input.customerId ?? null;
    let resolvedCustomerName = input.customerName?.trim() || null;
    let resolvedCustomerMobile = input.customerMobile?.trim() || null;

    if (!resolvedCustomerId && (resolvedCustomerMobile || resolvedCustomerName)) {
      const cust = upsertCustomerByMobile(db, {
        name: resolvedCustomerName || 'Walk-in Customer',
        mobile: resolvedCustomerMobile,
        whatsappConsent: input.whatsappConsent ?? false,
      });
      resolvedCustomerId = cust.id;
      resolvedCustomerName = cust.name;
      resolvedCustomerMobile = cust.mobile;
    } else if (resolvedCustomerId) {
      const existingCustomer = db
        .prepare('SELECT id, name, mobile FROM customers WHERE id = ?')
        .get(resolvedCustomerId) as
        | { id: number; name: string; mobile: string | null }
        | undefined;
      if (existingCustomer) {
        resolvedCustomerName = resolvedCustomerName ?? existingCustomer.name;
        resolvedCustomerMobile = resolvedCustomerMobile ?? existingCustomer.mobile;
      }
    }

    const selectProduct = db.prepare(
      'SELECT id, name, selling_price_paise, purchase_cost_paise, gst_rate_bps, is_available, is_deleted FROM products WHERE id = ?'
    );

    interface PreparedLine {
      productId: number;
      productName: string;
      unitPricePaise: number;
      unitCostPaise: number;
      quantity: number;
      gstRateBps: number;
      lineSubtotalPaise: number;
      notes: string | null;
    }

    const preparedLines: PreparedLine[] = [];
    let subtotalPaise = 0;

    for (const item of input.items) {
      const prod = selectProduct.get(item.productId) as
        | {
            id: number;
            name: string;
            selling_price_paise: number;
            purchase_cost_paise: number;
            gst_rate_bps: number;
            is_available: number;
            is_deleted: number;
          }
        | undefined;

      if (!prod || prod.is_deleted === 1) {
        throw new Error(`Product ${item.productId} does not exist`);
      }
      if (prod.is_available !== 1) {
        throw new Error(`Product "${prod.name}" is currently unavailable`);
      }

      const lineSubtotal = prod.selling_price_paise * item.quantity;
      subtotalPaise += lineSubtotal;
      preparedLines.push({
        productId: prod.id,
        productName: prod.name,
        unitPricePaise: prod.selling_price_paise,
        unitCostPaise: prod.purchase_cost_paise,
        quantity: item.quantity,
        gstRateBps:
          prod.gst_rate_bps > 0 ? prod.gst_rate_bps : settings.defaultGstRateBps,
        lineSubtotalPaise: lineSubtotal,
        notes: item.notes ?? null,
      });
    }

    const discountType: DiscountType = input.discountType ?? 'none';
    const discountValue = input.discountValue ?? 0;
    let discountPaise = 0;

    if (discountType === 'flat') {
      discountPaise = Math.min(discountValue, subtotalPaise);
    } else if (discountType === 'percent') {
      const clampedBps = Math.min(discountValue, 10000);
      discountPaise = Math.round((subtotalPaise * clampedBps) / 10000);
    }

    const taxableSubtotalPaise = Math.max(0, subtotalPaise - discountPaise);

    let totalTaxPaise = 0;
    const lineTaxes: number[] = [];

    for (const line of preparedLines) {
      if (!settings.gstEnabled || line.gstRateBps <= 0 || subtotalPaise === 0) {
        lineTaxes.push(0);
        continue;
      }
      const lineShareAfterDiscount = Math.round(
        (line.lineSubtotalPaise / subtotalPaise) * taxableSubtotalPaise
      );
      const lineTax = settings.taxInclusive
        ? Math.round(
            lineShareAfterDiscount -
              (lineShareAfterDiscount * 10000) / (10000 + line.gstRateBps)
          )
        : Math.round((lineShareAfterDiscount * line.gstRateBps) / 10000);
      lineTaxes.push(lineTax);
      totalTaxPaise += lineTax;
    }

    const cgstPaise = Math.floor(totalTaxPaise / 2);
    const sgstPaise = totalTaxPaise - cgstPaise;
    const grandTotalPaise = settings.taxInclusive
      ? taxableSubtotalPaise
      : taxableSubtotalPaise + totalTaxPaise;

    const isImmediatePaid =
      input.markCashOrCardPaid === true && input.paymentMethod !== 'upi';

    const status: OrderStatus = isImmediatePaid ? 'completed' : 'pending_payment';
    const paymentStatus: PaymentStatus = isImmediatePaid ? 'paid' : 'pending';

    const orderInsert = db
      .prepare(
        `INSERT INTO orders (
          order_number, order_type, status, payment_method, payment_status,
          customer_id, customer_name_snapshot, customer_mobile_snapshot,
          subtotal_paise, discount_type, discount_value, discount_paise,
          tax_paise, cgst_paise, sgst_paise, grand_total_paise,
          notes, created_by_user_id, paid_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        orderNumber,
        input.orderType,
        status,
        input.paymentMethod,
        paymentStatus,
        resolvedCustomerId,
        resolvedCustomerName,
        resolvedCustomerMobile,
        subtotalPaise,
        discountType,
        discountValue,
        discountPaise,
        totalTaxPaise,
        cgstPaise,
        sgstPaise,
        grandTotalPaise,
        input.notes ?? null,
        input.createdByUserId,
        isImmediatePaid ? new Date().toISOString() : null
      );

    const orderId = Number(orderInsert.lastInsertRowid);

    const insertItem = db.prepare(
      `INSERT INTO order_items (
        order_id, product_id, product_name_snapshot, unit_price_paise,
        unit_cost_paise, quantity, gst_rate_bps, tax_paise, line_total_paise, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    preparedLines.forEach((line, index) => {
      const taxForLine = lineTaxes[index] ?? 0;
      insertItem.run(
        orderId,
        line.productId,
        line.productName,
        line.unitPricePaise,
        line.unitCostPaise,
        line.quantity,
        settings.gstEnabled ? line.gstRateBps : 0,
        taxForLine,
        line.lineSubtotalPaise,
        line.notes
      );
    });

    const kotNumber = `KOT-${orderNumber}`;
    db.prepare(
      "INSERT INTO kot_tickets (order_id, kot_number, status) VALUES (?, ?, 'pending')"
    ).run(orderId, kotNumber);

    if (isImmediatePaid) {
      db.prepare(
        `INSERT INTO payments (
          order_id, method, provider, amount_paise, status,
          idempotency_key, verification_source, verified_at
        ) VALUES (?, ?, ?, ?, 'verified', ?, 'cashier_cash', datetime('now'))`
      ).run(
        orderId,
        input.paymentMethod,
        input.paymentMethod === 'cash' ? 'cash' : 'manual_card',
        grandTotalPaise,
        `local-${orderNumber}-${crypto.randomUUID()}`
      );

      deductInventoryForOrder(db, orderId, input.createdByUserId);

      if (resolvedCustomerId) {
        db.prepare(
          `UPDATE customers
           SET total_orders = total_orders + 1,
               total_spent_paise = total_spent_paise + ?,
               last_visit_at = datetime('now'),
               updated_at = datetime('now')
           WHERE id = ?`
        ).run(grandTotalPaise, resolvedCustomerId);
      }
    }

    return getOrderById(db, orderId)!;
  });

  return tx();
}

export function getOrderById(db: SqliteDatabase, id: number): Order | null {
  const row = db
    .prepare('SELECT * FROM orders WHERE id = ?')
    .get(id) as OrderRow | undefined;
  if (!row) return null;

  const itemRows = db
    .prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC')
    .all(id) as OrderItemRow[];

  return mapOrder(row, itemRows.map(mapOrderItem));
}

export function listOrders(
  db: SqliteDatabase,
  options?: {
    status?: OrderStatus;
    search?: string;
    limit?: number;
  }
): Order[] {
  const conditions: string[] = [];
  const params: unknown[] = [];

  if (options?.status) {
    conditions.push('status = ?');
    params.push(options.status);
  }
  if (options?.search?.trim()) {
    const term = `%${options.search.trim()}%`;
    conditions.push(
      '(order_number LIKE ? OR customer_name_snapshot LIKE ? OR customer_mobile_snapshot LIKE ?)'
    );
    params.push(term, term, term);
  }

  const whereClause =
    conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const limit = Math.min(Math.max(options?.limit ?? 50, 1), 200);

  const rows = db
    .prepare(
      `SELECT * FROM orders ${whereClause} ORDER BY id DESC LIMIT ?`
    )
    .all(...params, limit) as OrderRow[];

  const selectItems = db.prepare(
    'SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC'
  );

  return rows.map((row) => {
    const items = selectItems.all(row.id) as OrderItemRow[];
    return mapOrder(row, items.map(mapOrderItem));
  });
}

export function markOrderPaymentVerified(
  db: SqliteDatabase,
  input: {
    orderId: number;
    userId: number;
    provider: 'cash' | 'razorpay' | 'cashfree' | 'manual_card';
    verificationSource: 'cashier_cash' | 'webhook' | 'api_poll';
    idempotencyKey: string;
    gatewayPaymentId?: string | null;
    gatewayQrId?: string | null;
    gatewayOrderId?: string | null;
    rawVerifiedPayload?: string | null;
  }
): Order {
  const tx = db.transaction(() => {
    const order = db
      .prepare('SELECT * FROM orders WHERE id = ?')
      .get(input.orderId) as OrderRow | undefined;
    if (!order) {
      throw new Error(`Order ${input.orderId} not found`);
    }

    if (order.payment_status === 'paid' && order.status === 'completed') {
      return getOrderById(db, order.id)!;
    }

    if (order.status === 'cancelled' || order.status === 'refunded') {
      throw new Error(`Cannot mark ${order.status} order as paid`);
    }

    if (input.gatewayPaymentId) {
      const duplicatePayment = db
        .prepare(
          "SELECT id, order_id FROM payments WHERE gateway_payment_id = ? AND status = 'verified'"
        )
        .get(input.gatewayPaymentId) as { id: number; order_id: number } | undefined;

      if (duplicatePayment && duplicatePayment.order_id !== input.orderId) {
        throw new Error(
          `Duplicate gateway payment ID ${input.gatewayPaymentId} already applied to order ${duplicatePayment.order_id}`
        );
      }
    }

    db.prepare(
      `INSERT INTO payments (
        order_id, method, provider, amount_paise, status, idempotency_key,
        gateway_qr_id, gateway_payment_id, gateway_order_id,
        verification_source, raw_verified_payload, verified_at
      ) VALUES (?, ?, ?, ?, 'verified', ?, ?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(idempotency_key) DO UPDATE SET
        status = 'verified',
        gateway_payment_id = COALESCE(excluded.gateway_payment_id, payments.gateway_payment_id),
        verification_source = excluded.verification_source,
        raw_verified_payload = COALESCE(excluded.raw_verified_payload, payments.raw_verified_payload),
        verified_at = datetime('now'),
        updated_at = datetime('now')`
    ).run(
      order.id,
      order.payment_method,
      input.provider,
      order.grand_total_paise,
      input.idempotencyKey,
      input.gatewayQrId ?? null,
      input.gatewayPaymentId ?? null,
      input.gatewayOrderId ?? null,
      input.verificationSource,
      input.rawVerifiedPayload ?? null
    );

    db.prepare(
      `UPDATE orders
       SET status = 'completed',
           payment_status = 'paid',
           paid_at = COALESCE(paid_at, datetime('now')),
           updated_at = datetime('now')
       WHERE id = ?`
    ).run(order.id);

    deductInventoryForOrder(db, order.id, input.userId);

    if (order.customer_id) {
      db.prepare(
        `UPDATE customers
         SET total_orders = total_orders + 1,
             total_spent_paise = total_spent_paise + ?,
             last_visit_at = datetime('now'),
             updated_at = datetime('now')
         WHERE id = ?`
      ).run(order.grand_total_paise, order.customer_id);
    }

    return getOrderById(db, order.id)!;
  });

  return tx();
}

export function cancelOrRefundOrder(
  db: SqliteDatabase,
  input: {
    orderId: number;
    targetStatus: 'cancelled' | 'refunded';
    userId: number;
    reason?: string;
  }
): Order {
  const tx = db.transaction(() => {
    const order = db
      .prepare('SELECT * FROM orders WHERE id = ?')
      .get(input.orderId) as OrderRow | undefined;
    if (!order) {
      throw new Error(`Order ${input.orderId} not found`);
    }

    if (order.status === input.targetStatus) {
      return getOrderById(db, order.id)!;
    }

    const wasPaid = order.payment_status === 'paid';
    const nextPaymentStatus: PaymentStatus =
      input.targetStatus === 'refunded'
        ? 'refunded'
        : wasPaid
          ? 'refunded'
          : 'failed';

    db.prepare(
      `UPDATE orders
       SET status = ?,
           payment_status = ?,
           cancelled_at = CASE WHEN ? = 'cancelled' THEN datetime('now') ELSE cancelled_at END,
           refunded_at = CASE WHEN ? = 'refunded' THEN datetime('now') ELSE refunded_at END,
           notes = COALESCE(?, notes),
           updated_at = datetime('now')
       WHERE id = ?`
    ).run(
      input.targetStatus,
      nextPaymentStatus,
      input.targetStatus,
      input.targetStatus,
      input.reason ?? null,
      order.id
    );

    if (input.targetStatus === 'refunded' || wasPaid) {
      db.prepare(
        "UPDATE payments SET status = 'refunded', updated_at = datetime('now') WHERE order_id = ? AND status = 'verified'"
      ).run(order.id);
    }

    if (order.inventory_deducted === 1) {
      reverseInventoryForOrder(db, order.id, input.userId, input.targetStatus);
    }

    if (wasPaid && order.customer_id) {
      db.prepare(
        `UPDATE customers
         SET total_orders = MAX(0, total_orders - 1),
             total_spent_paise = MAX(0, total_spent_paise - ?),
             updated_at = datetime('now')
         WHERE id = ?`
      ).run(order.grand_total_paise, order.customer_id);
    }

    db.prepare(
      `INSERT INTO activity_logs (user_id, action, entity_type, entity_id, details_json)
       VALUES (?, ?, 'order', ?, ?)`
    ).run(
      input.userId,
      `order.${input.targetStatus}`,
      String(order.id),
      JSON.stringify({ orderNumber: order.order_number, reason: input.reason ?? null })
    );

    return getOrderById(db, order.id)!;
  });

  return tx();
}

export function deleteOrder(
  db: SqliteDatabase,
  orderId: number,
  userId: number
): { deleted: boolean; orderNumber?: string } {
  const tx = db.transaction(() => {
    const order = db
      .prepare('SELECT * FROM orders WHERE id = ?')
      .get(orderId) as OrderRow | undefined;
    if (!order) return { deleted: false };

    if (order.inventory_deducted === 1) {
      reverseInventoryForOrder(db, order.id, userId, 'cancelled');
    }

    if (order.payment_status === 'paid' && order.customer_id) {
      db.prepare(
        `UPDATE customers
         SET total_orders = MAX(0, total_orders - 1),
             total_spent_paise = MAX(0, total_spent_paise - ?),
             updated_at = datetime('now')
         WHERE id = ?`
      ).run(order.grand_total_paise, order.customer_id);
    }

    db.prepare(
      `INSERT INTO activity_logs (user_id, action, entity_type, entity_id, details_json)
       VALUES (?, 'order.delete', 'order', ?, ?)`
    ).run(
      userId,
      String(order.id),
      JSON.stringify({
        orderNumber: order.order_number,
        grandTotalPaise: order.grand_total_paise,
        paymentStatus: order.payment_status,
      })
    );

    db.prepare('DELETE FROM orders WHERE id = ?').run(order.id);
    return { deleted: true, orderNumber: order.order_number };
  });

  return tx();
}

export function addItemsToOrder(
  db: SqliteDatabase,
  input: {
    orderId: number;
    items: Array<{ productId: number; quantity: number; notes?: string | null }>;
    userId: number;
  }
): Order {
  const tx = db.transaction(() => {
    const order = db
      .prepare('SELECT * FROM orders WHERE id = ?')
      .get(input.orderId) as OrderRow | undefined;
    if (!order) {
      throw new Error(`Order ${input.orderId} not found`);
    }
    if (order.status === 'cancelled' || order.status === 'refunded') {
      throw new Error(`Cannot add items to a ${order.status} order`);
    }
    if (input.items.length === 0) {
      throw new Error('Add at least one item');
    }

    const settings = getSettings(db);
    const selectProduct = db.prepare(
      'SELECT id, name, selling_price_paise, purchase_cost_paise, gst_rate_bps, is_available, is_deleted FROM products WHERE id = ?'
    );
    const findExistingItem = db.prepare(
      'SELECT id, quantity, unit_price_paise, line_total_paise FROM order_items WHERE order_id = ? AND product_id = ? AND notes IS NULL LIMIT 1'
    );
    const updateExistingItem = db.prepare(
      'UPDATE order_items SET quantity = ?, line_total_paise = ? WHERE id = ?'
    );
    const insertItem = db.prepare(
      `INSERT INTO order_items (
        order_id, product_id, product_name_snapshot, unit_price_paise,
        unit_cost_paise, quantity, gst_rate_bps, tax_paise, line_total_paise, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
    );

    const addedForInventory: Array<{ productId: number; quantity: number }> = [];

    for (const item of input.items) {
      const prod = selectProduct.get(item.productId) as
        | {
            id: number;
            name: string;
            selling_price_paise: number;
            purchase_cost_paise: number;
            gst_rate_bps: number;
            is_available: number;
            is_deleted: number;
          }
        | undefined;
      if (!prod || prod.is_deleted === 1) {
        throw new Error(`Product ${item.productId} does not exist`);
      }
      if (prod.is_available !== 1) {
        throw new Error(`Product "${prod.name}" is currently unavailable`);
      }

      const trimmedNotes = item.notes?.trim() || null;
      if (!trimmedNotes) {
        const existing = findExistingItem.get(order.id, prod.id) as
          | {
              id: number;
              quantity: number;
              unit_price_paise: number;
              line_total_paise: number;
            }
          | undefined;
        if (existing) {
          const nextQty = existing.quantity + item.quantity;
          const nextLineTotal = existing.unit_price_paise * nextQty;
          updateExistingItem.run(nextQty, nextLineTotal, existing.id);
          addedForInventory.push({ productId: prod.id, quantity: item.quantity });
          continue;
        }
      }

      const lineSubtotal = prod.selling_price_paise * item.quantity;
      insertItem.run(
        order.id,
        prod.id,
        prod.name,
        prod.selling_price_paise,
        prod.purchase_cost_paise,
        item.quantity,
        settings.gstEnabled
          ? prod.gst_rate_bps > 0
            ? prod.gst_rate_bps
            : settings.defaultGstRateBps
          : 0,
        lineSubtotal,
        trimmedNotes
      );
      addedForInventory.push({ productId: prod.id, quantity: item.quantity });
    }

    // Recalculate totals across all items on the order
    const allItems = db
      .prepare('SELECT id, line_total_paise, gst_rate_bps FROM order_items WHERE order_id = ?')
      .all(order.id) as Array<{
      id: number;
      line_total_paise: number;
      gst_rate_bps: number;
    }>;

    const subtotalPaise = allItems.reduce((sum, i) => sum + i.line_total_paise, 0);
    let discountPaise = 0;
    if (order.discount_type === 'flat') {
      discountPaise = Math.min(order.discount_value, subtotalPaise);
    } else if (order.discount_type === 'percent') {
      discountPaise = Math.round(
        (subtotalPaise * Math.min(order.discount_value, 10000)) / 10000
      );
    }

    const taxableSubtotalPaise = Math.max(0, subtotalPaise - discountPaise);
    let totalTaxPaise = 0;
    const updateItemTax = db.prepare('UPDATE order_items SET tax_paise = ? WHERE id = ?');

    for (const line of allItems) {
      let lineTax = 0;
      if (settings.gstEnabled && line.gst_rate_bps > 0 && subtotalPaise > 0) {
        const lineShareAfterDiscount = Math.round(
          (line.line_total_paise / subtotalPaise) * taxableSubtotalPaise
        );
        lineTax = settings.taxInclusive
          ? Math.round(
              lineShareAfterDiscount -
                (lineShareAfterDiscount * 10000) / (10000 + line.gst_rate_bps)
            )
          : Math.round((lineShareAfterDiscount * line.gst_rate_bps) / 10000);
      }
      updateItemTax.run(lineTax, line.id);
      totalTaxPaise += lineTax;
    }

    const cgstPaise = Math.floor(totalTaxPaise / 2);
    const sgstPaise = totalTaxPaise - cgstPaise;
    const grandTotalPaise = settings.taxInclusive
      ? taxableSubtotalPaise
      : taxableSubtotalPaise + totalTaxPaise;
    const deltaGrandTotalPaise = grandTotalPaise - order.grand_total_paise;

    db.prepare(
      `UPDATE orders
       SET subtotal_paise = ?,
           discount_paise = ?,
           tax_paise = ?,
           cgst_paise = ?,
           sgst_paise = ?,
           grand_total_paise = ?,
           updated_at = datetime('now')
       WHERE id = ?`
    ).run(
      subtotalPaise,
      discountPaise,
      totalTaxPaise,
      cgstPaise,
      sgstPaise,
      grandTotalPaise,
      order.id
    );

    if (order.inventory_deducted === 1) {
      deductInventoryForItems(
        db,
        order.id,
        order.order_number,
        addedForInventory,
        input.userId
      );
    }

    if (order.payment_status === 'paid') {
      if (order.customer_id && deltaGrandTotalPaise !== 0) {
        db.prepare(
          `UPDATE customers
           SET total_spent_paise = MAX(0, total_spent_paise + ?),
               updated_at = datetime('now')
           WHERE id = ?`
        ).run(deltaGrandTotalPaise, order.customer_id);
      }

      if (order.payment_method === 'cash' || order.payment_method === 'card') {
        db.prepare(
          `UPDATE payments
           SET amount_paise = ?, updated_at = datetime('now')
           WHERE order_id = ? AND status = 'verified'`
        ).run(grandTotalPaise, order.id);
      }
    }

    db.prepare(
      `INSERT INTO activity_logs (user_id, action, entity_type, entity_id, details_json)
       VALUES (?, 'order.add_items', 'order', ?, ?)`
    ).run(
      input.userId,
      String(order.id),
      JSON.stringify({
        orderNumber: order.order_number,
        addedItems: addedForInventory,
        newGrandTotalPaise: grandTotalPaise,
      })
    );

    return getOrderById(db, order.id)!;
  });

  return tx();
}
