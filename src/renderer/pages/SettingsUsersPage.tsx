import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Printer, RefreshCw, ShieldCheck, UserPlus } from 'lucide-react';
import type {
  ActivityLog,
  PrinterInterfaceMode,
  UserRecord,
  UserRole,
} from '../../shared/types';
import { apiRequest } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { useAuthStore } from '../store/authStore';

export function SettingsUsersPage() {
  const { token, user: currentUser, settings, refreshSettings } = useAuthStore();
  const [users, setUsers] = useState<UserRecord[]>([]);
  const [logs, setLogs] = useState<ActivityLog[]>([]);
  const [cafeName, setCafeName] = useState(settings?.cafeName ?? 'YTP Cafe');
  const [address, setAddress] = useState(settings?.address ?? '');
  const [phone, setPhone] = useState(settings?.phone ?? '');
  const [gstEnabled, setGstEnabled] = useState(settings?.gstEnabled ?? false);
  const [gstin, setGstin] = useState(settings?.gstin ?? '');
  const [settingsMsg, setSettingsMsg] = useState<string | null>(null);

  const [newUsername, setNewUsername] = useState('');
  const [newFullName, setNewFullName] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('staff');
  const [newPassword, setNewPassword] = useState('');
  const [userMsg, setUserMsg] = useState<string | null>(null);

  // Printer state
  const [detectedPrinters, setDetectedPrinters] = useState<string[]>([]);
  const [printerStatusText, setPrinterStatusText] = useState('Not checked');
  const [printerConnected, setPrinterConnected] = useState(false);
  const [printerName, setPrinterName] = useState(settings?.printerName ?? '');
  const [printerInterface, setPrinterInterface] = useState<PrinterInterfaceMode>(
    settings?.printerInterface ?? 'windows_spooler'
  );
  const [printerPaperWidthMm, setPrinterPaperWidthMm] = useState(
    settings?.printerPaperWidthMm ?? 80
  );
  const [printerAutoCut, setPrinterAutoCut] = useState(
    settings?.printerAutoCut ?? true
  );
  const [printerPrintKotAuto, setPrinterPrintKotAuto] = useState(
    settings?.printerPrintKotAuto ?? true
  );
  const [printerPrintReceiptAuto, setPrinterPrintReceiptAuto] = useState(
    settings?.printerPrintReceiptAuto ?? true
  );
  const [printerMsg, setPrinterMsg] = useState<string | null>(null);

  const loadAdminData = useCallback(async () => {
    if (!token) return;
    const [userList, activityList] = await Promise.all([
      apiRequest<UserRecord[]>('/api/users', { token }),
      apiRequest<ActivityLog[]>('/api/activity-logs', { token }),
    ]);
    setUsers(userList);
    setLogs(activityList);
  }, [token]);

  const loadPrinterInfo = useCallback(async () => {
    if (!token) return;
    try {
      const res = await apiRequest<{
        printers: string[];
        status: { connected: boolean; statusText: string };
      }>('/api/printer/detect', { token });
      setDetectedPrinters(res.printers);
      setPrinterConnected(res.status.connected);
      setPrinterStatusText(res.status.statusText);
    } catch {
      setPrinterStatusText('Unable to detect printers');
    }
  }, [token]);

  useEffect(() => {
    void loadAdminData();
    void loadPrinterInfo();
  }, [loadAdminData, loadPrinterInfo]);

  useEffect(() => {
    if (settings) {
      setCafeName(settings.cafeName);
      setAddress(settings.address);
      setPhone(settings.phone);
      setGstEnabled(settings.gstEnabled);
      setGstin(settings.gstin ?? '');
      setPrinterName(settings.printerName ?? '');
      setPrinterInterface(settings.printerInterface);
      setPrinterPaperWidthMm(settings.printerPaperWidthMm);
      setPrinterAutoCut(settings.printerAutoCut);
      setPrinterPrintKotAuto(settings.printerPrintKotAuto);
      setPrinterPrintReceiptAuto(settings.printerPrintReceiptAuto);
    }
  }, [settings]);

  const handleSavePrinterSettings = async (e: FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setPrinterMsg(null);
    try {
      await apiRequest('/api/settings', {
        method: 'PATCH',
        token,
        body: {
          printerName: printerName.trim() || null,
          printerInterface,
          printerPaperWidthMm,
          printerAutoCut,
          printerPrintKotAuto,
          printerPrintReceiptAuto,
        },
      });
      await refreshSettings();
      await loadPrinterInfo();
      setPrinterMsg('Printer settings saved.');
    } catch (err) {
      setPrinterMsg(
        err instanceof Error ? err.message : 'Failed to save printer settings'
      );
    }
  };

  const handleTestPrint = async () => {
    if (!token) return;
    setPrinterMsg(null);
    try {
      const res = await apiRequest<{ success: boolean; bytesWritten: number }>(
        '/api/printer/test-print',
        { method: 'POST', token }
      );
      setPrinterMsg(`Test print sent (${res.bytesWritten} bytes). Check printer!`);
    } catch (err) {
      setPrinterMsg(err instanceof Error ? err.message : 'Test print failed');
    }
  };

  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setSettingsMsg(null);
    try {
      await apiRequest('/api/settings', {
        method: 'PATCH',
        token,
        body: {
          cafeName,
          address,
          phone,
          gstEnabled,
          gstin: gstEnabled && gstin.trim() ? gstin.trim().toUpperCase() : null,
        },
      });
      await refreshSettings();
      await loadAdminData();
      setSettingsMsg('Cafe & tax settings saved.');
    } catch (err) {
      setSettingsMsg(
        err instanceof Error ? err.message : 'Failed to save settings'
      );
    }
  };

  const handleCreateUser = async (e: FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setUserMsg(null);
    try {
      await apiRequest('/api/users', {
        method: 'POST',
        token,
        body: {
          username: newUsername,
          fullName: newFullName,
          role: newRole,
          password: newPassword,
        },
      });
      setNewUsername('');
      setNewFullName('');
      setNewPassword('');
      setUserMsg('User account created.');
      await loadAdminData();
    } catch (err) {
      setUserMsg(err instanceof Error ? err.message : 'Failed to create user');
    }
  };

  const handleToggleUser = async (u: UserRecord) => {
    if (!token) return;
    await apiRequest(`/api/users/${u.id}/status`, {
      method: 'PATCH',
      token,
      body: { isActive: !u.isActive },
    });
    await loadAdminData();
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold text-espresso-950">
          Settings, Staff & Security Logs
        </h2>
        <p className="text-sm text-espresso-700">
          Owner/Admin only configuration for cafe profile, tax mode, and staff logins
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        {/* Cafe & Tax Configuration */}
        <form
          onSubmit={handleSaveSettings}
          className="space-y-4 rounded-xl border border-crema-200 bg-white p-5 shadow-sm"
        >
          <h3 className="text-base font-semibold text-espresso-900">
            Cafe Profile & Tax Configuration
          </h3>

          <div>
            <label className="mb-1 block text-xs font-semibold text-espresso-800">
              Cafe Name
            </label>
            <input
              type="text"
              value={cafeName}
              onChange={(e) => setCafeName(e.target.value)}
              required
              className="w-full rounded-lg border border-crema-200 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-espresso-800">
              Address (shown on receipt)
            </label>
            <input
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="w-full rounded-lg border border-crema-200 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-espresso-800">
              Contact Phone
            </label>
            <input
              type="text"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="w-full rounded-lg border border-crema-200 px-3 py-2 text-sm"
            />
          </div>

          <div className="flex items-center justify-between rounded-lg bg-crema-50 p-3">
            <div>
              <p className="text-sm font-semibold text-espresso-900">
                Enable GST Billing
              </p>
              <p className="text-xs text-espresso-700">
                Keep off for Non-GST billing; enable when GST registered
              </p>
            </div>
            <input
              type="checkbox"
              checked={gstEnabled}
              onChange={(e) => setGstEnabled(e.target.checked)}
              className="h-4 w-4 accent-amber-600"
            />
          </div>

          {gstEnabled && (
            <div>
              <label className="mb-1 block text-xs font-semibold text-espresso-800">
                GSTIN
              </label>
              <input
                type="text"
                value={gstin}
                onChange={(e) => setGstin(e.target.value)}
                placeholder="27ABCDE1234F1Z5"
                className="w-full rounded-lg border border-crema-200 px-3 py-2 text-sm uppercase"
              />
            </div>
          )}

          {settingsMsg && (
            <p className="text-sm font-medium text-amber-800">{settingsMsg}</p>
          )}

          <button
            type="submit"
            className="rounded-xl bg-amber-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-amber-700"
          >
            Save Cafe Settings
          </button>
        </form>

        {/* Create User */}
        <form
          onSubmit={handleCreateUser}
          className="space-y-4 rounded-xl border border-crema-200 bg-white p-5 shadow-sm"
        >
          <div className="flex items-center gap-2">
            <UserPlus className="h-4 w-4 text-amber-700" />
            <h3 className="text-base font-semibold text-espresso-900">
              Add Staff / Owner Login
            </h3>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-espresso-800">
                Username
              </label>
              <input
                type="text"
                value={newUsername}
                onChange={(e) => setNewUsername(e.target.value)}
                required
                placeholder="cashier1"
                className="w-full rounded-lg border border-crema-200 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-espresso-800">
                Role
              </label>
              <select
                value={newRole}
                onChange={(e) => setNewRole(e.target.value as UserRole)}
                className="w-full rounded-lg border border-crema-200 px-3 py-2 text-sm"
              >
                <option value="staff">Staff (POS & Orders)</option>
                <option value="admin">Owner / Admin</option>
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-espresso-800">
              Full Name
            </label>
            <input
              type="text"
              value={newFullName}
              onChange={(e) => setNewFullName(e.target.value)}
              required
              placeholder="Counter Staff"
              className="w-full rounded-lg border border-crema-200 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-espresso-800">
              Password (min 6 chars)
            </label>
            <input
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              required
              minLength={6}
              className="w-full rounded-lg border border-crema-200 px-3 py-2 text-sm"
            />
          </div>

          {userMsg && (
            <p className="text-sm font-medium text-amber-800">{userMsg}</p>
          )}

          <button
            type="submit"
            className="rounded-xl bg-espresso-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-espresso-800"
          >
            Create Account
          </button>
        </form>
      </div>

      {/* Thermal Printer Settings (NGX TP900) */}
      <form
        onSubmit={handleSavePrinterSettings}
        className="space-y-4 rounded-xl border border-crema-200 bg-white p-5 shadow-sm"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Printer className="h-5 w-5 text-amber-700" />
            <div>
              <h3 className="text-base font-semibold text-espresso-900">
                Thermal Printer Configuration (NGX TP900)
              </h3>
              <p className="text-xs text-espresso-700">
                Status:{' '}
                <span
                  className={`font-semibold ${
                    printerConnected ? 'text-emerald-700' : 'text-amber-700'
                  }`}
                >
                  {printerStatusText}
                </span>
              </p>
            </div>
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void loadPrinterInfo()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-crema-200 px-3 py-1.5 text-xs font-semibold hover:bg-crema-100"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Detect Printers
            </button>
            <button
              type="button"
              onClick={() => void handleTestPrint()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-espresso-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-espresso-800"
            >
              <Printer className="h-3.5 w-3.5" />
              Send Test Print
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-semibold text-espresso-800">
              Windows Printer Queue
            </label>
            <select
              value={printerName}
              onChange={(e) => setPrinterName(e.target.value)}
              className="w-full rounded-lg border border-crema-200 px-3 py-2 text-sm"
            >
              <option value="">-- Select Printer --</option>
              {detectedPrinters.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-espresso-800">
              Interface Mode
            </label>
            <select
              value={printerInterface}
              onChange={(e) =>
                setPrinterInterface(e.target.value as PrinterInterfaceMode)
              }
              className="w-full rounded-lg border border-crema-200 px-3 py-2 text-sm"
            >
              <option value="windows_spooler">Windows Spooler RAW (USB)</option>
              <option value="tcp_escpos">LAN ESC/POS (TCP 9100)</option>
              <option value="mock">Mock Preview Mode</option>
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-espresso-800">
              Paper Width
            </label>
            <select
              value={printerPaperWidthMm}
              onChange={(e) => setPrinterPaperWidthMm(Number(e.target.value))}
              className="w-full rounded-lg border border-crema-200 px-3 py-2 text-sm"
            >
              <option value={80}>80mm (Standard 3-inch TP900)</option>
              <option value={58}>58mm (2-inch)</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap gap-6 text-sm text-espresso-800">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={printerAutoCut}
              onChange={(e) => setPrinterAutoCut(e.target.checked)}
              className="accent-amber-600"
            />
            Auto-cut after each printout
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={printerPrintKotAuto}
              onChange={(e) => setPrinterPrintKotAuto(e.target.checked)}
              className="accent-amber-600"
            />
            Auto-print KOT on order placement
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={printerPrintReceiptAuto}
              onChange={(e) => setPrinterPrintReceiptAuto(e.target.checked)}
              className="accent-amber-600"
            />
            Auto-print Customer Receipt after payment
          </label>
        </div>

        {printerMsg && (
          <p className="text-sm font-medium text-amber-800">{printerMsg}</p>
        )}

        <button
          type="submit"
          className="rounded-xl bg-amber-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-amber-700"
        >
          Save Printer Settings
        </button>
      </form>

      {/* Users Table */}
      <div className="rounded-xl border border-crema-200 bg-white p-5 shadow-sm">
        <div className="mb-3 flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-amber-700" />
          <h3 className="text-base font-semibold text-espresso-900">
            Staff & Admin Accounts
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-crema-200 text-xs uppercase text-espresso-700/70">
                <th className="py-2">Name</th>
                <th className="py-2">Username</th>
                <th className="py-2">Role</th>
                <th className="py-2">Status</th>
                <th className="py-2 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-crema-100">
              {users.map((u) => (
                <tr key={u.id}>
                  <td className="py-2.5 font-medium text-espresso-950">
                    {u.fullName}
                  </td>
                  <td className="py-2.5 text-espresso-800">{u.username}</td>
                  <td className="py-2.5 uppercase text-xs font-semibold text-amber-800">
                    {u.role}
                  </td>
                  <td className="py-2.5">
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                        u.isActive
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-gray-100 text-gray-600'
                      }`}
                    >
                      {u.isActive ? 'Active' : 'Inactive'}
                    </span>
                  </td>
                  <td className="py-2.5 text-right">
                    {u.id !== currentUser?.id && (
                      <button
                        type="button"
                        onClick={() => void handleToggleUser(u)}
                        className="rounded-lg border border-crema-200 px-3 py-1 text-xs font-semibold text-espresso-800 hover:bg-crema-100"
                      >
                        {u.isActive ? 'Deactivate' : 'Activate'}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Activity Logs */}
      <div className="rounded-xl border border-crema-200 bg-white p-5 shadow-sm">
        <h3 className="mb-3 text-base font-semibold text-espresso-900">
          Recent Security & Activity Logs
        </h3>
        <div className="max-h-64 overflow-y-auto divide-y divide-crema-100 text-sm">
          {logs.map((log) => (
            <div key={log.id} className="flex items-center justify-between py-2">
              <div>
                <span className="font-semibold text-espresso-950">
                  {log.action}
                </span>
                {log.detailsJson && (
                  <span className="ml-2 text-xs text-espresso-700">
                    {log.detailsJson}
                  </span>
                )}
              </div>
              <span className="text-xs text-espresso-700/80">
                {formatDateTime(log.createdAt)}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
