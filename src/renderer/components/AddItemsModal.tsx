import { useEffect, useMemo, useState } from 'react';
import { Minus, Plus, Search, Trash2, X } from 'lucide-react';
import type { Category, Order, Product } from '../../shared/types';
import { smartSearchProducts } from '../../shared/smartSearch';
import { apiRequest } from '../lib/api';
import { formatCurrency } from '../lib/format';
import { useAuthStore } from '../store/authStore';

interface AddItemsModalProps {
  order: Order;
  onClose: () => void;
  onAdded: (updatedOrder: Order) => void;
}

export function AddItemsModal({ order, onClose, onAdded }: AddItemsModalProps) {
  const { token, settings } = useAuthStore();
  const currency =
    settings?.currencySymbol === 'Rs.' ? '₹' : (settings?.currencySymbol ?? '₹');

  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selected, setSelected] = useState<
    Array<{ product: Product; quantity: number }>
  >([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    setLoading(true);
    Promise.all([
      apiRequest<Category[]>('/api/categories', { token }),
      apiRequest<Product[]>('/api/products', { token }),
    ])
      .then(([cats, prods]) => {
        setCategories(cats);
        setProducts(prods);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Failed to load menu');
      })
      .finally(() => setLoading(false));
  }, [token]);

  const categoryMap = useMemo(
    () => new Map(categories.map((c) => [c.id, c.name])),
    [categories]
  );

  const visibleProducts = useMemo(() => {
    if (!searchQuery.trim()) return products.slice(0, 48);
    return smartSearchProducts(products, searchQuery, categoryMap).map(
      (r) => r.product
    );
  }, [products, searchQuery, categoryMap]);

  const addProduct = (product: Product) => {
    setSelected((prev) => {
      const existing = prev.find((i) => i.product.id === product.id);
      if (existing) {
        return prev.map((i) =>
          i.product.id === product.id ? { ...i, quantity: i.quantity + 1 } : i
        );
      }
      return [...prev, { product, quantity: 1 }];
    });
  };

  const changeQty = (productId: number, delta: number) => {
    setSelected((prev) =>
      prev
        .map((i) =>
          i.product.id === productId
            ? { ...i, quantity: i.quantity + delta }
            : i
        )
        .filter((i) => i.quantity > 0)
    );
  };

  const addedSubtotalPaise = selected.reduce(
    (sum, i) => sum + i.product.sellingPricePaise * i.quantity,
    0
  );

  const handleSave = async () => {
    if (!token || selected.length === 0) return;
    setSaving(true);
    setError(null);
    try {
      const updated = await apiRequest<Order>(`/api/orders/${order.id}/items`, {
        method: 'POST',
        token,
        body: {
          items: selected.map((i) => ({
            productId: i.product.id,
            quantity: i.quantity,
          })),
        },
      });
      onAdded(updated);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add items');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-crema-200 px-6 py-4">
          <div>
            <h3 className="text-lg font-bold text-espresso-950">
              Add Items to Order — {order.orderNumber}
            </h3>
            <p className="text-xs text-espresso-700">
              Current total:{' '}
              <strong>{formatCurrency(order.grandTotalPaise, currency)}</strong>{' '}
              • Search & tap items to add them to this existing order
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-espresso-700 hover:bg-crema-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="grid flex-1 grid-cols-1 gap-4 overflow-hidden p-5 md:grid-cols-3">
          {/* Left: Search & Product Picker */}
          <div className="flex flex-col overflow-hidden md:col-span-2">
            <div className="relative mb-3">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-amber-700" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                autoFocus
                placeholder='Search items to add (e.g. "Cold Coffee", "Fries", "Maggi")...'
                className="w-full rounded-xl border border-crema-200 bg-crema-50 py-2.5 pl-9 pr-9 text-sm outline-none focus:border-amber-600 focus:bg-white"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-espresso-700 hover:bg-crema-200"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            <div className="flex-1 overflow-y-auto pr-1">
              {loading ? (
                <p className="p-4 text-sm text-espresso-700">Loading menu...</p>
              ) : visibleProducts.length === 0 ? (
                <p className="p-4 text-sm text-espresso-700">
                  No matching items found.
                </p>
              ) : (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {visibleProducts.map((p) => {
                    const chosenQty =
                      selected.find((s) => s.product.id === p.id)?.quantity ?? 0;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => addProduct(p)}
                        className={`relative rounded-xl border p-2.5 text-left transition ${
                          chosenQty > 0
                            ? 'border-amber-600 bg-amber-50'
                            : 'border-crema-200 bg-white hover:border-amber-400 hover:bg-amber-50/40'
                        }`}
                      >
                        {chosenQty > 0 && (
                          <span className="absolute right-2 top-2 rounded-full bg-amber-600 px-1.5 text-[10px] font-bold text-white">
                            +{chosenQty}
                          </span>
                        )}
                        <p className="line-clamp-2 pr-5 text-xs font-semibold text-espresso-950">
                          {p.name}
                        </p>
                        <p className="mt-1 text-xs font-bold text-amber-800">
                          {formatCurrency(p.sellingPricePaise, currency)}
                        </p>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Right: Selected Additions */}
          <div className="flex flex-col rounded-xl border border-crema-200 bg-crema-50/60 p-3.5">
            <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-espresso-800">
              Items to Add ({selected.reduce((s, i) => s + i.quantity, 0)})
            </h4>

            <div className="flex-1 space-y-2 overflow-y-auto pr-1">
              {selected.length === 0 ? (
                <p className="py-8 text-center text-xs text-espresso-700/70">
                  Tap items from the left to add them to this order.
                </p>
              ) : (
                selected.map(({ product, quantity }) => (
                  <div
                    key={product.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-crema-200 bg-white p-2 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold text-espresso-950">
                        {product.name}
                      </p>
                      <p className="text-espresso-700">
                        {formatCurrency(
                          product.sellingPricePaise * quantity,
                          currency
                        )}
                      </p>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => changeQty(product.id, -1)}
                        className="rounded border border-crema-200 p-1 hover:bg-crema-100"
                      >
                        <Minus className="h-3 w-3" />
                      </button>
                      <span className="w-5 text-center font-bold">
                        {quantity}
                      </span>
                      <button
                        type="button"
                        onClick={() => changeQty(product.id, 1)}
                        className="rounded border border-crema-200 p-1 hover:bg-crema-100"
                      >
                        <Plus className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => changeQty(product.id, -quantity)}
                        className="p-1 text-red-600 hover:bg-red-50"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="mt-3 space-y-1.5 border-t border-crema-200 pt-3 text-xs">
              <div className="flex justify-between text-espresso-700">
                <span>Added Subtotal</span>
                <span className="font-semibold">
                  +{formatCurrency(addedSubtotalPaise, currency)}
                </span>
              </div>
              <div className="flex justify-between text-sm font-bold text-espresso-950">
                <span>Est. New Total</span>
                <span>
                  {formatCurrency(
                    order.grandTotalPaise + addedSubtotalPaise,
                    currency
                  )}
                </span>
              </div>
            </div>

            {error && (
              <p className="mt-2 rounded-lg bg-red-50 px-2.5 py-1.5 text-xs text-red-700">
                {error}
              </p>
            )}

            <div className="mt-3 flex gap-2">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 rounded-xl border border-crema-200 bg-white py-2.5 text-xs font-semibold text-espresso-800 hover:bg-crema-100"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={selected.length === 0 || saving}
                onClick={() => void handleSave()}
                className="flex-1 rounded-xl bg-amber-600 py-2.5 text-xs font-bold text-white hover:bg-amber-700 disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Add Items'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
