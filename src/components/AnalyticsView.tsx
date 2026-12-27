import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { Customer, InventoryItem, Order, Transaction } from '../types';
import {
  buildChannelBreakdown,
  buildMonthlyCashflow,
  calculateOverviewMetrics,
  formatCurrency,
} from '../utils/businessMetrics';

interface AnalyticsViewProps {
  orders: Order[];
  transactions: Transaction[];
  inventory: InventoryItem[];
  customers: Customer[];
}

export function AnalyticsView({
  orders,
  transactions,
  inventory,
  customers,
}: AnalyticsViewProps) {
  const metrics = calculateOverviewMetrics({ orders, transactions, inventory });
  const channelData = buildChannelBreakdown(orders);
  const cashflow = buildMonthlyCashflow(transactions);

  const avgOrderValue =
    orders.filter((o) => o.status !== 'Cancelled').length > 0
      ? metrics.totalOrderValue / orders.filter((o) => o.status !== 'Cancelled').length
      : 0;

  const skuMargins = inventory
    .map((item) => {
      const margin = item.unitPrice - item.unitCost;
      const marginPct = item.unitPrice > 0 ? (margin / item.unitPrice) * 100 : 0;
      return {
        ...item,
        margin,
        marginPct: Math.round(marginPct),
      };
    })
    .sort((a, b) => b.marginPct - a.marginPct);

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-[#111827] border border-[#222E42] rounded-lg p-5">
          <p className="text-xs font-medium text-[#8193AC]">Average order value</p>
          <p className="mt-2 font-display text-2xl font-semibold tracking-tight text-[#F1F5F9] tabular-nums">
            {formatCurrency(Math.round(avgOrderValue))}
          </p>
        </div>
        <div className="bg-[#111827] border border-[#222E42] rounded-lg p-5">
          <p className="text-xs font-medium text-[#8193AC]">Profit margin</p>
          <p className="mt-2 font-display text-2xl font-semibold tracking-tight text-[#34D399] tabular-nums">
            {Math.round(metrics.profitMarginPct)}%
          </p>
        </div>
        <div className="bg-[#111827] border border-[#222E42] rounded-lg p-5">
          <p className="text-xs font-medium text-[#8193AC]">Inventory cost basis</p>
          <p className="mt-2 font-display text-2xl font-semibold tracking-tight text-[#F1F5F9] tabular-nums">
            {formatCurrency(metrics.inventoryCostValue)}
          </p>
        </div>
        <div className="bg-[#111827] border border-[#222E42] rounded-lg p-5">
          <p className="text-xs font-medium text-[#8193AC]">Potential retail value</p>
          <p className="mt-2 font-display text-2xl font-semibold tracking-tight text-[#F1F5F9] tabular-nums">
            {formatCurrency(metrics.inventoryRetailValue)}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <section className="bg-[#111827] border border-[#222E42] rounded-lg p-5">
          <h2 className="text-base font-semibold text-[#F1F5F9]">Revenue by sales channel</h2>
          <p className="text-xs text-[#8193AC] mb-4">Excludes cancelled orders (INR)</p>
          <div className="h-[260px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={channelData} margin={{ top: 8, right: 12, left: 6, bottom: 0 }}>
                <CartesianGrid stroke="#222E42" strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="channel"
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
                  cursor={{ fill: '#172033' }}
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
                <Bar dataKey="revenue" name="Revenue" fill="#3B82F6" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="bg-[#111827] border border-[#222E42] rounded-lg p-5">
          <h2 className="text-base font-semibold text-[#F1F5F9]">Net profit by month</h2>
          <p className="text-xs text-[#8193AC] mb-4">Income minus recorded expenses (INR)</p>
          <div className="h-[260px] w-full">
            {cashflow.length === 0 ? (
              <div className="h-full flex items-center justify-center text-sm text-[#8193AC]">
                No monthly ledger entries available yet.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={cashflow} margin={{ top: 8, right: 12, left: 6, bottom: 0 }}>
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
                    cursor={{ fill: '#172033' }}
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
                  <Bar dataKey="net" name="Net profit" fill="#34D399" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </section>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <section className="bg-[#111827] border border-[#222E42] rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-[#222E42]">
            <h2 className="text-base font-semibold text-[#F1F5F9]">SKU unit margin ranking</h2>
          </div>
          {skuMargins.length === 0 ? (
            <div className="p-6 text-sm text-[#8193AC]">Add inventory items to inspect gross margins.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-[#172033] text-xs font-medium text-[#8193AC] border-b border-[#222E42]">
                  <tr>
                    <th className="py-2.5 px-5">Product</th>
                    <th className="py-2.5 px-4 text-right">Cost</th>
                    <th className="py-2.5 px-4 text-right">Price</th>
                    <th className="py-2.5 px-5 text-right">Margin</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#222E42]">
                  {skuMargins.map((item) => (
                    <tr key={item.id} className="hover:bg-[#172033]/60 transition-colors">
                      <td className="py-3 px-5">
                        <span className="font-medium text-[#F1F5F9]">{item.name}</span>
                        <span className="block font-mono text-xs text-[#8193AC]">{item.sku}</span>
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-[#94A3B8] tabular-nums whitespace-nowrap">
                        {formatCurrency(item.unitCost)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-[#F1F5F9] tabular-nums whitespace-nowrap">
                        {formatCurrency(item.unitPrice)}
                      </td>
                      <td className="py-3 px-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2.5">
                          <div className="hidden sm:block w-14 h-1.5 rounded-full bg-[#1E293B] overflow-hidden">
                            <div
                              className="h-full rounded-full bg-[#34D399]"
                              style={{ width: `${Math.max(0, Math.min(100, item.marginPct))}%` }}
                            />
                          </div>
                          <span className="font-mono font-medium text-[#34D399] tabular-nums w-9 text-right">
                            {item.marginPct}%
                          </span>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="bg-[#111827] border border-[#222E42] rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-[#222E42]">
            <h2 className="text-base font-semibold text-[#F1F5F9]">Top customers</h2>
          </div>
          {customers.length === 0 ? (
            <div className="p-6 text-sm text-[#8193AC]">Customer totals appear as orders are added.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-[#172033] text-xs font-medium text-[#8193AC] border-b border-[#222E42]">
                  <tr>
                    <th className="py-2.5 px-5">Customer</th>
                    <th className="py-2.5 px-4">Segment</th>
                    <th className="py-2.5 px-4 text-right">Orders</th>
                    <th className="py-2.5 px-5 text-right">Lifetime spend</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#222E42]">
                  {[...customers]
                    .sort((a, b) => b.totalSpent - a.totalSpent)
                    .map((c) => (
                      <tr key={c.id} className="hover:bg-[#172033]/60 transition-colors">
                        <td className="py-3 px-5">
                          <span className="font-medium text-[#F1F5F9]">{c.name}</span>
                          {c.company && <span className="block text-xs text-[#8193AC]">{c.company}</span>}
                        </td>
                        <td className="py-3 px-4 text-[#94A3B8]">{c.segment}</td>
                        <td className="py-3 px-4 text-right font-mono text-[#F1F5F9] tabular-nums">
                          {c.ordersCount}
                        </td>
                        <td className="py-3 px-5 text-right font-display font-medium text-[#F1F5F9] tabular-nums whitespace-nowrap">
                          {formatCurrency(c.totalSpent)}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
