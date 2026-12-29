import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  DatabaseBackup,
  Download,
  FileSpreadsheet,
  FileText,
  HardDriveUpload,
  Plus,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type { BackupLog, ExpenseCategory } from '../../shared/types';
import type { SalesReportSummary } from '../../backend/repositories/reportRepo';
import { apiRequest, getApiBaseUrl } from '../lib/api';
import { formatCurrency, formatDateTime } from '../lib/format';
import { useAuthStore } from '../store/authStore';

function toLocalDateStr(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function ReportsPage() {
  const { token, user, settings } = useAuthStore();
  const isAdmin = user?.role === 'admin';
  const currency =
    settings?.currencySymbol === 'Rs.' ? '₹' : (settings?.currencySymbol ?? '₹');

  const today = toLocalDateStr(new Date());
  const [tab, setTab] = useState<'sales' | 'expenses' | 'backups'>('sales');
  const [fromDate, setFromDate] = useState(today);
  const [toDate, setToDate] = useState(today);
  const [report, setReport] = useState<SalesReportSummary | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  // Expense form
  const [expTitle, setExpTitle] = useState('');
  const [expCategory, setExpCategory] = useState<ExpenseCategory>('ingredients');
  const [expAmountRupees, setExpAmountRupees] = useState('');
  const [expDate, setExpDate] = useState(today);
  const [expNotes, setExpNotes] = useState('');

  // Backup state
  const [defaultBackupDir, setDefaultBackupDir] = useState('');
  const [backupLogs, setBackupLogs] = useState<BackupLog[]>([]);
  const [usbDir, setUsbDir] = useState('');
  const [restorePath, setRestorePath] = useState('');

  const loadReport = useCallback(async () => {
    if (!token) return;
    const data = await apiRequest<SalesReportSummary>(
      `/api/reports/summary?from=${fromDate}&to=${toDate}`,
      { token }
    );
    setReport(data);
  }, [token, fromDate, toDate]);

  const loadBackups = useCallback(async () => {
    if (!token || !isAdmin) return;
    const res = await apiRequest<{
      defaultBackupDir: string;
      logs: BackupLog[];
    }>('/api/backups', { token });
    setDefaultBackupDir(res.defaultBackupDir);
    setBackupLogs(res.logs);
  }, [token, isAdmin]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  useEffect(() => {
    if (tab === 'backups' && isAdmin) {
      void loadBackups();
    }
  }, [tab, isAdmin, loadBackups]);

  const setQuickRange = (kind: 'today' | 'week' | 'month') => {
    const end = new Date();
    const start = new Date();
    if (kind === 'week') start.setDate(end.getDate() - 6);
    if (kind === 'month') start.setDate(1);
    setFromDate(toLocalDateStr(start));
    setToDate(toLocalDateStr(end));
  };

  const downloadExport = async (format: 'excel' | 'pdf') => {
    if (!token) return;
    setMsg(null);
    try {
      const baseUrl = await getApiBaseUrl();
      const res = await fetch(
        `${baseUrl}/api/reports/export/${format}?from=${fromDate}&to=${toDate}`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!res.ok) throw new Error('Export failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ytp-cafe-report-${fromDate}-to-${toDate}.${
        format === 'excel' ? 'xlsx' : 'pdf'
      }`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setMsg(`${format.toUpperCase()} report downloaded.`);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Export failed');
    }
  };

  const handleAddExpense = async (e: FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setMsg(null);
    try {
      await apiRequest('/api/expenses', {
        method: 'POST',
        token,
        body: {
          title: expTitle.trim(),
          category: expCategory,
          amountPaise: Math.round((Number.parseFloat(expAmountRupees) || 0) * 100),
          expenseDate: expDate,
          notes: expNotes.trim() || null,
        },
      });
      setExpTitle('');
      setExpAmountRupees('');
      setExpNotes('');
      setMsg('Expense recorded.');
      await loadReport();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Failed to record expense');
    }
  };

  const handleDeleteExpense = async (id: number) => {
    if (!token) return;
    await apiRequest(`/api/expenses/${id}`, { method: 'DELETE', token });
    await loadReport();
  };

  const handleCreateBackup = async (backupType: 'manual_local' | 'manual_usb') => {
    if (!token) return;
    setMsg(null);
    try {
      const log = await apiRequest<BackupLog>('/api/backups/create', {
        method: 'POST',
        token,
        body: {
          backupType,
          targetDir:
            backupType === 'manual_usb' && usbDir.trim()
              ? usbDir.trim()
              : undefined,
        },
      });
      setMsg(`Backup created: ${log.filePath}`);
      await loadBackups();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Backup failed');
    }
  };

  const handleVerifyBackup = async (filePath: string) => {
    if (!token) return;
    setMsg(null);
    const res = await apiRequest<{ valid: boolean; error?: string }>(
      '/api/backups/verify',
      { method: 'POST', token, body: { filePath } }
    );
    setMsg(
      res.valid
        ? `Backup integrity verified OK: ${filePath}`
        : `Backup verification failed: ${res.error}`
    );
  };

  const handleRestoreBackup = async () => {
    if (!token || !restorePath.trim()) return;
    setMsg(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        restoredTables: number;
        safetyBackupPath: string;
      }>('/api/backups/restore', {
        method: 'POST',
        token,
        body: { filePath: restorePath.trim() },
      });
      setMsg(
        `Database restored (${res.restoredTables} tables). Safety backup saved to: ${res.safetyBackupPath}`
      );
      setRestorePath('');
      await loadBackups();
      await loadReport();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Restore failed');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-espresso-950">
            Reports, Expenses & Backups
          </h2>
          <p className="text-sm text-espresso-700">
            Sales analytics, Excel/PDF exports, expense tracking & safe SQLite backups
          </p>
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => void downloadExport('excel')}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
          >
            <FileSpreadsheet className="h-4 w-4" />
            Export Excel
          </button>
          <button
            type="button"
            onClick={() => void downloadExport('pdf')}
            className="inline-flex items-center gap-1.5 rounded-xl bg-espresso-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-espresso-800"
          >
            <FileText className="h-4 w-4" />
            Export PDF
          </button>
        </div>
      </div>

      {msg && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm font-medium text-amber-900">
          {msg}
        </div>
      )}

      {/* Sub-tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2">
          {(
            [
              ['sales', 'Sales & Profit Report'],
              ['expenses', 'Expenses'],
              ...(isAdmin ? [['backups', 'Backup & Restore']] : []),
            ] as Array<[typeof tab, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`rounded-xl px-4 py-2 text-xs font-semibold ${
                tab === id
                  ? 'bg-amber-600 text-white'
                  : 'border border-crema-200 bg-white text-espresso-800 hover:bg-crema-100'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {tab !== 'backups' && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => setQuickRange('today')}
              className="rounded-lg border border-crema-200 bg-white px-2.5 py-1.5 font-semibold hover:bg-crema-100"
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => setQuickRange('week')}
              className="rounded-lg border border-crema-200 bg-white px-2.5 py-1.5 font-semibold hover:bg-crema-100"
            >
              7 Days
            </button>
            <button
              type="button"
              onClick={() => setQuickRange('month')}
              className="rounded-lg border border-crema-200 bg-white px-2.5 py-1.5 font-semibold hover:bg-crema-100"
            >
              This Month
            </button>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="rounded-lg border border-crema-200 bg-white px-2 py-1.5"
            />
            <span>to</span>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="rounded-lg border border-crema-200 bg-white px-2 py-1.5"
            />
          </div>
        )}
      </div>

      {tab === 'sales' && report && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-6">
            {[
              ['Net Sales', formatCurrency(report.netSalesPaise, currency)],
              ['Orders', String(report.totalOrders)],
              ['Discounts', formatCurrency(report.totalDiscountPaise, currency)],
              ['GST Total', formatCurrency(report.totalTaxPaise, currency)],
              ['Expenses', formatCurrency(report.totalExpensesPaise, currency)],
              [
                'Est. Net Profit',
                formatCurrency(report.estimatedNetProfitPaise, currency),
              ],
            ].map(([label, val]) => (
              <div
                key={label}
                className="rounded-xl border border-crema-200 bg-white p-4 shadow-sm"
              >
                <p className="text-xs font-semibold text-espresso-700/80">
                  {label}
                </p>
                <p className="mt-1.5 text-xl font-bold text-espresso-950">
                  {val}
                </p>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="rounded-xl border border-crema-200 bg-white p-5 shadow-sm">
              <h3 className="mb-3 text-base font-semibold text-espresso-900">
                Payment-Method Collections
              </h3>
              {report.paymentBreakdown.length === 0 ? (
                <p className="text-sm text-espresso-700">No paid orders.</p>
              ) : (
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-crema-200 text-xs uppercase text-espresso-700/70">
                      <th className="py-2">Method</th>
                      <th className="py-2 text-right">Orders</th>
                      <th className="py-2 text-right">Collected</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-crema-100">
                    {report.paymentBreakdown.map((p) => (
                      <tr key={p.method}>
                        <td className="py-2 font-semibold uppercase">
                          {p.method}
                        </td>
                        <td className="py-2 text-right">{p.orderCount}</td>
                        <td className="py-2 text-right font-bold">
                          {formatCurrency(p.amountPaise, currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div className="rounded-xl border border-crema-200 bg-white p-5 shadow-sm">
              <h3 className="mb-3 text-base font-semibold text-espresso-900">
                Product-Wise Sales & Profit
              </h3>
              {report.productSales.length === 0 ? (
                <p className="text-sm text-espresso-700">No sales in range.</p>
              ) : (
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-crema-200 text-xs uppercase text-espresso-700/70">
                      <th className="py-2">Product</th>
                      <th className="py-2 text-right">Qty</th>
                      <th className="py-2 text-right">Revenue</th>
                      <th className="py-2 text-right">Est. Profit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-crema-100">
                    {report.productSales.map((item) => (
                      <tr key={item.productId}>
                        <td className="py-2 font-medium">
                          {item.productName}
                        </td>
                        <td className="py-2 text-right">{item.quantity}</td>
                        <td className="py-2 text-right">
                          {formatCurrency(item.revenuePaise, currency)}
                        </td>
                        <td className="py-2 text-right font-semibold text-emerald-700">
                          {formatCurrency(item.grossProfitPaise, currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}

      {tab === 'expenses' && report && (
        <div className="space-y-6">
          <form
            onSubmit={handleAddExpense}
            className="grid grid-cols-1 gap-3 rounded-xl border border-crema-200 bg-white p-5 shadow-sm md:grid-cols-6"
          >
            <input
              type="text"
              value={expTitle}
              onChange={(e) => setExpTitle(e.target.value)}
              required
              placeholder="Expense (e.g. Milk purchase)"
              className="rounded-lg border border-crema-200 px-3 py-2 text-sm md:col-span-2"
            />
            <select
              value={expCategory}
              onChange={(e) =>
                setExpCategory(e.target.value as ExpenseCategory)
              }
              className="rounded-lg border border-crema-200 px-3 py-2 text-sm"
            >
              <option value="ingredients">Ingredients</option>
              <option value="utilities">Utilities</option>
              <option value="rent">Rent</option>
              <option value="salary">Salary</option>
              <option value="maintenance">Maintenance</option>
              <option value="other">Other</option>
            </select>
            <input
              type="number"
              min="1"
              step="0.01"
              value={expAmountRupees}
              onChange={(e) => setExpAmountRupees(e.target.value)}
              required
              placeholder="Amount (₹)"
              className="rounded-lg border border-crema-200 px-3 py-2 text-sm"
            />
            <input
              type="date"
              value={expDate}
              onChange={(e) => setExpDate(e.target.value)}
              required
              className="rounded-lg border border-crema-200 px-3 py-2 text-sm"
            />
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700"
            >
              <Plus className="h-4 w-4" />
              Add Expense
            </button>
          </form>

          <div className="rounded-xl border border-crema-200 bg-white p-5 shadow-sm overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-crema-200 text-xs uppercase text-espresso-700/70">
                  <th className="py-2">Date</th>
                  <th className="py-2">Title</th>
                  <th className="py-2">Category</th>
                  <th className="py-2 text-right">Amount</th>
                  {isAdmin && <th className="py-2 text-right">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-crema-100">
                {report.expenses.map((exp) => (
                  <tr key={exp.id}>
                    <td className="py-2 text-xs text-espresso-700">
                      {exp.expenseDate}
                    </td>
                    <td className="py-2 font-semibold">{exp.title}</td>
                    <td className="py-2 capitalize text-espresso-700">
                      {exp.category}
                    </td>
                    <td className="py-2 text-right font-bold">
                      {formatCurrency(exp.amountPaise, currency)}
                    </td>
                    {isAdmin && (
                      <td className="py-2 text-right">
                        <button
                          type="button"
                          onClick={() => void handleDeleteExpense(exp.id)}
                          className="rounded p-1 text-red-600 hover:bg-red-50"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'backups' && isAdmin && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="space-y-3 rounded-xl border border-crema-200 bg-white p-5 shadow-sm">
              <div className="flex items-center gap-2">
                <DatabaseBackup className="h-5 w-5 text-amber-700" />
                <h3 className="text-base font-semibold text-espresso-900">
                  Create Backup (Local or USB)
                </h3>
              </div>
              <p className="text-xs text-espresso-700">
                Automatic daily backups run at startup to:{' '}
                <code className="rounded bg-crema-100 px-1 py-0.5">
                  {defaultBackupDir || './backups'}
                </code>
              </p>

              <button
                type="button"
                onClick={() => void handleCreateBackup('manual_local')}
                className="inline-flex items-center gap-2 rounded-xl bg-amber-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-amber-700"
              >
                <Download className="h-4 w-4" />
                Create Local Backup Now
              </button>

              <div className="flex gap-2 pt-2">
                <input
                  type="text"
                  value={usbDir}
                  onChange={(e) => setUsbDir(e.target.value)}
                  placeholder="USB / external folder path (e.g. E:\CafeBackups)"
                  className="flex-1 rounded-lg border border-crema-200 px-3 py-2 text-xs"
                />
                <button
                  type="button"
                  onClick={() => void handleCreateBackup('manual_usb')}
                  className="rounded-lg bg-espresso-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-espresso-800"
                >
                  Backup to USB
                </button>
              </div>
            </div>

            <div className="space-y-3 rounded-xl border border-crema-200 bg-white p-5 shadow-sm">
              <div className="flex items-center gap-2">
                <HardDriveUpload className="h-5 w-5 text-red-700" />
                <h3 className="text-base font-semibold text-espresso-900">
                  Restore from Backup
                </h3>
              </div>
              <p className="text-xs text-espresso-700">
                A safety <code>pre_restore</code> snapshot is automatically created before any restore runs.
              </p>
              <input
                type="text"
                value={restorePath}
                onChange={(e) => setRestorePath(e.target.value)}
                placeholder="Full path to .db backup file"
                className="w-full rounded-lg border border-crema-200 px-3 py-2 text-xs"
              />
              <button
                type="button"
                disabled={!restorePath.trim()}
                onClick={() => void handleRestoreBackup()}
                className="rounded-xl bg-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50"
              >
                Verify & Restore Database
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-crema-200 bg-white p-5 shadow-sm overflow-x-auto">
            <h3 className="mb-3 text-base font-semibold text-espresso-900">
              Backup History & SHA-256 Checksums
            </h3>
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-crema-200 text-xs uppercase text-espresso-700/70">
                  <th className="py-2">Type</th>
                  <th className="py-2">File Path</th>
                  <th className="py-2">Size</th>
                  <th className="py-2">Time</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-crema-100">
                {backupLogs.map((b) => (
                  <tr key={b.id}>
                    <td className="py-2 text-xs font-semibold uppercase text-amber-800">
                      {b.backupType.replace('_', ' ')}
                    </td>
                    <td className="py-2 font-mono text-[11px] text-espresso-800">
                      {b.filePath}
                    </td>
                    <td className="py-2 text-xs">
                      {(b.fileSizeBytes / 1024).toFixed(1)} KB
                    </td>
                    <td className="py-2 text-xs text-espresso-700">
                      {formatDateTime(b.createdAt)}
                    </td>
                    <td className="py-2 text-right space-x-2">
                      <button
                        type="button"
                        onClick={() => void handleVerifyBackup(b.filePath)}
                        className="inline-flex items-center gap-1 rounded-lg border border-crema-200 px-2.5 py-1 text-xs font-semibold hover:bg-crema-100"
                      >
                        <ShieldCheck className="h-3.5 w-3.5" />
                        Verify
                      </button>
                      <button
                        type="button"
                        onClick={() => setRestorePath(b.filePath)}
                        className="rounded-lg border border-crema-200 px-2.5 py-1 text-xs font-semibold hover:bg-crema-100"
                      >
                        Select
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
