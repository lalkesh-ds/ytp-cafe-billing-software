import type { SqliteDatabase } from '../db/connection';

export interface DashboardSummary {
  todaySalesPaise: number;
  todayTotalOrders: number;
  todayPaidOrders: number;
  pendingPaymentsCount: number;
  pendingPaymentsPaise: number;
  totalCustomers: number;
  bestSellingProducts: Array<{
    productId: number;
    productName: string;
    totalQuantity: number;
    totalRevenuePaise: number;
  }>;
  dailyRevenue: Array<{
    date: string;
    label: string;
    revenuePaise: number;
    orderCount: number;
  }>;
  monthlyRevenue: Array<{
    month: string;
    label: string;
    revenuePaise: number;
    orderCount: number;
  }>;
  lowStockItems: Array<{
    itemType: 'product' | 'ingredient';
    id: number;
    name: string;
    currentQty: number;
    threshold: number;
    unit: string;
  }>;
  recentTransactions: Array<{
    id: number;
    orderNumber: string;
    orderType: string;
    paymentMethod: string;
    paymentStatus: string;
    status: string;
    grandTotalPaise: number;
    customerName: string | null;
    createdAt: string;
  }>;
}

function formatLocalDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatLocalMonthKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function getDashboardSummary(db: SqliteDatabase): DashboardSummary {
  const todayStats = db
    .prepare(
      `SELECT
        COALESCE(SUM(CASE WHEN status = 'completed' AND payment_status = 'paid' THEN grand_total_paise ELSE 0 END), 0) AS today_sales_paise,
        COUNT(CASE WHEN status != 'cancelled' THEN 1 END) AS today_total_orders,
        COUNT(CASE WHEN status = 'completed' AND payment_status = 'paid' THEN 1 END) AS today_paid_orders
       FROM orders
       WHERE date(created_at, 'localtime') = date('now', 'localtime')`
    )
    .get() as {
    today_sales_paise: number;
    today_total_orders: number;
    today_paid_orders: number;
  };

  const pendingStats = db
    .prepare(
      `SELECT
        COUNT(*) AS pending_count,
        COALESCE(SUM(grand_total_paise), 0) AS pending_paise
       FROM orders
       WHERE status = 'pending_payment' AND payment_status = 'pending'`
    )
    .get() as { pending_count: number; pending_paise: number };

  const customerCount = db
    .prepare('SELECT COUNT(*) AS total FROM customers')
    .get() as { total: number };

  const bestSellingRows = db
    .prepare(
      `SELECT
        oi.product_id,
        oi.product_name_snapshot AS product_name,
        SUM(oi.quantity) AS total_qty,
        SUM(oi.line_total_paise) AS total_revenue_paise
       FROM order_items oi
       JOIN orders o ON o.id = oi.order_id
       WHERE o.status = 'completed' AND o.payment_status = 'paid'
       GROUP BY oi.product_id, oi.product_name_snapshot
       ORDER BY total_qty DESC, total_revenue_paise DESC
       LIMIT 6`
    )
    .all() as Array<{
    product_id: number;
    product_name: string;
    total_qty: number;
    total_revenue_paise: number;
  }>;

  const dailyRows = db
    .prepare(
      `SELECT
        date(created_at, 'localtime') AS day_key,
        COALESCE(SUM(grand_total_paise), 0) AS revenue_paise,
        COUNT(*) AS order_count
       FROM orders
       WHERE status = 'completed'
         AND payment_status = 'paid'
         AND date(created_at, 'localtime') >= date('now', 'localtime', '-13 days')
       GROUP BY day_key`
    )
    .all() as Array<{
    day_key: string;
    revenue_paise: number;
    order_count: number;
  }>;

  const dailyMap = new Map(dailyRows.map((r) => [r.day_key, r]));
  const dailyRevenue: DashboardSummary['dailyRevenue'] = [];
  for (let offset = 13; offset >= 0; offset -= 1) {
    const dt = new Date();
    dt.setDate(dt.getDate() - offset);
    const key = formatLocalDateKey(dt);
    const found = dailyMap.get(key);
    dailyRevenue.push({
      date: key,
      label: dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }),
      revenuePaise: found?.revenue_paise ?? 0,
      orderCount: found?.order_count ?? 0,
    });
  }

  const monthlyRows = db
    .prepare(
      `SELECT
        strftime('%Y-%m', created_at, 'localtime') AS month_key,
        COALESCE(SUM(grand_total_paise), 0) AS revenue_paise,
        COUNT(*) AS order_count
       FROM orders
       WHERE status = 'completed'
         AND payment_status = 'paid'
         AND date(created_at, 'localtime') >= date('now', 'localtime', 'start of month', '-5 months')
       GROUP BY month_key`
    )
    .all() as Array<{
    month_key: string;
    revenue_paise: number;
    order_count: number;
  }>;

  const monthlyMap = new Map(monthlyRows.map((r) => [r.month_key, r]));
  const monthlyRevenue: DashboardSummary['monthlyRevenue'] = [];
  for (let offset = 5; offset >= 0; offset -= 1) {
    const dt = new Date();
    dt.setDate(1);
    dt.setMonth(dt.getMonth() - offset);
    const key = formatLocalMonthKey(dt);
    const found = monthlyMap.get(key);
    monthlyRevenue.push({
      month: key,
      label: dt.toLocaleDateString('en-IN', { month: 'short', year: '2-digit' }),
      revenuePaise: found?.revenue_paise ?? 0,
      orderCount: found?.order_count ?? 0,
    });
  }

  const lowProducts = db
    .prepare(
      `SELECT id, name, direct_stock_qty, low_stock_threshold
       FROM products
       WHERE is_deleted = 0 AND inventory_mode = 'direct' AND direct_stock_qty <= low_stock_threshold
       ORDER BY direct_stock_qty ASC
       LIMIT 10`
    )
    .all() as Array<{
    id: number;
    name: string;
    direct_stock_qty: number;
    low_stock_threshold: number;
  }>;

  const lowIngredients = db
    .prepare(
      `SELECT id, name, current_stock, low_stock_threshold, unit
       FROM ingredients
       WHERE is_active = 1 AND current_stock <= low_stock_threshold
       ORDER BY current_stock ASC
       LIMIT 10`
    )
    .all() as Array<{
    id: number;
    name: string;
    current_stock: number;
    low_stock_threshold: number;
    unit: string;
  }>;

  const lowStockItems: DashboardSummary['lowStockItems'] = [
    ...lowIngredients.map((i) => ({
      itemType: 'ingredient' as const,
      id: i.id,
      name: i.name,
      currentQty: i.current_stock,
      threshold: i.low_stock_threshold,
      unit: i.unit,
    })),
    ...lowProducts.map((p) => ({
      itemType: 'product' as const,
      id: p.id,
      name: p.name,
      currentQty: p.direct_stock_qty,
      threshold: p.low_stock_threshold,
      unit: 'pcs',
    })),
  ];

  const recentRows = db
    .prepare(
      `SELECT id, order_number, order_type, payment_method, payment_status,
              status, grand_total_paise, customer_name_snapshot, created_at
       FROM orders
       ORDER BY id DESC
       LIMIT 10`
    )
    .all() as Array<{
    id: number;
    order_number: string;
    order_type: string;
    payment_method: string;
    payment_status: string;
    status: string;
    grand_total_paise: number;
    customer_name_snapshot: string | null;
    created_at: string;
  }>;

  return {
    todaySalesPaise: todayStats.today_sales_paise,
    todayTotalOrders: todayStats.today_total_orders,
    todayPaidOrders: todayStats.today_paid_orders,
    pendingPaymentsCount: pendingStats.pending_count,
    pendingPaymentsPaise: pendingStats.pending_paise,
    totalCustomers: customerCount.total,
    bestSellingProducts: bestSellingRows.map((r) => ({
      productId: r.product_id,
      productName: r.product_name,
      totalQuantity: r.total_qty,
      totalRevenuePaise: r.total_revenue_paise,
    })),
    dailyRevenue,
    monthlyRevenue,
    lowStockItems,
    recentTransactions: recentRows.map((r) => ({
      id: r.id,
      orderNumber: r.order_number,
      orderType: r.order_type,
      paymentMethod: r.payment_method,
      paymentStatus: r.payment_status,
      status: r.status,
      grandTotalPaise: r.grand_total_paise,
      customerName: r.customer_name_snapshot,
      createdAt: r.created_at,
    })),
  };
}
