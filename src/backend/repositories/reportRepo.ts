import type { SqliteDatabase } from '../db/connection';
import type { Expense, ExpenseCategory } from '../../shared/types';

export interface SalesReportSummary {
  fromDate: string;
  toDate: string;
  totalOrders: number;
  grossSubtotalPaise: number;
  totalDiscountPaise: number;
  totalTaxPaise: number;
  totalCgstPaise: number;
  totalSgstPaise: number;
  netSalesPaise: number;
  averageOrderValuePaise: number;
  estimatedCogsPaise: number;
  totalExpensesPaise: number;
  estimatedGrossProfitPaise: number;
  estimatedNetProfitPaise: number;
  paymentBreakdown: Array<{
    method: string;
    orderCount: number;
    amountPaise: number;
  }>;
  productSales: Array<{
    productId: number;
    productName: string;
    quantity: number;
    revenuePaise: number;
    cogsPaise: number;
    grossProfitPaise: number;
  }>;
  expensesByCategory: Array<{
    category: string;
    amountPaise: number;
    count: number;
  }>;
  expenses: Expense[];
}

export function getSalesReportSummary(
  db: SqliteDatabase,
  fromDate: string,
  toDate: string
): SalesReportSummary {
  const totals = db
    .prepare(
      `SELECT
        COUNT(*) AS total_orders,
        COALESCE(SUM(subtotal_paise), 0) AS gross_subtotal_paise,
        COALESCE(SUM(discount_paise), 0) AS total_discount_paise,
        COALESCE(SUM(tax_paise), 0) AS total_tax_paise,
        COALESCE(SUM(cgst_paise), 0) AS total_cgst_paise,
        COALESCE(SUM(sgst_paise), 0) AS total_sgst_paise,
        COALESCE(SUM(grand_total_paise), 0) AS net_sales_paise
       FROM orders
       WHERE status = 'completed'
         AND payment_status = 'paid'
         AND date(created_at, 'localtime') BETWEEN ? AND ?`
    )
    .get(fromDate, toDate) as {
    total_orders: number;
    gross_subtotal_paise: number;
    total_discount_paise: number;
    total_tax_paise: number;
    total_cgst_paise: number;
    total_sgst_paise: number;
    net_sales_paise: number;
  };

  const paymentRows = db
    .prepare(
      `SELECT
        payment_method AS method,
        COUNT(*) AS order_count,
        COALESCE(SUM(grand_total_paise), 0) AS amount_paise
       FROM orders
       WHERE status = 'completed'
         AND payment_status = 'paid'
         AND date(created_at, 'localtime') BETWEEN ? AND ?
       GROUP BY payment_method
       ORDER BY amount_paise DESC`
    )
    .all(fromDate, toDate) as Array<{
    method: string;
    order_count: number;
    amount_paise: number;
  }>;

  const productRows = db
    .prepare(
      `SELECT
        oi.product_id,
        oi.product_name_snapshot AS product_name,
        SUM(oi.quantity) AS total_qty,
        SUM(oi.line_total_paise) AS revenue_paise,
        SUM(oi.unit_cost_paise * oi.quantity) AS cogs_paise
       FROM order_items oi
       JOIN orders o ON o.id = oi.order_id
       WHERE o.status = 'completed'
         AND o.payment_status = 'paid'
         AND date(o.created_at, 'localtime') BETWEEN ? AND ?
       GROUP BY oi.product_id, oi.product_name_snapshot
       ORDER BY revenue_paise DESC`
    )
    .all(fromDate, toDate) as Array<{
    product_id: number;
    product_name: string;
    total_qty: number;
    revenue_paise: number;
    cogs_paise: number;
  }>;

  const expenseRows = db
    .prepare(
      `SELECT * FROM expenses
       WHERE expense_date BETWEEN ? AND ?
       ORDER BY expense_date DESC, id DESC`
    )
    .all(fromDate, toDate) as Array<{
    id: number;
    title: string;
    category: ExpenseCategory;
    amount_paise: number;
    expense_date: string;
    notes: string | null;
    created_by_user_id: number;
    created_at: string;
  }>;

  const expenseCatRows = db
    .prepare(
      `SELECT
        category,
        COUNT(*) AS count,
        COALESCE(SUM(amount_paise), 0) AS amount_paise
       FROM expenses
       WHERE expense_date BETWEEN ? AND ?
       GROUP BY category
       ORDER BY amount_paise DESC`
    )
    .all(fromDate, toDate) as Array<{
    category: string;
    count: number;
    amount_paise: number;
  }>;

  const estimatedCogsPaise = productRows.reduce(
    (sum, r) => sum + (r.cogs_paise ?? 0),
    0
  );
  const totalExpensesPaise = expenseRows.reduce(
    (sum, r) => sum + r.amount_paise,
    0
  );
  const revenueExTax = Math.max(
    0,
    totals.gross_subtotal_paise - totals.total_discount_paise
  );
  const estimatedGrossProfitPaise = revenueExTax - estimatedCogsPaise;
  const estimatedNetProfitPaise = estimatedGrossProfitPaise - totalExpensesPaise;

  return {
    fromDate,
    toDate,
    totalOrders: totals.total_orders,
    grossSubtotalPaise: totals.gross_subtotal_paise,
    totalDiscountPaise: totals.total_discount_paise,
    totalTaxPaise: totals.total_tax_paise,
    totalCgstPaise: totals.total_cgst_paise,
    totalSgstPaise: totals.total_sgst_paise,
    netSalesPaise: totals.net_sales_paise,
    averageOrderValuePaise:
      totals.total_orders > 0
        ? Math.round(totals.net_sales_paise / totals.total_orders)
        : 0,
    estimatedCogsPaise,
    totalExpensesPaise,
    estimatedGrossProfitPaise,
    estimatedNetProfitPaise,
    paymentBreakdown: paymentRows.map((r) => ({
      method: r.method,
      orderCount: r.order_count,
      amountPaise: r.amount_paise,
    })),
    productSales: productRows.map((r) => ({
      productId: r.product_id,
      productName: r.product_name,
      quantity: r.total_qty,
      revenuePaise: r.revenue_paise,
      cogsPaise: r.cogs_paise,
      grossProfitPaise: r.revenue_paise - r.cogs_paise,
    })),
    expensesByCategory: expenseCatRows.map((r) => ({
      category: r.category,
      count: r.count,
      amountPaise: r.amount_paise,
    })),
    expenses: expenseRows.map((r) => ({
      id: r.id,
      title: r.title,
      category: r.category,
      amountPaise: r.amount_paise,
      expenseDate: r.expense_date,
      notes: r.notes,
      createdByUserId: r.created_by_user_id,
      createdAt: r.created_at,
    })),
  };
}

