import { useMemo, useState, type FormEvent } from 'react';
import { Minus, Package, Plus, X } from 'lucide-react';
import type { InventoryItem } from '../types';
import { SKU_IMAGES } from '../data/seedData';
import { formatCurrency, getLowStockItems } from '../utils/businessMetrics';

interface InventoryViewProps {
  inventory: InventoryItem[];
  onAddItem: (item: Omit<InventoryItem, 'id'>) => Promise<InventoryItem>;
  onAdjustStock: (id: string, delta: number) => Promise<void>;
  createOpen: boolean;
  onSetCreateOpen: (open: boolean) => void;
}

export function InventoryView({
  inventory,
  onAddItem,
  onAdjustStock,
  createOpen,
  onSetCreateOpen,
}: InventoryViewProps) {
  const [filterMode, setFilterMode] = useState<'all' | 'low'>('all');
  const [formError, setFormError] = useState('');
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});

  const [sku, setSku] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState('Tableware');
  const [supplier, setSupplier] = useState('');
  const [stock, setStock] = useState('10');
  const [reorderPoint, setReorderPoint] = useState('5');
  const [unitCost, setUnitCost] = useState('');
  const [unitPrice, setUnitPrice] = useState('');

  const lowStockCount = getLowStockItems(inventory).length;
  const visible = useMemo(() => {
    return filterMode === 'low' ? getLowStockItems(inventory) : inventory;
  }, [inventory, filterMode]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError('');
    const s = Number(stock);
    const rp = Number(reorderPoint);
    const cost = Number(unitCost);
    const price = Number(unitPrice);

    if (!sku.trim() || !name.trim()) {
      setFormError('SKU code and product name are required.');
      return;
    }
    if (!Number.isFinite(cost) || cost < 0 || !Number.isFinite(price) || price <= 0) {
      setFormError('Enter valid cost and selling price values.');
      return;
    }

    await onAddItem({
      sku: sku.trim().toUpperCase(),
      name: name.trim(),
      category: category.trim() || 'General',
      supplier: supplier.trim() || undefined,
      stock: Math.max(0, Math.round(s || 0)),
      reorderPoint: Math.max(0, Math.round(rp || 0)),
      unitCost: cost,
      unitPrice: price,
    });

    setSku('');
    setName('');
    setSupplier('');
    setStock('10');
    setReorderPoint('5');
    setUnitCost('');
    setUnitPrice('');
    onSetCreateOpen(false);
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-[#172033] border border-[#222E42] rounded-md">
          <button
            type="button"
            onClick={() => setFilterMode('all')}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
              filterMode === 'all'
                ? 'bg-[#111827] text-[#F1F5F9] border border-[#334155]'
                : 'text-[#94A3B8] hover:text-[#F1F5F9] border border-transparent'
            }`}
          >
            All SKUs ({inventory.length})
          </button>
          <button
            type="button"
            onClick={() => setFilterMode('low')}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
              filterMode === 'low'
                ? 'bg-[#111827] text-[#F1F5F9] border border-[#334155]'
                : 'text-[#94A3B8] hover:text-[#F1F5F9] border border-transparent'
            }`}
          >
            Low stock ({lowStockCount})
          </button>
        </div>
      </div>

      <div className="bg-[#111827] border border-[#222E42] rounded-lg overflow-hidden">
        {visible.length === 0 ? (
          <div className="p-10 text-center text-sm text-[#8193AC]">
            {filterMode === 'low'
              ? 'All tracked items are safely above their reorder points.'
              : 'No SKUs added yet. Add your first product to track stock levels.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-[#172033] text-xs font-medium text-[#8193AC] border-b border-[#222E42]">
                <tr>
                  <th className="py-3 px-4">Product</th>
                  <th className="py-3 px-4">SKU</th>
                  <th className="py-3 px-4">Supplier</th>
                  <th className="py-3 px-4 text-right">Unit cost</th>
                  <th className="py-3 px-4 text-right">Unit price</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">On hand</th>
                  <th className="py-3 px-4 text-right">Adjust</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#222E42]">
                {visible.map((item) => {
                  const isOut = item.stock === 0;
                  const isLow = item.stock <= item.reorderPoint;
                  const imgUrl = SKU_IMAGES[item.sku];
                  const showImg = imgUrl && !failedImages[item.id];
                  const targetStock = Math.max(1, item.reorderPoint * 3);
                  const fillPct = Math.min(100, Math.round((item.stock / targetStock) * 100));

                  return (
                    <tr key={item.id} className="hover:bg-[#172033]/70 transition-colors">
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="flex items-center gap-3">
                          {showImg ? (
                            <img
                              src={imgUrl}
                              alt={item.name}
                              referrerPolicy="no-referrer"
                              onError={() =>
                                setFailedImages((prev) => ({ ...prev, [item.id]: true }))
                              }
                              className="w-10 h-10 rounded-md object-cover border border-[#334155] shrink-0 bg-[#172033]"
                            />
                          ) : (
                            <div className="w-10 h-10 rounded-md bg-[#172033] border border-[#222E42] flex items-center justify-center shrink-0 text-[#8193AC]">
                              <Package className="w-4 h-4" aria-hidden="true" />
                            </div>
                          )}
                          <div>
                            <span className="font-medium text-[#F1F5F9] block">{item.name}</span>
                            <span className="block text-xs text-[#8193AC]">{item.category}</span>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-[#94A3B8] whitespace-nowrap">
                        {item.sku}
                      </td>
                      <td className="py-3 px-4 text-[#94A3B8] whitespace-nowrap">
                        {item.supplier || '—'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-[#94A3B8] tabular-nums whitespace-nowrap">
                        {formatCurrency(item.unitCost)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-[#F1F5F9] tabular-nums whitespace-nowrap">
                        {formatCurrency(item.unitPrice)}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className={`text-xs font-medium ${
                            isOut
                              ? 'text-[#F87171]'
                              : isLow
                                ? 'text-[#FBBF24]'
                                : 'text-[#34D399]'
                          }`}
                        >
                          {isOut ? 'Out of stock' : isLow ? 'Reorder soon' : 'In stock'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex flex-col items-end gap-1">
                          <span className="font-mono font-semibold text-[#F1F5F9] tabular-nums">
                            {item.stock}
                            <span className="text-xs font-normal text-[#8193AC]">
                              {' '}
                              / {item.reorderPoint} min
                            </span>
                          </span>
                          <div
                            aria-hidden="true"
                            className="w-20 h-1.5 rounded-full bg-[#1E293B] overflow-hidden"
                          >
                            <div
                              className={`h-full rounded-full transition-all ${
                                isOut
                                  ? 'bg-[#F87171]'
                                  : isLow
                                    ? 'bg-[#FBBF24]'
                                    : 'bg-[#34D399]'
                              }`}
                              style={{ width: `${isOut ? 0 : Math.max(10, fillPct)}%` }}
                            />
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void onAdjustStock(item.id, -1)}
                            disabled={item.stock === 0}
                            aria-label={`Decrease stock for ${item.name}`}
                            className="p-1.5 border border-[#334155] bg-[#172033] rounded hover:bg-[#1E293B] disabled:opacity-40 text-[#F1F5F9]"
                          >
                            <Minus className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void onAdjustStock(item.id, 5)}
                            aria-label={`Add 5 units to ${item.name}`}
                            className="px-2 py-1 text-xs font-mono border border-[#334155] bg-[#172033] rounded hover:bg-[#1E293B] text-[#F1F5F9] inline-flex items-center gap-0.5"
                          >
                            <Plus className="w-3 h-3" aria-hidden="true" />5
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {createOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-sku-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#020617]/75 backdrop-blur-[1px]"
        >
          <div className="w-full max-w-md bg-[#111827] border border-[#222E42] rounded-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-[#222E42] flex items-center justify-between">
              <h2 id="add-sku-title" className="text-base font-semibold text-[#F1F5F9]">
                Add inventory SKU
              </h2>
              <button
                type="button"
                onClick={() => onSetCreateOpen(false)}
                aria-label="Close modal"
                className="p-1 text-[#8193AC] hover:text-[#F1F5F9] rounded"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={(e) => void handleSubmit(e)} className="p-5 space-y-4">
              {formError && (
                <p role="alert" className="text-xs font-medium text-[#FCA5A5] bg-[#450A0A]/50 border border-[#7F1D1D] rounded-md px-3 py-2">
                  {formError}
                </p>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="inv-sku" className="block text-xs font-medium text-[#94A3B8] mb-1">
                    SKU code
                  </label>
                  <input
                    id="inv-sku"
                    type="text"
                    required
                    value={sku}
                    onChange={(e) => setSku(e.target.value)}
                    placeholder="AN-MG-12"
                    className="w-full px-3 py-2 text-sm font-mono text-[#F1F5F9] placeholder-[#64748B] bg-[#0B0F17] border border-[#334155] rounded-md focus:outline-none focus:ring-2 focus:ring-[#3B82F6]"
                  />
                </div>
                <div>
                  <label htmlFor="inv-cat" className="block text-xs font-medium text-[#94A3B8] mb-1">
                    Category
                  </label>
                  <input
                    id="inv-cat"
                    type="text"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full px-3 py-2 text-sm text-[#F1F5F9] bg-[#0B0F17] border border-[#334155] rounded-md focus:outline-none focus:ring-2 focus:ring-[#3B82F6]"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="inv-name" className="block text-xs font-medium text-[#94A3B8] mb-1">
                  Product name
                </label>
                <input
                  id="inv-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Glazed Morning Mug"
                  className="w-full px-3 py-2 text-sm text-[#F1F5F9] placeholder-[#64748B] bg-[#0B0F17] border border-[#334155] rounded-md focus:outline-none focus:ring-2 focus:ring-[#3B82F6]"
                />
              </div>

              <div>
                <label htmlFor="inv-supplier" className="block text-xs font-medium text-[#94A3B8] mb-1">
                  Supplier (optional)
                </label>
                <input
                  id="inv-supplier"
                  type="text"
                  value={supplier}
                  onChange={(e) => setSupplier(e.target.value)}
                  placeholder="Deccan Clay Studio"
                  className="w-full px-3 py-2 text-sm text-[#F1F5F9] placeholder-[#64748B] bg-[#0B0F17] border border-[#334155] rounded-md focus:outline-none focus:ring-2 focus:ring-[#3B82F6]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="inv-stock" className="block text-xs font-medium text-[#94A3B8] mb-1">
                    Opening stock
                  </label>
                  <input
                    id="inv-stock"
                    type="number"
                    min={0}
                    required
                    value={stock}
                    onChange={(e) => setStock(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono text-[#F1F5F9] bg-[#0B0F17] border border-[#334155] rounded-md focus:outline-none focus:ring-2 focus:ring-[#3B82F6]"
                  />
                </div>
                <div>
                  <label htmlFor="inv-rp" className="block text-xs font-medium text-[#94A3B8] mb-1">
                    Reorder point
                  </label>
                  <input
                    id="inv-rp"
                    type="number"
                    min={0}
                    required
                    value={reorderPoint}
                    onChange={(e) => setReorderPoint(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono text-[#F1F5F9] bg-[#0B0F17] border border-[#334155] rounded-md focus:outline-none focus:ring-2 focus:ring-[#3B82F6]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="inv-cost" className="block text-xs font-medium text-[#94A3B8] mb-1">
                    Unit cost (INR)
                  </label>
                  <input
                    id="inv-cost"
                    type="number"
                    min={0}
                    step="0.01"
                    required
                    value={unitCost}
                    onChange={(e) => setUnitCost(e.target.value)}
                    placeholder="180"
                    className="w-full px-3 py-2 text-sm font-mono text-[#F1F5F9] placeholder-[#64748B] bg-[#0B0F17] border border-[#334155] rounded-md focus:outline-none focus:ring-2 focus:ring-[#3B82F6]"
                  />
                </div>
                <div>
                  <label htmlFor="inv-price" className="block text-xs font-medium text-[#94A3B8] mb-1">
                    Unit price (INR)
                  </label>
                  <input
                    id="inv-price"
                    type="number"
                    min={1}
                    step="0.01"
                    required
                    value={unitPrice}
                    onChange={(e) => setUnitPrice(e.target.value)}
                    placeholder="449"
                    className="w-full px-3 py-2 text-sm font-mono text-[#F1F5F9] placeholder-[#64748B] bg-[#0B0F17] border border-[#334155] rounded-md focus:outline-none focus:ring-2 focus:ring-[#3B82F6]"
                  />
                </div>
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => onSetCreateOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-[#CBD5E1] bg-[#172033] hover:bg-[#1E293B] border border-[#334155] rounded-md"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-medium text-white bg-[#3B82F6] hover:bg-[#2563EB] rounded-md"
                >
                  Add SKU
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
