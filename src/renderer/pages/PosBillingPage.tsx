import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDownAZ,
  CheckCircle2,
  ListOrdered,
  MessageCircle,
  Minus,
  Plus,
  Printer,
  QrCode,
  Search,
  Sparkles,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import type {
  Category,
  Customer,
  Order,
  OrderType,
  PaymentMethod,
  Product,
} from '../../shared/types';
import {
  getHighlightSegments,
  smartSearchProducts,
} from '../../shared/smartSearch';
import { apiRequest, getApiBaseUrl } from '../lib/api';
import {
  autoPrintOrderIfNeeded,
  printOrderKotSmart,
  printOrderReceiptSmart,
} from '../lib/printClient';
import { formatCurrency } from '../lib/format';
import { useAuthStore } from '../store/authStore';
import {
  calculateBillTotals,
  parseDiscountValue,
  usePosStore,
} from '../store/posStore';
import { PrintPreviewModal } from '../components/PrintPreviewModal';
import { UpiQrModal } from '../components/UpiQrModal';
import { shareOrderOnWhatsApp } from '../lib/whatsappLauncher';

function HighlightedText({ text, query }: { text: string; query: string }) {
  if (!query.trim()) return <>{text}</>;
  const segments = getHighlightSegments(text, query);
  return (
    <>
      {segments.map((seg, idx) =>
        seg.highlight ? (
          <mark
            key={idx}
            className="rounded bg-amber-200/80 px-0.5 text-espresso-950"
          >
            {seg.text}
          </mark>
        ) : (
          <span key={idx}>{seg.text}</span>
        )
      )}
    </>
  );
}

