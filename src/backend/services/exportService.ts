import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import type { CafeSettings } from '../../shared/types';
import type { SalesReportSummary } from '../repositories/reportRepo';

function rupees(paise: number): number {
  return Number((paise / 100).toFixed(2));
}

function moneyText(paise: number): string {
  return `Rs. ${(paise / 100).toFixed(2)}`;
}

export async function buildReportExcelBuffer(
  report: SalesReportSummary,
  settings: CafeSettings
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = settings.cafeName;
  workbook.created = new Date();

  // Sheet 1: Summary
  const summarySheet = workbook.addWorksheet('Summary');
  summarySheet.columns = [
    { header: 'Metric', key: 'metric', width: 32 },
    { header: 'Value', key: 'value', width: 22 },
  ];
  summarySheet.addRows([
    { metric: 'Cafe Name', value: settings.cafeName },
    { metric: 'Report Period', value: `${report.fromDate} to ${report.toDate}` },
    { metric: 'Total Completed Orders', value: report.totalOrders },
    { metric: 'Gross Subtotal (Rs.)', value: rupees(report.grossSubtotalPaise) },
    { metric: 'Total Discounts (Rs.)', value: rupees(report.totalDiscountPaise) },
    { metric: 'Total GST (Rs.)', value: rupees(report.totalTaxPaise) },
    { metric: 'CGST (Rs.)', value: rupees(report.totalCgstPaise) },
    { metric: 'SGST (Rs.)', value: rupees(report.totalSgstPaise) },
    { metric: 'Net Sales (Rs.)', value: rupees(report.netSalesPaise) },
    { metric: 'Avg Order Value (Rs.)', value: rupees(report.averageOrderValuePaise) },
    { metric: 'Estimated COGS (Rs.)', value: rupees(report.estimatedCogsPaise) },
    { metric: 'Total Expenses (Rs.)', value: rupees(report.totalExpensesPaise) },
    { metric: 'Estimated Gross Profit (Rs.)', value: rupees(report.estimatedGrossProfitPaise) },
    { metric: 'Estimated Net Profit (Rs.)', value: rupees(report.estimatedNetProfitPaise) },
  ]);

  // Sheet 2: Payment Collections
  const paySheet = workbook.addWorksheet('Payment Methods');
  paySheet.columns = [
    { header: 'Payment Method', key: 'method', width: 20 },
    { header: 'Orders', key: 'orders', width: 14 },
    { header: 'Amount (Rs.)', key: 'amount', width: 18 },
  ];
  for (const p of report.paymentBreakdown) {
    paySheet.addRow({
      method: p.method.toUpperCase(),
      orders: p.orderCount,
      amount: rupees(p.amountPaise),
    });
  }

  // Sheet 3: Product Sales
  const prodSheet = workbook.addWorksheet('Product Sales');
  prodSheet.columns = [
    { header: 'Product', key: 'name', width: 32 },
    { header: 'Qty Sold', key: 'qty', width: 12 },
    { header: 'Revenue (Rs.)', key: 'revenue', width: 16 },
    { header: 'COGS (Rs.)', key: 'cogs', width: 16 },
    { header: 'Est. Gross Profit (Rs.)', key: 'profit', width: 20 },
  ];
  for (const item of report.productSales) {
    prodSheet.addRow({
      name: item.productName,
      qty: item.quantity,
      revenue: rupees(item.revenuePaise),
      cogs: rupees(item.cogsPaise),
      profit: rupees(item.grossProfitPaise),
    });
  }

  // Sheet 4: Expenses
  const expSheet = workbook.addWorksheet('Expenses');
  expSheet.columns = [
    { header: 'Date', key: 'date', width: 14 },
    { header: 'Title', key: 'title', width: 30 },
    { header: 'Category', key: 'category', width: 18 },
    { header: 'Amount (Rs.)', key: 'amount', width: 16 },
    { header: 'Notes', key: 'notes', width: 30 },
  ];
  for (const exp of report.expenses) {
    expSheet.addRow({
      date: exp.expenseDate,
      title: exp.title,
      category: exp.category,
      amount: rupees(exp.amountPaise),
      notes: exp.notes ?? '',
    });
  }

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

export function buildReportPdfBuffer(
  report: SalesReportSummary,
  settings: CafeSettings
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 40, size: 'A4' });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    // Header
    doc.fontSize(20).text(settings.cafeName, { align: 'center' });
    doc
      .fontSize(11)
      .text(`Sales, Payment & Profit Report (${report.fromDate} to ${report.toDate})`, {
        align: 'center',
      });
    if (settings.gstEnabled && settings.gstin) {
      doc.fontSize(9).text(`GSTIN: ${settings.gstin}`, { align: 'center' });
    }
    doc.moveDown(1.2);

    // Summary block
    doc.fontSize(13).text('Financial Summary', { underline: true });
    doc.moveDown(0.4);
    doc.fontSize(10);
    const summaryLines = [
      `Completed Orders: ${report.totalOrders}`,
      `Gross Subtotal: ${moneyText(report.grossSubtotalPaise)}`,
      `Total Discounts: ${moneyText(report.totalDiscountPaise)}`,
      `Total GST (CGST + SGST): ${moneyText(report.totalTaxPaise)}`,
      `Net Sales: ${moneyText(report.netSalesPaise)}`,
      `Estimated COGS: ${moneyText(report.estimatedCogsPaise)}`,
      `Total Expenses: ${moneyText(report.totalExpensesPaise)}`,
      `Estimated Net Profit: ${moneyText(report.estimatedNetProfitPaise)}`,
    ];
    for (const line of summaryLines) {
      doc.text(line);
    }

    // Payment breakdown
    doc.moveDown(1);
    doc.fontSize(13).text('Payment Method Collections', { underline: true });
    doc.moveDown(0.4);
    doc.fontSize(10);
    if (report.paymentBreakdown.length === 0) {
      doc.text('No paid orders in this period.');
    } else {
      for (const p of report.paymentBreakdown) {
        doc.text(
          `${p.method.toUpperCase()}: ${p.orderCount} orders — ${moneyText(p.amountPaise)}`
        );
      }
    }

    // Top products
    doc.moveDown(1);
    doc.fontSize(13).text('Product-Wise Sales', { underline: true });
    doc.moveDown(0.4);
    doc.fontSize(10);
    if (report.productSales.length === 0) {
      doc.text('No product sales in this period.');
    } else {
      for (const item of report.productSales.slice(0, 25)) {
        doc.text(
          `${item.productName} | Qty: ${item.quantity} | Revenue: ${moneyText(
            item.revenuePaise
          )} | Est. Profit: ${moneyText(item.grossProfitPaise)}`
        );
      }
    }

    // Expenses
    doc.moveDown(1);
    doc.fontSize(13).text('Expenses', { underline: true });
    doc.moveDown(0.4);
    doc.fontSize(10);
    if (report.expenses.length === 0) {
      doc.text('No expenses recorded in this period.');
    } else {
      for (const exp of report.expenses.slice(0, 25)) {
        doc.text(
          `${exp.expenseDate} | ${exp.title} (${exp.category}) — ${moneyText(
            exp.amountPaise
          )}`
        );
      }
    }

    doc.moveDown(1.5);
    doc
      .fontSize(8)
      .text(`Generated by YTP Cafe POS on ${new Date().toLocaleString('en-IN')}`, {
        align: 'center',
      });

    doc.end();
  });
}
