import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Search, UserPlus } from 'lucide-react';
import type { Customer } from '../../shared/types';
import { apiRequest } from '../lib/api';
import { formatCurrency, formatDateTime } from '../lib/format';
import { useAuthStore } from '../store/authStore';

interface CustomerDetailResponse {
  customer: Customer;
  orders: Array<{
    id: number;
    orderNumber: string;
    orderType: string;
    paymentMethod: string;
    paymentStatus: string;
    status: string;
    grandTotalPaise: number;
    createdAt: string;
  }>;
}

export function CustomersPage() {
  const { token, settings } = useAuthStore();
  const currency =
    settings?.currencySymbol === 'Rs.' ? '₹' : (settings?.currencySymbol ?? '₹');

  const [query, setQuery] = useState('');
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [selected, setSelected] = useState<CustomerDetailResponse | null>(null);

  const [name, setName] = useState('');
  const [mobile, setMobile] = useState('');
  const [email, setEmail] = useState('');
  const [preferences, setPreferences] = useState('');
  const [whatsappConsent, setWhatsappConsent] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const loadCustomers = useCallback(async () => {
    if (!token) return;
    const rows = await apiRequest<Customer[]>(
      `/api/customers?q=${encodeURIComponent(query)}`,
      { token }
    );
    setCustomers(rows);
  }, [token, query]);

  useEffect(() => {
    void loadCustomers();
  }, [loadCustomers]);

  const loadDetail = async (id: number) => {
    if (!token) return;
    const detail = await apiRequest<CustomerDetailResponse>(
      `/api/customers/${id}`,
      { token }
    );
    setSelected(detail);
  };

  const handleCreateCustomer = async (e: FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setMsg(null);
    try {
      await apiRequest<Customer>('/api/customers', {
        method: 'POST',
        token,
        body: {
          name: name.trim(),
          mobile: mobile.trim() || null,
          email: email.trim() || null,
          preferences: preferences.trim() || null,
          whatsappConsent,
        },
      });
      setName('');
      setMobile('');
      setEmail('');
      setPreferences('');
      setWhatsappConsent(false);
      setMsg('Customer saved.');
      await loadCustomers();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Failed to save customer');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold text-espresso-950">
          Customer Management
        </h2>
        <p className="text-sm text-espresso-700">
          Search customers by mobile number, track preferences, WhatsApp consent & order history
        </p>
      </div>

      {msg && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm font-medium text-amber-900">
          {msg}
        </div>
      )}

      <form
        onSubmit={handleCreateCustomer}
        className="grid grid-cols-1 gap-3 rounded-xl border border-crema-200 bg-white p-5 shadow-sm md:grid-cols-6"
      >
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
          placeholder="Customer name"
          className="rounded-lg border border-crema-200 px-3 py-2 text-sm"
        />
        <input
          type="tel"
          maxLength={10}
          value={mobile}
          onChange={(e) => setMobile(e.target.value)}
          placeholder="10-digit mobile"
          className="rounded-lg border border-crema-200 px-3 py-2 text-sm"
        />
        <input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="Email (optional)"
          className="rounded-lg border border-crema-200 px-3 py-2 text-sm"
        />
        <input
          type="text"
          value={preferences}
          onChange={(e) => setPreferences(e.target.value)}
          placeholder="Preferences (e.g. Less sugar)"
          className="rounded-lg border border-crema-200 px-3 py-2 text-sm"
        />
        <label className="flex items-center gap-2 text-xs font-medium text-espresso-800">
          <input
            type="checkbox"
            checked={whatsappConsent}
            onChange={(e) => setWhatsappConsent(e.target.checked)}
            className="accent-amber-600"
          />
          WhatsApp Opt-in
        </label>
        <button
          type="submit"
          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700"
        >
          <UserPlus className="h-4 w-4" />
          Save
        </button>
      </form>

      <div className="relative max-w-md">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-espresso-700/60" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search by mobile number or name..."
          className="w-full rounded-xl border border-crema-200 bg-white py-2.5 pl-10 pr-4 text-sm outline-none focus:border-amber-600"
        />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="rounded-xl border border-crema-200 bg-white p-4 shadow-sm lg:col-span-2">
          {customers.length === 0 ? (
            <p className="p-6 text-center text-sm text-espresso-700">
              No customers found.
            </p>
          ) : (
            <div className="divide-y divide-crema-100">
              {customers.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => void loadDetail(c.id)}
                  className={`flex w-full items-center justify-between rounded-lg px-3 py-3 text-left transition ${
                    selected?.customer.id === c.id
                      ? 'bg-amber-50'
                      : 'hover:bg-crema-50'
                  }`}
                >
                  <div>
                    <p className="text-sm font-bold text-espresso-950">
                      {c.name}
                    </p>
                    <p className="text-xs text-espresso-700">
                      {c.mobile ?? 'No mobile'}{' '}
                      {c.preferences ? `• ${c.preferences}` : ''}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-sm font-bold text-espresso-950">
                      {formatCurrency(c.totalSpentPaise, currency)}
                    </p>
                    <p className="text-xs text-espresso-700">
                      {c.totalOrders} orders
                    </p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-crema-200 bg-white p-5 shadow-sm">
          {!selected ? (
            <p className="text-sm text-espresso-700">
              Select a customer to view order history & preferences.
            </p>
          ) : (
            <div className="space-y-4">
              <div>
                <h3 className="text-lg font-bold text-espresso-950">
                  {selected.customer.name}
                </h3>
                <p className="text-xs text-espresso-700">
                  {selected.customer.mobile ?? 'No mobile'} • WhatsApp Consent:{' '}
                  <strong>
                    {selected.customer.whatsappConsent ? 'Yes' : 'No'}
                  </strong>
                </p>
                {selected.customer.preferences && (
                  <p className="mt-1 rounded-lg bg-crema-50 px-2.5 py-1.5 text-xs text-espresso-800">
                    Preference: {selected.customer.preferences}
                  </p>
                )}
              </div>

              <div>
                <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-espresso-700">
                  Order History ({selected.orders.length})
                </h4>
                <div className="max-h-72 space-y-2 overflow-y-auto">
                  {selected.orders.map((o) => (
                    <div
                      key={o.id}
                      className="flex items-center justify-between rounded-lg border border-crema-100 px-3 py-2 text-xs"
                    >
                      <div>
                        <p className="font-semibold text-espresso-950">
                          {o.orderNumber}
                        </p>
                        <p className="text-espresso-700">
                          {formatDateTime(o.createdAt)}
                        </p>
                      </div>
                      <span className="font-bold text-espresso-950">
                        {formatCurrency(o.grandTotalPaise, currency)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