export function PosBillingPage() {
  const { token, settings } = useAuthStore();
  const pos = usePosStore();

  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [apiBaseUrl, setApiBaseUrl] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<number | 'all'>(
    'all'
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [sortMode, setSortMode] = useState<'menu' | 'alpha'>('menu');
  const [loadingMenu, setLoadingMenu] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastCreatedOrder, setLastCreatedOrder] = useState<Order | null>(null);
  const [showPrintPreview, setShowPrintPreview] = useState(false);
  const [showUpiQr, setShowUpiQr] = useState(false);
  const [printStatusMsg, setPrintStatusMsg] = useState<string | null>(null);
  const [printingKind, setPrintingKind] = useState<'kot' | 'receipt' | null>(null);
  const [customerLookupMsg, setCustomerLookupMsg] = useState<string | null>(
    null
  );

  const handleDirectPrint = async (kind: 'kot' | 'receipt') => {
    if (!token || !lastCreatedOrder) return;
    setPrintingKind(kind);
    setPrintStatusMsg(null);
    try {
      if (kind === 'kot') {
        await printOrderKotSmart(token, lastCreatedOrder.id);
      } else {
        await printOrderReceiptSmart(token, lastCreatedOrder.id);
      }
      setLastCreatedOrder((prev) =>
        prev
          ? {
              ...prev,
              kotPrintedCount:
                kind === 'kot'
                  ? prev.kotPrintedCount + 1
                  : prev.kotPrintedCount,
              receiptPrintedCount:
                kind === 'receipt'
                  ? prev.receiptPrintedCount + 1
                  : prev.receiptPrintedCount,
            }
          : prev
      );
      setPrintStatusMsg(
        kind === 'kot' ? 'KOT printed!' : 'Customer bill printed!'
      );
    } catch (err) {
      setPrintStatusMsg(err instanceof Error ? err.message : 'Print failed');
    } finally {
      setPrintingKind(null);
    }
  };

  const currency =
    settings?.currencySymbol === 'Rs.'
      ? '₹'
      : (settings?.currencySymbol ?? '₹');

  const loadMenu = useCallback(async () => {
    if (!token) return;
    setLoadingMenu(true);
    try {
      const [cats, prods, baseUrl] = await Promise.all([
        apiRequest<Category[]>('/api/categories', { token }),
        apiRequest<Product[]>('/api/products', { token }),
        getApiBaseUrl(),
      ]);
      setCategories(cats);
      setProducts(prods);
      setApiBaseUrl(baseUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load menu');
    } finally {
      setLoadingMenu(false);
    }
  }, [token]);

  useEffect(() => {
    void loadMenu();
  }, [loadMenu]);

  const categoryMap = useMemo(
    () => new Map(categories.map((c) => [c.id, c.name])),
    [categories]
  );

  const categoryCounts = useMemo(() => {
    const counts = new Map<number, number>();
    for (const p of products) {
      counts.set(p.categoryId, (counts.get(p.categoryId) ?? 0) + 1);
    }
    return counts;
  }, [products]);

  const cartQtyMap = useMemo(() => {
    const map = new Map<number, number>();
    for (const item of pos.items) {
      map.set(item.product.id, item.quantity);
    }
    return map;
  }, [pos.items]);

  const activeCategories = useMemo(
    () => categories.filter((c) => (categoryCounts.get(c.id) ?? 0) > 0),
    [categories, categoryCounts]
  );

  const trimmedQuery = searchQuery.trim();

  const searchResults = useMemo(() => {
    const basePool =
      selectedCategoryId === 'all'
        ? products
        : products.filter((p) => p.categoryId === selectedCategoryId);

    if (trimmedQuery) {
      return smartSearchProducts(basePool, trimmedQuery, categoryMap);
    }

    const sorted = [...basePool].sort((a, b) => {
      if (sortMode === 'alpha') return a.name.localeCompare(b.name);
      if (a.displayOrder !== b.displayOrder) {
        return a.displayOrder - b.displayOrder;
      }
      return a.name.localeCompare(b.name);
    });

    return sorted.map((product) => ({
      product,
      score: 0,
      matchType: 'exact' as const,
      matchedTokens: [] as string[],
    }));
  }, [products, selectedCategoryId, trimmedQuery, categoryMap, sortMode]);

  const groupedByCategory = useMemo(() => {
    if (trimmedQuery || selectedCategoryId !== 'all') return null;

    const groups: Array<{ category: Category; items: Product[] }> = [];
    for (const cat of activeCategories) {
      const catItems = searchResults
        .map((r) => r.product)
        .filter((p) => p.categoryId === cat.id);
      if (catItems.length > 0) {
        groups.push({ category: cat, items: catItems });
      }
    }
    return groups;
  }, [trimmedQuery, selectedCategoryId, activeCategories, searchResults]);

  const totals = useMemo(
    () =>
      calculateBillTotals(
        pos.items,
        pos.discountType,
        pos.discountInputRupeesOrPct,
        settings
      ),
    [pos.items, pos.discountType, pos.discountInputRupeesOrPct, settings]
  );

  const handleMobileLookup = async (mobileValue: string) => {
    pos.setCustomer({ customerMobile: mobileValue, customerId: null });
    setCustomerLookupMsg(null);
    if (!token || mobileValue.trim().length !== 10) return;

    try {
      const found = await apiRequest<Customer>(
        `/api/customers/by-mobile/${mobileValue.trim()}`,
        { token }
      );
      pos.setCustomer({
        customerId: found.id,
        customerName: found.name,
        whatsappConsent: found.whatsappConsent,
      });
      setCustomerLookupMsg(`Returning customer (${found.totalOrders} orders)`);
    } catch {
      setCustomerLookupMsg('New customer — will be saved with order');
    }
  };

  const handlePlaceOrder = async () => {
    if (!token || pos.items.length === 0) return;
    setError(null);
    setSubmitting(true);

    try {
      const mobileTrimmed = pos.customerMobile.trim();
      const idempotencyKey =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const created = await apiRequest<Order>('/api/orders', {
        method: 'POST',
        token,
        headers: { 'X-Idempotency-Key': idempotencyKey },
        body: {
          orderType: pos.orderType,
          paymentMethod: pos.paymentMethod,
          customerId: pos.customerId,
          customerName: pos.customerName.trim() || null,
          customerMobile: mobileTrimmed || null,
          whatsappConsent: pos.whatsappConsent,
          discountType: pos.discountType,
          discountValue: parseDiscountValue(
            pos.discountType,
            pos.discountInputRupeesOrPct
          ),
          notes: pos.orderNotes.trim() || null,
          items: pos.items.map((i) => ({
            productId: i.product.id,
            quantity: i.quantity,
            notes: i.notes.trim() || null,
          })),
        },
      });

      setLastCreatedOrder(created);
      setPrintStatusMsg(null);
      pos.clearCart();
      setCustomerLookupMsg(null);
      void autoPrintOrderIfNeeded(token, created, settings).then((res) => {
        if (res.kotPrinted || res.receiptPrinted) {
          setLastCreatedOrder((prev) =>
            prev && prev.id === created.id
              ? {
                  ...prev,
                  kotPrintedCount: prev.kotPrintedCount + (res.kotPrinted ? 1 : 0),
                  receiptPrintedCount:
                    prev.receiptPrintedCount + (res.receiptPrinted ? 1 : 0),
                }
              : prev
          );
        }
      });
      if (created.paymentMethod === 'upi' && created.paymentStatus === 'pending') {
        setShowUpiQr(true);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create order');
    } finally {
      setSubmitting(false);
    }
  };

  const renderProductCard = (
    product: Product,
    showCategoryTag = false
  ) => {
    const qtyInCart = cartQtyMap.get(product.id) ?? 0;
    const catName = categoryMap.get(product.categoryId);

    return (
      <button
        key={product.id}
        type="button"
        onClick={() => pos.addProduct(product)}
        className={`group relative flex flex-col justify-between overflow-hidden rounded-xl border p-3 text-left transition active:scale-[0.98] ${
          qtyInCart > 0
            ? 'border-amber-600 bg-amber-50/70 shadow-sm'
            : 'border-crema-200 bg-white hover:border-amber-500 hover:bg-amber-50/30'
        }`}
      >
        {qtyInCart > 0 && (
          <span className="absolute right-2 top-2 inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-amber-600 px-1.5 text-[11px] font-bold text-white shadow-sm">
            {qtyInCart}
          </span>
        )}

        <div className="flex items-start gap-2.5">
          {product.imagePath && (
            <img
              src={`${apiBaseUrl}${product.imagePath}`}
              alt={product.name}
              className="h-12 w-12 shrink-0 rounded-lg object-cover"
            />
          )}
          <div className="min-w-0 flex-1 pr-4">
            <p className="line-clamp-2 text-[13px] font-semibold leading-snug text-espresso-950">
              <HighlightedText text={product.name} query={trimmedQuery} />
            </p>
            {(showCategoryTag || product.description) && (
              <p className="mt-0.5 truncate text-[11px] text-espresso-700/75">
                {showCategoryTag ? catName : product.description}
              </p>
            )}
          </div>
        </div>

        <div className="mt-2.5 flex items-center justify-between">
          <span className="text-sm font-bold text-amber-800">
            {formatCurrency(product.sellingPricePaise, currency)}
          </span>
          {product.inventoryMode === 'direct' && (
            <span className="rounded bg-crema-100 px-1.5 py-0.5 text-[10px] font-medium text-espresso-700">
              {product.directStockQty} left
            </span>
          )}
        </div>
      </button>
    );
  };

  return (
    <div className="flex h-[calc(100vh-3rem)] gap-4">
      {/* Left: Smart Search & Menu Browser */}
      <div className="flex flex-1 flex-col overflow-hidden rounded-2xl border border-crema-200 bg-white p-4 shadow-sm">
        {/* Top Search & Controls */}
        <div className="mb-3 flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[260px]">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-amber-700" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder='Smart search (e.g. "Peri Peri", "Tandoori Burger", "Cold Coffee", "Maggi")...'
              className="w-full rounded-xl border border-crema-200 bg-crema-50 py-2.5 pl-10 pr-10 text-sm text-espresso-950 outline-none transition focus:border-amber-600 focus:bg-white focus:ring-2 focus:ring-amber-100"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                title="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-1 text-espresso-700 hover:bg-crema-200"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setSortMode((s) => (s === 'menu' ? 'alpha' : 'menu'))}
            title="Toggle sort order"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-crema-200 bg-crema-50 px-3 py-2.5 text-xs font-semibold text-espresso-800 hover:bg-crema-100"
          >
            {sortMode === 'alpha' ? (
              <>
                <ArrowDownAZ className="h-4 w-4 text-amber-700" />
                A–Z
              </>
            ) : (
              <>
                <ListOrdered className="h-4 w-4 text-amber-700" />
                Menu Order
              </>
            )}
          </button>
        </div>

        {/* Category Pills */}
        <div className="mb-3 flex gap-1.5 overflow-x-auto pb-1.5">
          <button
            type="button"
            onClick={() => setSelectedCategoryId('all')}
            className={`shrink-0 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
              selectedCategoryId === 'all'
                ? 'bg-espresso-900 text-white shadow-sm'
                : 'bg-crema-100 text-espresso-800 hover:bg-crema-200'
            }`}
          >
            All Items ({products.length})
          </button>
          {activeCategories.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setSelectedCategoryId(cat.id)}
              className={`shrink-0 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                selectedCategoryId === cat.id
                  ? 'bg-espresso-900 text-white shadow-sm'
                  : 'bg-crema-100 text-espresso-800 hover:bg-crema-200'
              }`}
            >
              {cat.name} ({categoryCounts.get(cat.id) ?? 0})
            </button>
          ))}
        </div>

        {/* Smart Search Status Bar */}
        {trimmedQuery && (
          <div className="mb-2.5 flex items-center justify-between rounded-lg bg-amber-50/80 px-3 py-1.5 text-xs text-amber-900">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <Sparkles className="h-3.5 w-3.5 text-amber-600" />
              Found <strong>{searchResults.length}</strong> smart{' '}
              {searchResults.length === 1 ? 'match' : 'matches'} for &ldquo;
              {trimmedQuery}&rdquo;
            </span>
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="font-semibold underline hover:text-amber-700"
            >
              Reset
            </button>
          </div>
        )}

        {/* Product Grid Area */}
        <div className="flex-1 overflow-y-auto pr-1">
          {loadingMenu ? (
            <div className="flex h-40 items-center justify-center text-sm text-espresso-700">
              Loading menu...
            </div>
          ) : searchResults.length === 0 ? (
            <div className="flex h-52 flex-col items-center justify-center rounded-xl border border-dashed border-crema-200 bg-crema-50/60 p-6 text-center">
              <p className="text-sm font-semibold text-espresso-900">
                No matching items found
              </p>
              <p className="mt-1 text-xs text-espresso-700">
                Try searching by flavour (e.g. &ldquo;Peri Peri&rdquo;,
                &ldquo;Tandoori&rdquo;), category, or fewer words.
              </p>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setSelectedCategoryId('all');
                }}
                className="mt-3 rounded-lg bg-espresso-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-espresso-800"
              >
                Show Full Menu
              </button>
            </div>
          ) : groupedByCategory ? (
            <div className="space-y-5 pb-4">
              {groupedByCategory.map(({ category, items }) => (
                <section key={category.id}>
                  <div className="mb-2 flex items-center justify-between border-b border-crema-100 pb-1">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-espresso-800">
                      {category.name}
                    </h3>
                    <span className="text-[11px] font-medium text-espresso-700/70">
                      {items.length} items
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 md:grid-cols-3 xl:grid-cols-4">
                    {items.map((product) => renderProductCard(product, false))}
                  </div>
                </section>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2.5 pb-4 md:grid-cols-3 xl:grid-cols-4">
              {searchResults.map(({ product }) =>
                renderProductCard(product, Boolean(trimmedQuery))
              )}
            </div>
          )}
        </div>
      </div>

      {/* Right: Current Bill / Cart */}
      <div className="flex w-[380px] shrink-0 flex-col rounded-2xl border border-crema-200 bg-white p-4 shadow-sm">
        {lastCreatedOrder && (
          <div className="mb-3 rounded-xl border border-emerald-200 bg-emerald-50 p-3">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 text-emerald-800">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span className="text-xs font-bold">
                  Order {lastCreatedOrder.orderNumber} Created!
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setLastCreatedOrder(null);
                  setPrintStatusMsg(null);
                }}
                className="text-xs font-semibold text-emerald-700 underline"
              >
                Dismiss
              </button>
            </div>
            <p className="mt-1 text-xs text-emerald-800/90">
              Total: {formatCurrency(lastCreatedOrder.grandTotalPaise, currency)}{' '}
              • Status:{' '}
              <strong className="uppercase">
                {lastCreatedOrder.paymentStatus}
              </strong>{' '}
              • KOT: {lastCreatedOrder.kotPrintedCount} • Bill:{' '}
              {lastCreatedOrder.receiptPrintedCount}
            </p>
            {printStatusMsg && (
              <p className="mt-1.5 rounded bg-white/80 px-2 py-1 text-[11px] font-semibold text-emerald-900">
                {printStatusMsg}
              </p>
            )}
            <div className="mt-2.5 flex flex-wrap gap-2">
              {lastCreatedOrder.paymentMethod === 'upi' &&
                lastCreatedOrder.paymentStatus === 'pending' && (
                  <button
                    type="button"
                    onClick={() => setShowUpiQr(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700"
                  >
                    <QrCode className="h-3.5 w-3.5" />
                    Show UPI QR
                  </button>
                )}
              <button
                type="button"
                disabled={printingKind !== null}
                onClick={() => void handleDirectPrint('kot')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-espresso-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-espresso-800 disabled:opacity-60"
              >
                <Printer className="h-3.5 w-3.5" />
                {printingKind === 'kot' ? 'Printing...' : 'Print KOT'}
              </button>
              <button
                type="button"
                disabled={
                  printingKind !== null ||
                  lastCreatedOrder.paymentStatus !== 'paid'
                }
                onClick={() => void handleDirectPrint('receipt')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Printer className="h-3.5 w-3.5" />
                {printingKind === 'receipt' ? 'Printing...' : 'Print Bill'}
              </button>
              <button
                type="button"
                onClick={() =>
                  void shareOrderOnWhatsApp(lastCreatedOrder, settings, token).then(
                    (updated) => {
                      if (updated) setLastCreatedOrder(updated);
                    }
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-lg bg-green-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-green-700"
              >
                <MessageCircle className="h-3.5 w-3.5" />
                {lastCreatedOrder.whatsappSharedAt
                  ? 'Resend WhatsApp'
                  : 'WhatsApp'}
              </button>
              <button
                type="button"
                onClick={() => setShowPrintPreview(true)}
                className="text-[11px] font-semibold text-emerald-800 underline self-center"
              >
                Preview
              </button>
            </div>
          </div>
        )}

        {/* Order Type Tabs */}
        <div className="mb-3 grid grid-cols-3 gap-1.5 rounded-xl bg-crema-100 p-1">
          {(
            [
              ['dine_in', 'Dine-in'],
              ['takeaway', 'Takeaway'],
              ['delivery', 'Delivery'],
            ] as Array<[OrderType, string]>
          ).map(([type, label]) => (
            <button
              key={type}
              type="button"
              onClick={() => pos.setOrderType(type)}
              className={`rounded-lg py-2 text-xs font-semibold transition ${
                pos.orderType === type
                  ? 'bg-espresso-900 text-white shadow-sm'
                  : 'text-espresso-800 hover:bg-white/60'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Cart Items */}
        <div className="flex-1 space-y-2 overflow-y-auto pr-1">
          {pos.items.length === 0 ? (
            <div className="flex h-full min-h-[140px] items-center justify-center rounded-xl border border-dashed border-crema-200 text-xs text-espresso-700/70">
              Tap products on the left to start billing
            </div>
          ) : (
            pos.items.map((item) => (
              <div
                key={item.product.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-crema-200 bg-crema-50/50 p-2.5"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-espresso-950">
                    {item.product.name}
                  </p>
                  <p className="text-xs text-espresso-700">
                    {formatCurrency(item.product.sellingPricePaise, currency)} each
                  </p>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => pos.decrementQty(item.product.id)}
                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-crema-200 bg-white text-espresso-900 hover:bg-crema-100"
                  >
                    <Minus className="h-3.5 w-3.5" />
                  </button>
                  <span className="w-6 text-center text-sm font-bold">
                    {item.quantity}
                  </span>
                  <button
                    type="button"
                    onClick={() => pos.incrementQty(item.product.id)}
                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-crema-200 bg-white text-espresso-900 hover:bg-crema-100"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => pos.removeItem(item.product.id)}
                    className="ml-1 rounded-lg p-1.5 text-red-600 hover:bg-red-50"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Customer + Discount + Payment Controls */}
        <div className="mt-3 space-y-2.5 border-t border-crema-200 pt-3">
          <div className="grid grid-cols-2 gap-2">
            <input
              type="tel"
              maxLength={10}
              value={pos.customerMobile}
              onChange={(e) => void handleMobileLookup(e.target.value)}
              placeholder="Mobile (optional)"
              className="rounded-lg border border-crema-200 px-2.5 py-1.5 text-xs outline-none focus:border-amber-600"
            />
            <input
              type="text"
              value={pos.customerName}
              onChange={(e) =>
                pos.setCustomer({ customerName: e.target.value })
              }
              placeholder="Customer name"
              className="rounded-lg border border-crema-200 px-2.5 py-1.5 text-xs outline-none focus:border-amber-600"
            />
          </div>

          {customerLookupMsg && (
            <p className="flex items-center gap-1 text-[11px] font-medium text-amber-800">
              <UserCheck className="h-3.5 w-3.5" />
              {customerLookupMsg}
            </p>
          )}

          {pos.customerMobile.trim().length === 10 && (
            <label className="flex items-center gap-2 text-xs text-espresso-800">
              <input
                type="checkbox"
                checked={pos.whatsappConsent}
                onChange={(e) =>
                  pos.setCustomer({ whatsappConsent: e.target.checked })
                }
                className="accent-amber-600"
              />
              Customer consents to WhatsApp receipt sharing
            </label>
          )}

          {/* Discount */}
          <div className="flex items-center gap-2">
            <select
              value={pos.discountType}
              onChange={(e) =>
                pos.setDiscount(
                  e.target.value as 'none' | 'flat' | 'percent',
                  pos.discountInputRupeesOrPct
                )
              }
              className="rounded-lg border border-crema-200 px-2 py-1.5 text-xs"
            >
              <option value="none">No Discount</option>
              <option value="flat">Flat (₹)</option>
              <option value="percent">Percent (%)</option>
            </select>
            {pos.discountType !== 'none' && (
              <input
                type="number"
                min="0"
                step="1"
                value={pos.discountInputRupeesOrPct}
                onChange={(e) =>
                  pos.setDiscount(pos.discountType, e.target.value)
                }
                placeholder={pos.discountType === 'flat' ? 'Amount ₹' : '%'}
                className="w-24 rounded-lg border border-crema-200 px-2.5 py-1.5 text-xs"
              />
            )}
          </div>

          {/* Payment Method */}
          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                ['cash', 'Cash'],
                ['upi', 'UPI QR'],
                ['card', 'Card'],
              ] as Array<[PaymentMethod, string]>
            ).map(([method, label]) => (
              <button
                key={method}
                type="button"
                onClick={() => pos.setPaymentMethod(method)}
                className={`rounded-lg border py-2 text-xs font-semibold transition ${
                  pos.paymentMethod === method
                    ? 'border-amber-600 bg-amber-50 text-amber-900'
                    : 'border-crema-200 bg-white text-espresso-800 hover:bg-crema-50'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Totals Breakdown */}
          <div className="space-y-1 rounded-xl bg-crema-50 p-3 text-xs">
            <div className="flex justify-between text-espresso-700">
              <span>Subtotal</span>
              <span>{formatCurrency(totals.subtotalPaise, currency)}</span>
            </div>
            {totals.discountPaise > 0 && (
              <div className="flex justify-between text-emerald-700">
                <span>Discount</span>
                <span>-{formatCurrency(totals.discountPaise, currency)}</span>
              </div>
            )}
            <div className="flex justify-between border-t border-crema-200 pt-1.5 text-base font-bold text-espresso-950">
              <span>Grand Total</span>
              <span>{formatCurrency(totals.grandTotalPaise, currency)}</span>
            </div>
          </div>

          {error && (
            <p className="rounded-lg bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
              {error}
            </p>
          )}

          <button
            type="button"
            disabled={pos.items.length === 0 || submitting}
            onClick={() => void handlePlaceOrder()}
            className="w-full rounded-xl bg-amber-600 py-3.5 text-sm font-bold text-white shadow-sm transition hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {submitting
              ? 'Processing Order...'
              : pos.paymentMethod === 'upi'
                ? 'Create Pending UPI Order & KOT'
                : `Complete ${pos.paymentMethod.toUpperCase()} Order (${formatCurrency(
                    totals.grandTotalPaise,
                    currency
                  )})`}
          </button>
        </div>
      </div>

      {showPrintPreview && lastCreatedOrder && (
        <PrintPreviewModal
          orderId={lastCreatedOrder.id}
          orderNumber={lastCreatedOrder.orderNumber}
          paymentStatus={lastCreatedOrder.paymentStatus}
          onClose={() => setShowPrintPreview(false)}
        />
      )}

      {showUpiQr && lastCreatedOrder && (
        <UpiQrModal
          order={lastCreatedOrder}
          onClose={() => setShowUpiQr(false)}
          onPaymentVerified={(updated) => {
            setLastCreatedOrder(updated);
            if (token) {
              void autoPrintOrderIfNeeded(token, updated, settings).then((res) => {
                if (res.kotPrinted || res.receiptPrinted) {
                  setLastCreatedOrder((prev) =>
                    prev && prev.id === updated.id
                      ? {
                          ...prev,
                          kotPrintedCount:
                            prev.kotPrintedCount + (res.kotPrinted ? 1 : 0),
                          receiptPrintedCount:
                            prev.receiptPrintedCount +
                            (res.receiptPrinted ? 1 : 0),
                        }
                      : prev
                  );
                }
              });
            }
          }}
        />
      )}
    </div>
  );
}
