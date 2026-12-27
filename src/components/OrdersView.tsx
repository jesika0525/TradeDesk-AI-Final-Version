import { useMemo, useState, type FormEvent } from 'react';
import { Download, Plus, Search, Trash2, X } from 'lucide-react';
import type {
  InventoryItem,
  Order,
  OrderChannel,
  OrderStatus,
  PaymentStatus,
} from '../types';
import {
  formatCurrency,
  getNextOrderStatus,
  ordersToCsv,
} from '../utils/businessMetrics';

interface OrdersViewProps {
  orders: Order[];
  inventory: InventoryItem[];
  onAddOrder: (order: Omit<Order, 'id' | 'orderNumber'>) => Promise<Order>;
  onUpdateStatus: (id: string, status: OrderStatus, paymentStatus?: PaymentStatus) => Promise<void>;
  onDeleteOrder: (id: string) => Promise<void>;
  createOpen: boolean;
  onSetCreateOpen: (open: boolean) => void;
}

const STATUS_FILTERS: Array<'All' | OrderStatus> = [
  'All',
  'Pending',
  'Processing',
  'Shipped',
  'Delivered',
  'Cancelled',
];

export function OrdersView({
  orders,
  inventory,
  onAddOrder,
  onUpdateStatus,
  onDeleteOrder,
  createOpen,
  onSetCreateOpen,
}: OrdersViewProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'All' | OrderStatus>('All');
  const [formError, setFormError] = useState('');

  // New Order form state
  const [customerName, setCustomerName] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [channel, setChannel] = useState<OrderChannel>('Online Store');
  const [selectedSkuId, setSelectedSkuId] = useState('');
  const [itemsSummary, setItemsSummary] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [totalAmount, setTotalAmount] = useState('');
  const [paymentStatus, setPaymentStatus] = useState<PaymentStatus>('Unpaid');
  const [notes, setNotes] = useState('');

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders
      .filter((o) => (statusFilter === 'All' ? true : o.status === statusFilter))
      .filter((o) =>
        q
          ? o.orderNumber.toLowerCase().includes(q) ||
            o.customerName.toLowerCase().includes(q) ||
            o.itemsSummary.toLowerCase().includes(q)
          : true
      )
      .sort((a, b) => b.orderDate.localeCompare(a.orderDate));
  }, [orders, search, statusFilter]);

  function handleSelectSku(skuId: string) {
    setSelectedSkuId(skuId);
    const sku = inventory.find((i) => i.id === skuId);
    if (sku) {
      const qty = Math.max(1, Number(quantity) || 1);
      setItemsSummary(`${sku.name} × ${qty}`);
      setTotalAmount((sku.unitPrice * qty).toFixed(2));
    }
  }

  function handleQuantityChange(val: string) {
    setQuantity(val);
    const qty = Math.max(1, Number(val) || 1);
    const sku = inventory.find((i) => i.id === selectedSkuId);
    if (sku) {
      setItemsSummary(`${sku.name} × ${qty}`);
      setTotalAmount((sku.unitPrice * qty).toFixed(2));
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError('');
    const qty = Number(quantity);
    const total = Number(totalAmount);

    if (!customerName.trim()) {
      setFormError('Customer name is required.');
      return;
    }
    if (!itemsSummary.trim()) {
      setFormError('Please enter item details or select a SKU.');
      return;
    }
    if (!Number.isFinite(qty) || qty < 1) {
      setFormError('Quantity must be at least 1.');
      return;
    }
    if (!Number.isFinite(total) || total <= 0) {
      setFormError('Order total must be greater than ₹0.');
      return;
    }

    await onAddOrder({
      customerName: customerName.trim(),
      customerEmail: customerEmail.trim() || undefined,
      channel,
      status: 'Pending',
      paymentStatus,
      itemsSummary: itemsSummary.trim(),
      skuId: selectedSkuId || undefined,
      quantity: qty,
      totalAmount: total,
      orderDate: new Date().toISOString().slice(0, 10),
      notes: notes.trim() || undefined,
    });

    setCustomerName('');
    setCustomerEmail('');
    setSelectedSkuId('');
    setItemsSummary('');
    setQuantity('1');
    setTotalAmount('');
    setPaymentStatus('Unpaid');
    setNotes('');
    onSetCreateOpen(false);
  }

  function handleExportCsv() {
    const csv = ordersToCsv(filteredOrders);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tradedesk-orders-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-[#172033] border border-[#222E42] rounded-md overflow-x-auto">
          {STATUS_FILTERS.map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                statusFilter === st
                  ? 'bg-[#111827] text-[#F1F5F9] border border-[#334155]'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9] border border-transparent'
              }`}
            >
              {st}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="relative flex-1 sm:w-64">
            <Search className="w-4 h-4 text-[#8193AC] absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search orders or customers"
              aria-label="Search orders"
              className="w-full pl-9 pr-3 py-2 text-sm text-[#F1F5F9] placeholder-[#64748B] bg-[#111827] border border-[#222E42] rounded-md focus:outline-none focus:ring-2 focus:ring-[#3B82F6]"
            />
          </div>
          <button
            type="button"
            onClick={handleExportCsv}
            className="px-3 py-2 text-xs font-medium text-[#F1F5F9] bg-[#111827] hover:bg-[#172033] border border-[#222E42] rounded-md flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5 text-[#94A3B8]" aria-hidden="true" />
            Export CSV
          </button>
        </div>
      </div>

      {/* Orders table */}
      <div className="bg-[#111827] border border-[#222E42] rounded-lg overflow-hidden">
        {filteredOrders.length === 0 ? (
          <div className="p-10 text-center">
            <p className="text-sm font-medium text-[#F1F5F9]">No matching orders found</p>
            <p className="mt-1 text-xs text-[#8193AC]">
              Try changing your status filter or create a new customer order.
            </p>
            <button
              type="button"
              onClick={() => onSetCreateOpen(true)}
              className="mt-4 px-4 py-2 text-xs font-medium text-white bg-[#3B82F6] hover:bg-[#2563EB] rounded-md inline-flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              New order
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-[#172033] text-xs font-medium text-[#8193AC] border-b border-[#222E42]">
                <tr>
                  <th className="py-3 px-4">Order</th>
                  <th className="py-3 px-4">Customer</th>
                  <th className="py-3 px-4">Items</th>
                  <th className="py-3 px-4">Channel</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Payment</th>
                  <th className="py-3 px-4 text-right">Total</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#222E42]">
                {filteredOrders.map((order) => {
                  const next = getNextOrderStatus(order.status);
                  return (
                    <tr key={order.id} className="hover:bg-[#172033]/70 transition-colors">
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className="font-mono text-xs font-medium text-[#F1F5F9]">
                          {order.orderNumber}
                        </span>
                        <span className="block text-[11px] text-[#8193AC] font-mono">
                          {order.orderDate}
                        </span>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className="font-medium text-[#F1F5F9]">{order.customerName}</span>
                        {order.customerEmail && (
                          <span className="block text-xs text-[#8193AC]">{order.customerEmail}</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-[#94A3B8] max-w-[240px] truncate">
                        {order.itemsSummary}
                      </td>
                      <td className="py-3 px-4 text-[#94A3B8] whitespace-nowrap">{order.channel}</td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className={`text-xs font-medium ${
                            order.status === 'Delivered'
                              ? 'text-[#34D399]'
                              : order.status === 'Cancelled'
                                ? 'text-[#F87171]'
                                : order.status === 'Pending'
                                  ? 'text-[#FBBF24]'
                                  : 'text-[#60A5FA]'
                          }`}
                        >
                          {order.status}
                        </span>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className={`text-xs font-medium ${
                            order.paymentStatus === 'Paid'
                              ? 'text-[#34D399]'
                              : order.paymentStatus === 'Refunded'
                                ? 'text-[#8193AC]'
                                : 'text-[#FBBF24]'
                          }`}
                        >
                          {order.paymentStatus}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right font-display font-medium text-[#F1F5F9] tabular-nums whitespace-nowrap">
                        {formatCurrency(order.totalAmount)}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          {next && (
                            <button
                              type="button"
                              onClick={() => void onUpdateStatus(order.id, next)}
                              aria-label={`Advance ${order.orderNumber} to ${next}`}
                              className="px-2.5 py-1 text-xs font-medium text-[#60A5FA] hover:bg-[#172554] rounded transition-colors"
                            >
                              Mark {next}
                            </button>
                          )}
                          {order.paymentStatus === 'Unpaid' && order.status !== 'Cancelled' && (
                            <button
                              type="button"
                              onClick={() => void onUpdateStatus(order.id, order.status, 'Paid')}
                              aria-label={`Mark ${order.orderNumber} paid`}
                              className="px-2.5 py-1 text-xs font-medium text-[#34D399] hover:bg-[#064E3B]/40 rounded transition-colors"
                            >
                              Paid
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void onDeleteOrder(order.id)}
                            aria-label={`Delete order ${order.orderNumber}`}
                            className="p-1.5 text-[#8193AC] hover:text-[#F87171] rounded transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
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

      {/* Create Order Modal */}
      {createOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-order-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#020617]/75 backdrop-blur-[1px]"
        >
          <div className="w-full max-w-lg bg-[#111827] border border-[#222E42] rounded-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-[#222E42] flex items-center justify-between">
              <h2 id="create-order-title" className="text-base font-semibold text-[#F1F5F9]">
                Create new order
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

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="ord-customer" className="block text-xs font-medium text-[#94A3B8] mb-1">
                    Customer name
                  </label>
                  <input
                    id="ord-customer"
                    type="text"
                    required
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="e.g., Ananya Sharma"
                    className="w-full px-3 py-2 text-sm text-[#F1F5F9] placeholder-[#64748B] bg-[#0B0F17] border border-[#334155] rounded-md focus:outline-none focus:ring-2 focus:ring-[#3B82F6]"
                  />
                </div>
                <div>
                  <label htmlFor="ord-email" className="block text-xs font-medium text-[#94A3B8] mb-1">
                    Email (optional)
                  </label>
                  <input
                    id="ord-email"
                    type="email"
                    value={customerEmail}
                    onChange={(e) => setCustomerEmail(e.target.value)}
                    placeholder="buyer@company.in"
                    className="w-full px-3 py-2 text-sm text-[#F1F5F9] placeholder-[#64748B] bg-[#0B0F17] border border-[#334155] rounded-md focus:outline-none focus:ring-2 focus:ring-[#3B82F6]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="ord-sku" className="block text-xs font-medium text-[#94A3B8] mb-1">
                    Link inventory SKU (auto-deducts stock)
                  </label>
                  <select
                    id="ord-sku"
                    value={selectedSkuId}
                    onChange={(e) => handleSelectSku(e.target.value)}
                    className="w-full px-3 py-2 text-sm text-[#F1F5F9] bg-[#0B0F17] border border-[#334155] rounded-md focus:outline-none focus:ring-2 focus:ring-[#3B82F6]"
                  >
                    <option value="">Custom item / service</option>
                    {inventory.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.sku} — {i.name} ({i.stock} in stock)
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="ord-channel" className="block text-xs font-medium text-[#94A3B8] mb-1">
                    Sales channel
                  </label>
                  <select
                    id="ord-channel"
                    value={channel}
                    onChange={(e) => setChannel(e.target.value as OrderChannel)}
                    className="w-full px-3 py-2 text-sm text-[#F1F5F9] bg-[#0B0F17] border border-[#334155] rounded-md focus:outline-none focus:ring-2 focus:ring-[#3B82F6]"
                  >
                    <option value="Online Store">Online Store</option>
                    <option value="Wholesale">Wholesale</option>
                    <option value="Direct">Direct</option>
                    <option value="Freelance">Freelance</option>
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="ord-items" className="block text-xs font-medium text-[#94A3B8] mb-1">
                  Items summary
                </label>
                <input
                  id="ord-items"
                  type="text"
                  required
                  value={itemsSummary}
                  onChange={(e) => setItemsSummary(e.target.value)}
                  placeholder="e.g., Stoneware Pour-Over Dripper × 2"
                  className="w-full px-3 py-2 text-sm text-[#F1F5F9] placeholder-[#64748B] bg-[#0B0F17] border border-[#334155] rounded-md focus:outline-none focus:ring-2 focus:ring-[#3B82F6]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="ord-qty" className="block text-xs font-medium text-[#94A3B8] mb-1">
                    Quantity
                  </label>
                  <input
                    id="ord-qty"
                    type="number"
                    min={1}
                    required
                    value={quantity}
                    onChange={(e) => handleQuantityChange(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono text-[#F1F5F9] bg-[#0B0F17] border border-[#334155] rounded-md focus:outline-none focus:ring-2 focus:ring-[#3B82F6]"
                  />
                </div>
                <div>
                  <label htmlFor="ord-total" className="block text-xs font-medium text-[#94A3B8] mb-1">
                    Total (INR)
                  </label>
                  <input
                    id="ord-total"
                    type="number"
                    min={1}
                    step="0.01"
                    required
                    value={totalAmount}
                    onChange={(e) => setTotalAmount(e.target.value)}
                    placeholder="0.00"
                    className="w-full px-3 py-2 text-sm font-mono text-[#F1F5F9] placeholder-[#64748B] bg-[#0B0F17] border border-[#334155] rounded-md focus:outline-none focus:ring-2 focus:ring-[#3B82F6]"
                  />
                </div>
                <div>
                  <label htmlFor="ord-payment" className="block text-xs font-medium text-[#94A3B8] mb-1">
                    Payment status
                  </label>
                  <select
                    id="ord-payment"
                    value={paymentStatus}
                    onChange={(e) => setPaymentStatus(e.target.value as PaymentStatus)}
                    className="w-full px-3 py-2 text-sm text-[#F1F5F9] bg-[#0B0F17] border border-[#334155] rounded-md focus:outline-none focus:ring-2 focus:ring-[#3B82F6]"
                  >
                    <option value="Unpaid">Unpaid</option>
                    <option value="Paid">Paid</option>
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="ord-notes" className="block text-xs font-medium text-[#94A3B8] mb-1">
                  Notes (optional)
                </label>
                <input
                  id="ord-notes"
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Packing instructions or delivery deadline"
                  className="w-full px-3 py-2 text-sm text-[#F1F5F9] placeholder-[#64748B] bg-[#0B0F17] border border-[#334155] rounded-md focus:outline-none focus:ring-2 focus:ring-[#3B82F6]"
                />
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
                  Create order
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
