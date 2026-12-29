import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AlertTriangle, Plus } from 'lucide-react';
import type {
  Ingredient,
  IngredientUnit,
  Product,
} from '../../shared/types';
import { apiRequest } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { useAuthStore } from '../store/authStore';

interface MovementRow {
  id: number;
  itemType: 'product' | 'ingredient';
  itemName: string | null;
  unit: string | null;
  changeQty: number;
  balanceAfter: number;
  reason: string;
  notes: string | null;
  userName: string | null;
  createdAt: string;
}

export function InventoryPage() {
  const { token, user } = useAuthStore();
  const isAdmin = user?.role === 'admin';

  const [tab, setTab] = useState<'ingredients' | 'products' | 'movements'>(
    'ingredients'
  );
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [lowStockIngredients, setLowStockIngredients] = useState<Ingredient[]>(
    []
  );
  const [directProducts, setDirectProducts] = useState<Product[]>([]);
  const [movements, setMovements] = useState<MovementRow[]>([]);
  const [message, setMessage] = useState<string | null>(null);

  // Add ingredient form
  const [ingName, setIngName] = useState('');
  const [ingUnit, setIngUnit] = useState<IngredientUnit>('g');
  const [ingStock, setIngStock] = useState('0');
  const [ingThreshold, setIngThreshold] = useState('100');

  // Stock adjustment form
  const [adjTarget, setAdjTarget] = useState<{
    itemType: 'product' | 'ingredient';
    id: number;
    name: string;
    unit: string;
  } | null>(null);
  const [adjMode, setAdjMode] = useState<'restock' | 'wastage' | 'manual_adjustment'>('restock');
  const [adjQty, setAdjQty] = useState('');
  const [adjNotes, setAdjNotes] = useState('');

  const loadAll = useCallback(async () => {
    if (!token) return;
    const [ingList, lowIng, prods, movs] = await Promise.all([
      apiRequest<Ingredient[]>('/api/ingredients', { token }),
      apiRequest<Ingredient[]>('/api/ingredients/low-stock', { token }),
      apiRequest<Product[]>('/api/products?includeUnavailable=true', { token }),
      apiRequest<MovementRow[]>('/api/inventory/movements', { token }),
    ]);
    setIngredients(ingList);
    setLowStockIngredients(lowIng);
    setDirectProducts(prods.filter((p) => p.inventoryMode === 'direct'));
    setMovements(movs);
  }, [token]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleCreateIngredient = async (e: FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setMessage(null);
    try {
      await apiRequest('/api/ingredients', {
        method: 'POST',
        token,
        body: {
          name: ingName.trim(),
          unit: ingUnit,
          currentStock: Number.parseFloat(ingStock) || 0,
          lowStockThreshold: Number.parseFloat(ingThreshold) || 0,
          costPerUnitPaise: 0,
        },
      });
      setIngName('');
      setIngStock('0');
      setMessage('Ingredient added.');
      await loadAll();
    } catch (err) {
      setMessage(
        err instanceof Error ? err.message : 'Failed to create ingredient'
      );
    }
  };

  const handleAdjustStock = async (e: FormEvent) => {
    e.preventDefault();
    if (!token || !adjTarget) return;
    setMessage(null);

    const qty = Number.parseFloat(adjQty);
    if (Number.isNaN(qty) || qty === 0) return;

    const deltaQty =
      adjMode === 'wastage' ? -Math.abs(qty) : qty;

    try {
      await apiRequest('/api/inventory/adjust', {
        method: 'POST',
        token,
        body: {
          itemType: adjTarget.itemType,
          itemId: adjTarget.id,
          deltaQty,
          reason: adjMode,
          notes: adjNotes.trim() || null,
        },
      });
      setAdjTarget(null);
      setAdjQty('');
      setAdjNotes('');
      setMessage('Stock updated.');
      await loadAll();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Stock adjustment failed');
    }
  };

  const lowDirectProducts = directProducts.filter(
    (p) => p.directStockQty <= p.lowStockThreshold
  );

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold text-espresso-950">
          Ingredient & Product Inventory
        </h2>
        <p className="text-sm text-espresso-700">
          Raw ingredients (recipe deduction) & packaged products (direct stock).{' '}
          {!isAdmin && 'View-only for Staff; Owner/Admin manages stock adjustments.'}
        </p>
      </div>

      {(lowStockIngredients.length > 0 || lowDirectProducts.length > 0) && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4">
          <div className="flex items-center gap-2 text-sm font-bold text-amber-900">
            <AlertTriangle className="h-4 w-4 text-amber-700" />
            Low-Stock Alert ({lowStockIngredients.length + lowDirectProducts.length} items)
          </div>
          <p className="mt-1 text-xs text-amber-800">
            {[
              ...lowStockIngredients.map(
                (i) => `${i.name} (${i.currentStock} ${i.unit})`
              ),
              ...lowDirectProducts.map(
                (p) => `${p.name} (${p.directStockQty} pcs)`
              ),
            ].join(' • ')}
          </p>
        </div>
      )}

      {message && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm font-medium text-amber-900">
          {message}
        </div>
      )}

      {/* Tabs */}
      <div className="flex gap-2">
        {(
          [
            ['ingredients', `Raw Ingredients (${ingredients.length})`],
            ['products', `Packaged Products (${directProducts.length})`],
            ['movements', 'Stock Movement Ledger'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`rounded-xl px-4 py-2 text-xs font-semibold ${
              tab === id
                ? 'bg-espresso-900 text-white'
                : 'bg-white text-espresso-800 border border-crema-200 hover:bg-crema-100'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'ingredients' && (
        <div className="space-y-6">
          {isAdmin && (
            <form
              onSubmit={handleCreateIngredient}
              className="grid grid-cols-1 gap-3 rounded-xl border border-crema-200 bg-white p-5 shadow-sm sm:grid-cols-6"
            >
              <input
                type="text"
                value={ingName}
                onChange={(e) => setIngName(e.target.value)}
                required
                placeholder="Ingredient (e.g. Fresh Milk)"
                className="rounded-lg border border-crema-200 px-3 py-2 text-sm sm:col-span-2"
              />
              <select
                value={ingUnit}
                onChange={(e) => setIngUnit(e.target.value as IngredientUnit)}
                className="rounded-lg border border-crema-200 px-3 py-2 text-sm"
              >
                <option value="ml">ml</option>
                <option value="g">g</option>
                <option value="kg">kg</option>
                <option value="l">l</option>
                <option value="pcs">pcs</option>
              </select>
              <input
                type="number"
                min="0"
                step="0.01"
                value={ingStock}
                onChange={(e) => setIngStock(e.target.value)}
                placeholder="Opening stock"
                className="rounded-lg border border-crema-200 px-3 py-2 text-sm"
              />
              <input
                type="number"
                min="0"
                step="0.01"
                value={ingThreshold}
                onChange={(e) => setIngThreshold(e.target.value)}
                placeholder="Alert threshold"
                className="rounded-lg border border-crema-200 px-3 py-2 text-sm"
              />
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700"
              >
                <Plus className="h-4 w-4" />
                Add
              </button>
            </form>
          )}

          <div className="rounded-xl border border-crema-200 bg-white p-5 shadow-sm overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-crema-200 text-xs uppercase text-espresso-700/70">
                  <th className="py-2">Ingredient</th>
                  <th className="py-2">Current Stock</th>
                  <th className="py-2">Alert At</th>
                  {isAdmin && <th className="py-2 text-right">Adjust</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-crema-100">
                {ingredients.map((ing) => (
                  <tr key={ing.id}>
                    <td className="py-2.5 font-semibold text-espresso-950">
                      {ing.name}
                    </td>
                    <td className="py-2.5">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                          ing.currentStock <= ing.lowStockThreshold
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        {ing.currentStock} {ing.unit}
                      </span>
                    </td>
                    <td className="py-2.5 text-espresso-700">
                      {ing.lowStockThreshold} {ing.unit}
                    </td>
                    {isAdmin && (
                      <td className="py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() =>
                            setAdjTarget({
                              itemType: 'ingredient',
                              id: ing.id,
                              name: ing.name,
                              unit: ing.unit,
                            })
                          }
                          className="rounded-lg border border-crema-200 px-3 py-1 text-xs font-semibold hover:bg-crema-100"
                        >
                          Restock / Adjust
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

      {tab === 'products' && (
        <div className="rounded-xl border border-crema-200 bg-white p-5 shadow-sm overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-crema-200 text-xs uppercase text-espresso-700/70">
                <th className="py-2">Packaged Product</th>
                <th className="py-2">Available Qty</th>
                <th className="py-2">Alert At</th>
                {isAdmin && <th className="py-2 text-right">Adjust</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-crema-100">
              {directProducts.map((p) => (
                <tr key={p.id}>
                  <td className="py-2.5 font-semibold text-espresso-950">
                    {p.name}
                  </td>
                  <td className="py-2.5 font-semibold">
                    {p.directStockQty} pcs
                  </td>
                  <td className="py-2.5 text-espresso-700">
                    {p.lowStockThreshold} pcs
                  </td>
                  {isAdmin && (
                    <td className="py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() =>
                          setAdjTarget({
                            itemType: 'product',
                            id: p.id,
                            name: p.name,
                            unit: 'pcs',
                          })
                        }
                        className="rounded-lg border border-crema-200 px-3 py-1 text-xs font-semibold hover:bg-crema-100"
                      >
                        Restock / Adjust
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'movements' && (
        <div className="rounded-xl border border-crema-200 bg-white p-5 shadow-sm overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-crema-200 text-xs uppercase text-espresso-700/70">
                <th className="py-2">Item</th>
                <th className="py-2">Reason</th>
                <th className="py-2 text-right">Change</th>
                <th className="py-2 text-right">Balance</th>
                <th className="py-2">Notes</th>
                <th className="py-2 text-right">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-crema-100">
              {movements.map((m) => (
                <tr key={m.id}>
                  <td className="py-2 font-medium text-espresso-950">
                    {m.itemName ?? '—'}
                  </td>
                  <td className="py-2 capitalize text-xs text-espresso-700">
                    {m.reason.replace('_', ' ')}
                  </td>
                  <td
                    className={`py-2 text-right font-bold ${
                      m.changeQty >= 0 ? 'text-emerald-700' : 'text-red-700'
                    }`}
                  >
                    {m.changeQty > 0 ? `+${m.changeQty}` : m.changeQty} {m.unit}
                  </td>
                  <td className="py-2 text-right text-espresso-900">
                    {m.balanceAfter} {m.unit}
                  </td>
                  <td className="py-2 text-xs text-espresso-700">
                    {m.notes ?? '—'}
                  </td>
                  <td className="py-2 text-right text-xs text-espresso-700">
                    {formatDateTime(m.createdAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Admin Stock Adjustment Modal */}
      {isAdmin && adjTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={handleAdjustStock}
            className="w-full max-w-md space-y-4 rounded-2xl bg-white p-6 shadow-2xl"
          >
            <h3 className="text-lg font-bold text-espresso-950">
              Adjust Stock — {adjTarget.name}
            </h3>

            <div>
              <label className="mb-1 block text-xs font-semibold text-espresso-800">
                Adjustment Type
              </label>
              <select
                value={adjMode}
                onChange={(e) =>
                  setAdjMode(
                    e.target.value as 'restock' | 'wastage' | 'manual_adjustment'
                  )
                }
                className="w-full rounded-lg border border-crema-200 px-3 py-2 text-sm"
              >
                <option value="restock">Restock (+)</option>
                <option value="wastage">Wastage / Spoilage (-)</option>
                <option value="manual_adjustment">
                  Manual Correction (+/-)
                </option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-espresso-800">
                Quantity ({adjTarget.unit})
              </label>
              <input
                type="number"
                step="0.01"
                value={adjQty}
                onChange={(e) => setAdjQty(e.target.value)}
                required
                className="w-full rounded-lg border border-crema-200 px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-espresso-800">
                Notes
              </label>
              <input
                type="text"
                value={adjNotes}
                onChange={(e) => setAdjNotes(e.target.value)}
                placeholder="Supplier delivery / spill / count correction"
                className="w-full rounded-lg border border-crema-200 px-3 py-2 text-sm"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setAdjTarget(null)}
                className="rounded-xl border border-crema-200 px-4 py-2 text-sm font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-xl bg-amber-600 px-5 py-2 text-sm font-semibold text-white hover:bg-amber-700"
              >
                Apply
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