export function createExpense(
  db: SqliteDatabase,
  input: {
    title: string;
    category: ExpenseCategory;
    amountPaise: number;
    expenseDate: string;
    notes?: string | null;
    createdByUserId: number;
  }
): Expense {
  const info = db
    .prepare(
      `INSERT INTO expenses (title, category, amount_paise, expense_date, notes, created_by_user_id)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.title.trim(),
      input.category,
      input.amountPaise,
      input.expenseDate,
      input.notes ?? null,
      input.createdByUserId
    );

  const row = db
    .prepare('SELECT * FROM expenses WHERE id = ?')
    .get(Number(info.lastInsertRowid)) as {
    id: number;
    title: string;
    category: ExpenseCategory;
    amount_paise: number;
    expense_date: string;
    notes: string | null;
    created_by_user_id: number;
    created_at: string;
  };

  return {
    id: row.id,
    title: row.title,
    category: row.category,
    amountPaise: row.amount_paise,
    expenseDate: row.expense_date,
    notes: row.notes,
    createdByUserId: row.created_by_user_id,
    createdAt: row.created_at,
  };
}

export function deleteExpense(db: SqliteDatabase, id: number): boolean {
  const info = db.prepare('DELETE FROM expenses WHERE id = ?').run(id);
  return info.changes > 0;
}
