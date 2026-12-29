import { useEffect, useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import type { Ingredient, Product, ProductRecipeItem } from '../../shared/types';
import { apiRequest } from '../lib/api';
import { useAuthStore } from '../store/authStore';

interface RecipeModalProps {
  product: Product;
  onClose: () => void;
  onSaved: () => void;
}

export function RecipeModal({ product, onClose, onSaved }: RecipeModalProps) {
  const token = useAuthStore((s) => s.token);
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [rows, setRows] = useState<
    Array<{ ingredientId: number; quantityRequired: string }>
  >([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    Promise.all([
      apiRequest<Ingredient[]>('/api/ingredients', { token }),
      apiRequest<ProductRecipeItem[]>(`/api/products/${product.id}/recipe`, {
        token,
      }),
    ])
      .then(([ingList, recipe]) => {
        setIngredients(ingList);
        setRows(
          recipe.map((r) => ({
            ingredientId: r.ingredientId,
            quantityRequired: String(r.quantityRequired),
          }))
        );
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Failed to load recipe');
      });
  }, [product.id, token]);

  const handleAddRow = () => {
    if (ingredients.length === 0) return;
    const usedIds = new Set(rows.map((r) => r.ingredientId));
    const nextIng =
      ingredients.find((i) => !usedIds.has(i.id)) ?? ingredients[0];
    setRows([...rows, { ingredientId: nextIng.id, quantityRequired: '1' }]);
  };

  const handleSave = async () => {
    if (!token) return;
    setError(null);
    setSaving(true);
    try {
      const items = rows.map((r) => ({
        ingredientId: r.ingredientId,
        quantityRequired: Number.parseFloat(r.quantityRequired) || 0,
      }));
      await apiRequest(`/api/products/${product.id}/recipe`, {
        method: 'PUT',
        token,
        body: { items },
      });
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save recipe');
    } finally {
      setSaving(false);
    }
  };

  const ingMap = new Map(ingredients.map((i) => [i.id, i]));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-xl rounded-2xl bg-white p-6 shadow-2xl">
        <div className="mb-4 flex items-center justify-between border-b border-crema-200 pb-3">
          <div>
            <h3 className="text-lg font-bold text-espresso-950">
              Recipe — {product.name}
            </h3>
            <p className="text-xs text-espresso-700">
              Ingredients deducted automatically per 1 unit sold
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

        {ingredients.length === 0 ? (
          <p className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">
            No raw ingredients created yet. Add ingredients first in the{' '}
            <strong>Inventory</strong> tab.
          </p>
        ) : (
          <div className="space-y-3">
            {rows.map((row, idx) => {
              const ing = ingMap.get(row.ingredientId);
              return (
                <div key={idx} className="flex items-center gap-2">
                  <select
                    value={row.ingredientId}
                    onChange={(e) => {
                      const next = [...rows];
                      next[idx] = {
                        ...row,
                        ingredientId: Number(e.target.value),
                      };
                      setRows(next);
                    }}
                    className="flex-1 rounded-lg border border-crema-200 px-3 py-2 text-sm"
                  >
                    {ingredients.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.name} ({i.unit})
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={row.quantityRequired}
                    onChange={(e) => {
                      const next = [...rows];
                      next[idx] = { ...row, quantityRequired: e.target.value };
                      setRows(next);
                    }}
                    className="w-28 rounded-lg border border-crema-200 px-3 py-2 text-sm"
                  />
                  <span className="w-10 text-xs font-semibold text-espresso-700">
                    {ing?.unit ?? ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => setRows(rows.filter((_, i) => i !== idx))}
                    className="rounded-lg p-2 text-red-600 hover:bg-red-50"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              );
            })}

            <button
              type="button"
              onClick={handleAddRow}
              className="inline-flex items-center gap-1.5 rounded-lg border border-crema-200 px-3 py-2 text-xs font-semibold text-espresso-900 hover:bg-crema-100"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Ingredient
            </button>
          </div>
        )}

        {error && (
          <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">
            {error}
          </p>
        )}

        <div className="mt-6 flex justify-end gap-2 border-t border-crema-200 pt-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-crema-200 px-4 py-2 text-sm font-semibold text-espresso-800 hover:bg-crema-100"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving || ingredients.length === 0}
            onClick={() => void handleSave()}
            className="rounded-xl bg-amber-600 px-5 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
          >
            {saving ? 'Saving...' : 'Save Recipe'}
          </button>
        </div>
      </div>
    </div>
  );
}
