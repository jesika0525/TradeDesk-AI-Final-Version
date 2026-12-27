import { useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight, Package, Plus, ReceiptText, ShieldCheck } from 'lucide-react';
import type { AiTrace, AppTab, InventoryItem, Order, Transaction } from '../types';
import { HERO_BANNER_IMAGE, SKU_IMAGES } from '../data/seedData';
import {
  buildMonthlyCashflow,
  buildTraceSummary,
  calculateOverviewMetrics,
  formatCurrency,
  getLowStockItems,
} from '../utils/businessMetrics';

interface OverviewViewProps {
  orders: Order[];
  transactions: Transaction[];
  inventory: InventoryItem[];
  traces: AiTrace[];
  onNavigate: (tab: AppTab) => void;
  hasCloudUser: boolean;
  onSeedCloud?: () => void;
  onOpenNewOrder?: () => void;
  onOpenFinanceEntry?: () => void;
}

export function OverviewView({
  orders,
  transactions,
  inventory,
  traces,
  onNavigate,
  hasCloudUser,
  onSeedCloud,
  onOpenNewOrder,
  onOpenFinanceEntry,
}: OverviewViewProps) {
  const [heroFailed, setHeroFailed] = useState(false);
  const [failedThumbs, setFailedThumbs] = useState<Record<string, boolean>>({});

  const metrics = calculateOverviewMetrics({ orders, transactions, inventory });
  const cashflow = buildMonthlyCashflow(transactions);
  const lowStock = getLowStockItems(inventory);
  const recentOrders = [...orders]
    .sort((a, b) => b.orderDate.localeCompare(a.orderDate))
    .slice(0, 5);
  const traceSummary = buildTraceSummary(traces);

  const isEmpty = orders.length === 0 && transactions.length === 0 && inventory.length === 0;

  return (
    <div className="space-y-6">
      {/* Studio editorial hero banner */}
      <section
        aria-label="Workspace summary"
        className="relative overflow-hidden rounded-xl border border-[#222E42] bg-[#111827]"
      >
        {!heroFailed ? (
          <img
            src={HERO_BANNER_IMAGE}
            alt="Atelier North studio desk and stoneware display"
            referrerPolicy="no-referrer"
            onError={() => setHeroFailed(true)}
            className="absolute inset-0 w-full h-full object-cover object-center"
          />
        ) : (
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-br from-[#172554]/50 via-[#111827] to-[#0B0F17]"
          />
        )}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-r from-[#0B0F17]/95 via-[#0B0F17]/88 sm:via-[#0B0F17]/80 to-[#0B0F17]/65 sm:to-[#0B0F17]/35"
        />

        <div className="relative p-6 sm:p-7 flex flex-col lg:flex-row lg:items-end justify-between gap-5">
          <div className="max-w-xl">
            <p className="text-xs font-medium text-[#60A5FA] tracking-wide uppercase">
              Atelier North · Bengaluru
            </p>
            <h2 className="mt-1.5 font-display text-2xl sm:text-[26px] font-bold tracking-tight text-[#F1F5F9]">
              Daily operations at a glance
            </h2>
            <p className="mt-2 text-sm text-[#CBD5E1] leading-relaxed">
              Orders, ₹ cashflow, affordable studio stock, and Future AGI safety checks running together in one calm desk.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => (onOpenNewOrder ? onOpenNewOrder() : onNavigate('orders'))}
              className="px-3.5 py-2 text-xs font-medium text-white bg-[#3B82F6] hover:bg-[#2563EB] rounded-md inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              New order
            </button>
            <button
              type="button"
              onClick={() => (onOpenFinanceEntry ? onOpenFinanceEntry() : onNavigate('finance'))}
              className="px-3.5 py-2 text-xs font-medium text-[#F1F5F9] bg-[#111827]/85 hover:bg-[#1E293B] border border-[#334155] rounded-md inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 backdrop-blur-xs"
            >
              <ReceiptText className="w-3.5 h-3.5 text-[#94A3B8]" aria-hidden="true" />
              Record invoice
            </button>
            <button
              type="button"
              onClick={() => onNavigate('future-agi')}
              className="px-3.5 py-2 text-xs font-medium text-[#CBD5E1] bg-[#111827]/75 hover:bg-[#1E293B] border border-[#334155] rounded-md inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 backdrop-blur-xs"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-[#34D399]" aria-hidden="true" />
              Open guardrails
            </button>
          </div>
        </div>
      </section>

      {hasCloudUser && isEmpty && onSeedCloud && (
        <div className="bg-[#111827] border border-[#222E42] rounded-lg p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-[#F1F5F9]">Your cloud workspace is empty</h2>
            <p className="mt-1 text-sm text-[#94A3B8]">
              Add your first order or load a compact sample dataset (10 records) in ₹ to explore TradeDesk AI.
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={onSeedCloud}
              className="px-4 py-2 text-sm font-medium text-white bg-[#3B82F6] hover:bg-[#2563EB] rounded-md transition-colors whitespace-nowrap"
            >
              Load sample data
            </button>
          </div>
        </div>
      )}

      {/* Primary KPI row */}
      <section aria-label="Key business metrics" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-[#111827] border border-[#222E42] rounded-lg p-5">
          <p className="text-xs font-medium text-[#8193AC]">Paid revenue</p>
          <p className="mt-2 font-display text-2xl font-semibold tracking-tight text-[#F1F5F9] tabular-nums">
            {formatCurrency(metrics.paidRevenue)}
          </p>
          <p className="mt-1.5 text-xs text-[#8193AC] tabular-nums">
            {formatCurrency(metrics.pendingInvoices)} pending · {formatCurrency(metrics.overdueInvoices)} overdue
          </p>
        </div>

        <div className="bg-[#111827] border border-[#222E42] rounded-lg p-5">
          <p className="text-xs font-medium text-[#8193AC]">Net profit</p>
          <p
            className={`mt-2 font-display text-2xl font-semibold tracking-tight tabular-nums ${
              metrics.netProfit >= 0 ? 'text-[#34D399]' : 'text-[#F87171]'
            }`}
          >
            {formatCurrency(metrics.netProfit)}
          </p>
          <p className="mt-1.5 text-xs text-[#8193AC] tabular-nums">
            {Math.round(metrics.profitMarginPct)}% margin · {formatCurrency(Math.round(metrics.estimatedTaxReserve))} tax reserve
          </p>
        </div>

        <div className="bg-[#111827] border border-[#222E42] rounded-lg p-5">
          <p className="text-xs font-medium text-[#8193AC]">Active orders</p>
          <p className="mt-2 font-display text-2xl font-semibold tracking-tight text-[#F1F5F9] tabular-nums">
            {metrics.activeOrdersCount}
          </p>
          <p className="mt-1.5 text-xs text-[#8193AC] tabular-nums">
            {formatCurrency(metrics.totalOrderValue)} gross order value · {metrics.deliveredOrdersCount} delivered
          </p>
        </div>

        <div className="bg-[#111827] border border-[#222E42] rounded-lg p-5">
          <p className="text-xs font-medium text-[#8193AC]">Inventory alerts</p>
          <p
            className={`mt-2 font-display text-2xl font-semibold tracking-tight tabular-nums ${
              metrics.lowStockCount > 0 ? 'text-[#FBBF24]' : 'text-[#F1F5F9]'
            }`}
          >
            {metrics.lowStockCount}
          </p>
          <p className="mt-1.5 text-xs text-[#8193AC] tabular-nums">
            {inventory.length} SKUs tracked · {formatCurrency(metrics.inventoryRetailValue, true)} retail value
          </p>
        </div>
      </section>

      {/* Cashflow chart & Future AGI summary */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-stretch">
        <section className="xl:col-span-2 bg-[#111827] border border-[#222E42] rounded-lg p-5 flex flex-col">
          <div className="flex items-center justify-between gap-4 mb-4">
            <div>
              <h2 className="text-base font-semibold text-[#F1F5F9]">Cashflow trend</h2>
              <p className="text-xs text-[#8193AC]">Monthly recorded income compared to operating expenses (INR)</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('finance')}
              className="text-xs font-medium text-[#60A5FA] hover:text-[#93C5FD] flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              Open ledger <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          {cashflow.length === 0 ? (
            <div className="flex-1 min-h-[240px] flex items-center justify-center text-sm text-[#8193AC]">
              Record an invoice or expense to view monthly cashflow.
            </div>
          ) : (
            <div className="h-[260px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={cashflow} margin={{ top: 8, right: 12, left: 6, bottom: 0 }}>
                  <defs>
                    <linearGradient id="incomeGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#3B82F6" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#3B82F6" stopOpacity={0} />
                    </linearGradient>
                    <linearGradient id="expenseGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#94A3B8" stopOpacity={0.18} />
                      <stop offset="95%" stopColor="#94A3B8" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke="#222E42" strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="month"
                    tick={{ fontSize: 12, fill: '#8193AC' }}
                    axisLine={{ stroke: '#222E42' }}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fontSize: 12, fill: '#8193AC' }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v) => `₹${Number(v).toLocaleString('en-IN')}`}
                    width={72}
                  />
                  <Tooltip
                    formatter={(value) => formatCurrency(Number(value ?? 0))}
                    contentStyle={{
                      backgroundColor: '#111827',
                      border: '1px solid #334155',
                      borderRadius: '6px',
                      fontSize: '12px',
                      color: '#F1F5F9',
                    }}
                    itemStyle={{ color: '#F1F5F9' }}
                    labelStyle={{ color: '#94A3B8', marginBottom: '4px' }}
                  />
                  <Area
                    type="monotone"
                    dataKey="income"
                    name="Income"
                    stroke="#3B82F6"
                    strokeWidth={2}
                    fill="url(#incomeGrad)"
                  />
                  <Area
                    type="monotone"
                    dataKey="expenses"
                    name="Expenses"
                    stroke="#94A3B8"
                    strokeWidth={1.75}
                    fill="url(#expenseGrad)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>

        {/* Future AGI safety overview */}
        <section className="bg-[#111827] border border-[#222E42] rounded-lg p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-[#F1F5F9]">Future AGI Guardrails</h2>
            </div>
            <p className="mt-1 text-xs text-[#8193AC]">
              Safety, PII masking, and factual grounding checks across AI runs.
            </p>

            <dl className="mt-5 divide-y divide-[#222E42] text-sm">
              <div className="py-3 flex items-center justify-between">
                <dt className="text-[#94A3B8]">Traces evaluated</dt>
                <dd className="font-mono font-medium text-[#F1F5F9] tabular-nums">{traceSummary.total}</dd>
              </div>
              <div className="py-3 flex items-center justify-between">
                <dt className="text-[#94A3B8]">Pass rate</dt>
                <dd className="font-mono font-medium text-[#34D399] tabular-nums">
                  {traceSummary.passRatePct}%
                </dd>
              </div>
              <div className="py-3 flex items-center justify-between">
                <dt className="text-[#94A3B8]">Flagged or blocked</dt>
                <dd className="font-mono font-medium text-[#FBBF24] tabular-nums">
                  {traceSummary.flagged + traceSummary.blocked}
                </dd>
              </div>
              <div className="py-3 flex items-center justify-between">
                <dt className="text-[#94A3B8]">Avg grounding score</dt>
                <dd className="font-mono font-medium text-[#F1F5F9] tabular-nums">
                  {traceSummary.avgGrounding}%
                </dd>
              </div>
              <div className="py-3 flex items-center justify-between">
                <dt className="text-[#94A3B8]">Avg check latency</dt>
                <dd className="font-mono font-medium text-[#F1F5F9] tabular-nums">
                  {traceSummary.avgLatencyMs} ms
                </dd>
              </div>
            </dl>
          </div>

          <div className="mt-5 flex items-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate('assistant')}
              className="flex-1 px-3 py-2 text-xs font-medium text-white bg-[#3B82F6] hover:bg-[#2563EB] rounded-md transition-colors whitespace-nowrap"
            >
              Ask AI Assistant
            </button>
            <button
              type="button"
              onClick={() => onNavigate('future-agi')}
              className="flex-1 px-3 py-2 text-xs font-medium text-[#F1F5F9] bg-[#172033] hover:bg-[#1E293B] border border-[#334155] rounded-md transition-colors whitespace-nowrap"
            >
              Open Guardrails
            </button>
          </div>
        </section>
      </div>

      {/* Recent orders & Low stock queue */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <section className="xl:col-span-2 bg-[#111827] border border-[#222E42] rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-[#222E42] flex items-center justify-between gap-4">
            <h2 className="text-base font-semibold text-[#F1F5F9]">Recent orders</h2>
            <button
              type="button"
              onClick={() => onNavigate('orders')}
              className="text-xs font-medium text-[#60A5FA] hover:text-[#93C5FD] flex items-center gap-1 whitespace-nowrap"
            >
              View all <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          {recentOrders.length === 0 ? (
            <div className="p-6 text-sm text-[#8193AC]">No orders recorded yet.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-[#172033] text-xs font-medium text-[#8193AC] border-b border-[#222E42]">
                  <tr>
                    <th className="py-2.5 px-5">Order</th>
                    <th className="py-2.5 px-4">Customer</th>
                    <th className="py-2.5 px-4">Channel</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-5 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#222E42]">
                  {recentOrders.map((order) => (
                    <tr key={order.id} className="hover:bg-[#172033]/70 transition-colors">
                      <td className="py-3 px-5 font-mono text-xs text-[#F1F5F9] whitespace-nowrap">
                        {order.orderNumber}
                      </td>
                      <td className="py-3 px-4 font-medium text-[#F1F5F9] whitespace-nowrap">
                        {order.customerName}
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
                      <td className="py-3 px-5 text-right font-display font-medium text-[#F1F5F9] tabular-nums whitespace-nowrap">
                        {formatCurrency(order.totalAmount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="bg-[#111827] border border-[#222E42] rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-[#222E42] flex items-center justify-between gap-4">
            <h2 className="text-base font-semibold text-[#F1F5F9]">Low stock watch</h2>
            <button
              type="button"
              onClick={() => onNavigate('inventory')}
              className="text-xs font-medium text-[#60A5FA] hover:text-[#93C5FD] whitespace-nowrap"
            >
              Manage
            </button>
          </div>
          {lowStock.length === 0 ? (
            <div className="p-6 text-sm text-[#8193AC]">All SKUs are above their reorder points.</div>
          ) : (
            <ul className="divide-y divide-[#222E42]">
              {lowStock.slice(0, 5).map((item) => {
                const imgSrc = SKU_IMAGES[item.sku];
                const showImg = imgSrc && !failedThumbs[item.id];
                const ratio = Math.min(100, Math.round((item.stock / Math.max(1, item.reorderPoint * 2)) * 100));
                const isCritical = item.stock <= Math.ceil(item.reorderPoint * 0.5);

                return (
                  <li key={item.id} className="px-5 py-3.5 flex items-center gap-3.5">
                    {showImg ? (
                      <img
                        src={imgSrc}
                        alt={item.name}
                        referrerPolicy="no-referrer"
                        onError={() =>
                          setFailedThumbs((prev) => ({ ...prev, [item.id]: true }))
                        }
                        className="w-10 h-10 rounded-md object-cover border border-[#334155] shrink-0 bg-[#172033]"
                      />
                    ) : (
                      <div className="w-10 h-10 rounded-md bg-[#172033] border border-[#222E42] flex items-center justify-center shrink-0 text-[#8193AC]">
                        <Package className="w-4 h-4" aria-hidden="true" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-sm font-medium text-[#F1F5F9] truncate">{item.name}</p>
                        <span
                          className={`font-mono text-xs font-semibold tabular-nums shrink-0 ${
                            isCritical ? 'text-[#F87171]' : 'text-[#FBBF24]'
                          }`}
                        >
                          {item.stock} left
                        </span>
                      </div>
                      <p className="text-xs text-[#8193AC] font-mono">
                        {item.sku} · reorder at {item.reorderPoint}
                      </p>
                      <div className="mt-1.5 h-1.5 w-full rounded-full bg-[#1E293B] overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${
                            isCritical ? 'bg-[#F87171]' : 'bg-[#FBBF24]'
                          }`}
                          style={{ width: `${Math.max(8, ratio)}%` }}
                        />
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
