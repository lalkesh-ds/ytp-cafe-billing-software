import { useCallback, useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import { Coffee, FlaskConical, ImagePlus, Plus, Search, Trash2, X } from 'lucide-react';
import type { Category, InventoryMode, Product } from '../../shared/types';
import { smartSearchProducts } from '../../shared/smartSearch';
import { RecipeModal } from '../components/RecipeModal';
import { apiRequest, getApiBaseUrl } from '../lib/api';
import { formatCurrency } from '../lib/format';
import { useAuthStore } from '../store/authStore';

export function ProductsPage() {
  const { token, user, settings } = useAuthStore();
  const isAdmin = user?.role === 'admin';
  const currency =
    settings?.currencySymbol === 'Rs.' ? '₹' : (settings?.currencySymbol ?? '₹');

  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [apiBaseUrl, setApiBaseUrl] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [catalogSearch, setCatalogSearch] = useState('');
  const [catalogCategoryFilter, setCatalogCategoryFilter] = useState<number | 'all'>('all');

  // New Category form
  const [newCategoryName, setNewCategoryName] = useState('');

  // Product form
  const [editingId, setEditingId] = useState<number | null>(null);
  const [categoryId, setCategoryId] = useState<number>(1);
  const [name, setName] = useState('');
  const [priceRupees, setPriceRupees] = useState('');
  const [costRupees, setCostRupees] = useState('0');
  const [gstPct, setGstPct] = useState('5');
  const [inventoryMode, setInventoryMode] = useState<InventoryMode>('none');
  const [directStockQty, setDirectStockQty] = useState('0');
  const [lowStockThreshold, setLowStockThreshold] = useState('5');
  const [imagePath, setImagePath] = useState<string | null>(null);
  const [recipeProduct, setRecipeProduct] = useState<Product | null>(null);

  const loadData = useCallback(async () => {
    if (!token) return;
    const [cats, prods, baseUrl] = await Promise.all([
      apiRequest<Category[]>('/api/categories?includeInactive=true', { token }),
      apiRequest<Product[]>('/api/products?includeUnavailable=true', { token }),
      getApiBaseUrl(),
    ]);
    setCategories(cats);
    setProducts(prods);
    setApiBaseUrl(baseUrl);
    if (cats.length > 0) {
      setCategoryId((prev) => prev || cats[0].id);
    }
  }, [token]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setPriceRupees('');
    setCostRupees('0');
    setGstPct('5');
    setInventoryMode('none');
    setDirectStockQty('0');
    setLowStockThreshold('5');
    setImagePath(null);
  };

  const handleImageUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !token) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const res = await apiRequest<{ imagePath: string }>(
          '/api/uploads/product-image',
          {
            method: 'POST',
            token,
            body: { dataUrl: reader.result },
          }
        );
        setImagePath(res.imagePath);
        setMessage('Image uploaded.');
      } catch (err) {
        setMessage(err instanceof Error ? err.message : 'Image upload failed');
      }
    };
    reader.readAsDataURL(file);
  };

  const handleCreateCategory = async (e: FormEvent) => {
    e.preventDefault();
    if (!token || !newCategoryName.trim()) return;
    try {
      await apiRequest('/api/categories', {
        method: 'POST',
        token,
        body: { name: newCategoryName.trim() },
      });
      setNewCategoryName('');
      await loadData();
      setMessage('Category added.');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Failed to add category');
    }
  };

  const handleSaveProduct = async (e: FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setMessage(null);

    const payload = {
      categoryId,
      name: name.trim(),
      imagePath,
      sellingPricePaise: Math.round((Number.parseFloat(priceRupees) || 0) * 100),
      purchaseCostPaise: Math.round((Number.parseFloat(costRupees) || 0) * 100),
      gstRateBps: Math.round((Number.parseFloat(gstPct) || 0) * 100),
      inventoryMode,
      directStockQty: Number.parseFloat(directStockQty) || 0,
      lowStockThreshold: Number.parseFloat(lowStockThreshold) || 0,
      isAvailable: true,
    };

    try {
      if (editingId) {
        await apiRequest(`/api/products/${editingId}`, {
          method: 'PATCH',
          token,
          body: payload,
        });
        setMessage('Product updated.');
      } else {
        await apiRequest('/api/products', {
          method: 'POST',
          token,
          body: payload,
        });
        setMessage('Product created.');
      }
      resetForm();
      await loadData();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Failed to save product');
    }
  };

  const handleEdit = (p: Product) => {
    setEditingId(p.id);
    setCategoryId(p.categoryId);
    setName(p.name);
    setPriceRupees((p.sellingPricePaise / 100).toFixed(2));
    setCostRupees((p.purchaseCostPaise / 100).toFixed(2));
    setGstPct((p.gstRateBps / 100).toString());
    setInventoryMode(p.inventoryMode);
    setDirectStockQty(p.directStockQty.toString());
    setLowStockThreshold(p.lowStockThreshold.toString());
    setImagePath(p.imagePath);
  };

  const handleToggleAvailability = async (p: Product) => {
    if (!token) return;
    await apiRequest(`/api/products/${p.id}`, {
      method: 'PATCH',
      token,
      body: { isAvailable: !p.isAvailable },
    });
    await loadData();
  };

  const handleDelete = async (p: Product) => {
    if (!token) return;
    await apiRequest(`/api/products/${p.id}`, {
      method: 'DELETE',
      token,
    });
    await loadData();
  };

  const handleDeleteCategory = async (cat: Category) => {
    if (!token) return;
    setMessage(null);
    try {
      const res = await apiRequest<{ deleted: boolean; deactivated: boolean }>(
        `/api/categories/${cat.id}`,
        { method: 'DELETE', token }
      );
      setMessage(
        res.deleted
          ? `Category "${cat.name}" deleted.`
          : `Category "${cat.name}" hidden (referenced by previously deleted items).`
      );
      if (catalogCategoryFilter === cat.id) {
        setCatalogCategoryFilter('all');
      }
      await loadData();
    } catch (err) {
      setMessage(
        err instanceof Error ? err.message : 'Failed to delete category'
      );
    }
  };

  const categoryMap = useMemo(
    () => new Map(categories.map((c) => [c.id, c.name])),
    [categories]
  );

  const categoryProductCounts = useMemo(() => {
    const counts = new Map<number, number>();
    for (const p of products) {
      counts.set(p.categoryId, (counts.get(p.categoryId) ?? 0) + 1);
    }
    return counts;
  }, [products]);

  const visibleProducts = useMemo(() => {
    const pool =
      catalogCategoryFilter === 'all'
        ? products
        : products.filter((p) => p.categoryId === catalogCategoryFilter);
    if (!catalogSearch.trim()) return pool;
    return smartSearchProducts(pool, catalogSearch, categoryMap).map(
      (r) => r.product
    );
  }, [products, catalogCategoryFilter, catalogSearch, categoryMap]);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold text-espresso-950">
          Menu Products & Categories
        </h2>
        <p className="text-sm text-espresso-700">
          Manage food, beverages, prices, images, and stock tracking modes
        </p>
      </div>

      {message && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm font-medium text-amber-900">
          {message}
        </div>
      )}

      {isAdmin && (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
          {/* Product Form */}
          <form
            onSubmit={handleSaveProduct}
            className="space-y-3 rounded-xl border border-crema-200 bg-white p-5 shadow-sm xl:col-span-2"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-espresso-900">
                {editingId ? 'Edit Product' : 'Add New Product'}
              </h3>
              {editingId && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="text-xs font-semibold text-amber-700 underline"
                >
                  Cancel Edit
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-espresso-800">
                  Product Name
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  placeholder="e.g. Cappuccino"
                  className="w-full rounded-lg border border-crema-200 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-espresso-800">
                  Category
                </label>
                <select
                  value={categoryId}
                  onChange={(e) => setCategoryId(Number(e.target.value))}
                  className="w-full rounded-lg border border-crema-200 px-3 py-2 text-sm"
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-espresso-800">
                  Selling Price (₹)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={priceRupees}
                  onChange={(e) => setPriceRupees(e.target.value)}
                  required
                  placeholder="140.00"
                  className="w-full rounded-lg border border-crema-200 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-espresso-800">
                  Purchase Cost (₹)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={costRupees}
                  onChange={(e) => setCostRupees(e.target.value)}
                  className="w-full rounded-lg border border-crema-200 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-espresso-800">
                  Inventory Mode
                </label>
                <select
                  value={inventoryMode}
                  onChange={(e) =>
                    setInventoryMode(e.target.value as InventoryMode)
                  }
                  className="w-full rounded-lg border border-crema-200 px-3 py-2 text-sm"
                >
                  <option value="none">Made-to-order (No deduction)</option>
                  <option value="direct">Packaged / Direct Stock</option>
                  <option value="recipe">Cafe Recipe (Ingredients)</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-espresso-800">
                  Future GST Rate (%)
                </label>
                <input
                  type="number"
                  min="0"
                  max="28"
                  step="0.5"
                  value={gstPct}
                  onChange={(e) => setGstPct(e.target.value)}
                  className="w-full rounded-lg border border-crema-200 px-3 py-2 text-sm"
                />
              </div>

              {inventoryMode === 'direct' && (
                <>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-espresso-800">
                      Opening Stock Qty
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={directStockQty}
                      onChange={(e) => setDirectStockQty(e.target.value)}
                      className="w-full rounded-lg border border-crema-200 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-espresso-800">
                      Low Stock Alert At
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={lowStockThreshold}
                      onChange={(e) => setLowStockThreshold(e.target.value)}
                      className="w-full rounded-lg border border-crema-200 px-3 py-2 text-sm"
                    />
                  </div>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-crema-200 bg-crema-50 px-3 py-2 text-xs font-semibold text-espresso-800 hover:bg-crema-100">
                <ImagePlus className="h-4 w-4" />
                <span>{imagePath ? 'Change Image' : 'Upload Product Image'}</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => void handleImageUpload(e)}
                  className="hidden"
                />
              </label>

              <button
                type="submit"
                className="inline-flex items-center gap-2 rounded-xl bg-amber-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-amber-700"
              >
                <Plus className="h-4 w-4" />
                {editingId ? 'Update Product' : 'Add Product'}
              </button>
            </div>
          </form>

          {/* Quick Category Add */}
          <form
            onSubmit={handleCreateCategory}
            className="space-y-3 rounded-xl border border-crema-200 bg-white p-5 shadow-sm"
          >
            <h3 className="text-base font-semibold text-espresso-900">
              Categories
            </h3>
            <div className="flex gap-2">
              <input
                type="text"
                value={newCategoryName}
                onChange={(e) => setNewCategoryName(e.target.value)}
                placeholder="New category..."
                className="flex-1 rounded-lg border border-crema-200 px-3 py-2 text-sm"
              />
              <button
                type="submit"
                className="rounded-lg bg-espresso-900 px-3 py-2 text-xs font-semibold text-white hover:bg-espresso-800"
              >
                Add
              </button>
            </div>
            <p className="text-[11px] text-espresso-700/75">
              Empty categories (0 items) can be removed using the × button.
            </p>
            <div className="flex flex-wrap gap-1.5 pt-1">
              {categories.map((c) => {
                const count = categoryProductCounts.get(c.id) ?? 0;
                return (
                  <span
                    key={c.id}
                    className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ${
                      count === 0
                        ? 'border border-amber-200 bg-amber-50 text-amber-900'
                        : 'bg-crema-100 text-espresso-800'
                    }`}
                  >
                    <span>
                      {c.name} <span className="opacity-65">({count})</span>
                    </span>
                    {count === 0 && (
                      <button
                        type="button"
                        onClick={() => void handleDeleteCategory(c)}
                        title={`Delete empty category "${c.name}"`}
                        className="rounded-full p-0.5 text-red-600 hover:bg-red-100"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </span>
                );
              })}
            </div>
          </form>
        </div>
      )}

      {/* Product List */}
      <div className="rounded-xl border border-crema-200 bg-white p-5 shadow-sm">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-base font-semibold text-espresso-900">
            Catalog ({visibleProducts.length}
            {visibleProducts.length !== products.length
              ? ` of ${products.length}`
              : ''}{' '}
            items)
          </h3>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[230px]">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-espresso-700/60" />
              <input
                type="text"
                value={catalogSearch}
                onChange={(e) => setCatalogSearch(e.target.value)}
                placeholder="Search catalog items..."
                className="w-full rounded-lg border border-crema-200 bg-crema-50 py-1.5 pl-9 pr-8 text-sm outline-none focus:border-amber-600 focus:bg-white"
              />
              {catalogSearch && (
                <button
                  type="button"
                  onClick={() => setCatalogSearch('')}
                  title="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-espresso-700 hover:bg-crema-200"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <select
              value={catalogCategoryFilter}
              onChange={(e) =>
                setCatalogCategoryFilter(
                  e.target.value === 'all' ? 'all' : Number(e.target.value)
                )
              }
              className="rounded-lg border border-crema-200 bg-white px-3 py-1.5 text-sm"
            >
              <option value="all">All Categories</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({categoryProductCounts.get(c.id) ?? 0})
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-crema-200 text-xs uppercase text-espresso-700/70">
                <th className="py-2">Product</th>
                <th className="py-2">Category</th>
                <th className="py-2">Price</th>
                <th className="py-2">Stock Mode</th>
                <th className="py-2">Status</th>
                {isAdmin && <th className="py-2 text-right">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-crema-100">
              {visibleProducts.length === 0 ? (
                <tr>
                  <td
                    colSpan={isAdmin ? 6 : 5}
                    className="py-6 text-center text-sm text-espresso-700"
                  >
                    No matching products found in catalog.
                  </td>
                </tr>
              ) : (
                visibleProducts.map((p) => (
                <tr key={p.id}>
                  <td className="py-2.5">
                    <div className="flex items-center gap-3">
                      <div className="flex h-10 w-10 items-center justify-center overflow-hidden rounded-lg bg-crema-100">
                        {p.imagePath ? (
                          <img
                            src={`${apiBaseUrl}${p.imagePath}`}
                            alt={p.name}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <Coffee className="h-4 w-4 text-amber-700/60" />
                        )}
                      </div>
                      <span className="font-semibold text-espresso-950">
                        {p.name}
                      </span>
                    </div>
                  </td>
                  <td className="py-2.5 text-espresso-800">
                    {categoryMap.get(p.categoryId) ?? '—'}
                  </td>
                  <td className="py-2.5 font-semibold text-espresso-950">
                    {formatCurrency(p.sellingPricePaise, currency)}
                  </td>
                  <td className="py-2.5 capitalize text-espresso-700">
                    {p.inventoryMode === 'direct'
                      ? `Direct (${p.directStockQty})`
                      : p.inventoryMode}
                  </td>
                  <td className="py-2.5">
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                        p.isAvailable
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-gray-100 text-gray-600'
                      }`}
                    >
                      {p.isAvailable ? 'Available' : 'Hidden'}
                    </span>
                  </td>
                  {isAdmin && (
                    <td className="py-2.5 text-right space-x-2">
                      <button
                        type="button"
                        onClick={() => setRecipeProduct(p)}
                        className="inline-flex items-center gap-1 rounded-lg border border-crema-200 px-2.5 py-1 text-xs font-semibold hover:bg-crema-100"
                      >
                        <FlaskConical className="h-3.5 w-3.5" />
                        Recipe
                      </button>
                      <button
                        type="button"
                        onClick={() => handleEdit(p)}
                        className="rounded-lg border border-crema-200 px-2.5 py-1 text-xs font-semibold hover:bg-crema-100"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleToggleAvailability(p)}
                        className="rounded-lg border border-crema-200 px-2.5 py-1 text-xs font-semibold hover:bg-crema-100"
                      >
                        {p.isAvailable ? 'Hide' : 'Show'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(p)}
                        className="rounded-lg p-1.5 text-red-600 hover:bg-red-50"
                        title="Delete product"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </td>
                  )}
                </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {recipeProduct && (
        <RecipeModal
          product={recipeProduct}
          onClose={() => setRecipeProduct(null)}
          onSaved={() => void loadData()}
        />
      )}
    </div>
  );
}
