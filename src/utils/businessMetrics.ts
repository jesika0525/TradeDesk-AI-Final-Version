import type {
  AiTrace,
  BusinessSnapshot,
  InventoryItem,
  Order,
  OrderChannel,
  OrderStatus,
  Transaction,
} from '../types';

export interface OverviewMetrics {
  paidRevenue: number;
  pendingInvoices: number;
  overdueInvoices: number;
  totalExpenses: number;
  netProfit: number;
  profitMarginPct: number;
  activeOrdersCount: number;
  deliveredOrdersCount: number;
  totalOrderValue: number;
  lowStockCount: number;
  inventoryRetailValue: number;
  inventoryCostValue: number;
  estimatedTaxReserve: number;
}

export interface MonthlyCashflowPoint {
  month: string;
  income: number;
  expenses: number;
  net: number;
}

export interface ChannelBreakdownPoint {
  channel: OrderChannel;
  revenue: number;
  orders: number;
  sharePct: number;
}

export function roundCurrency(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function formatCurrency(value: number, compact = false): string {
  if (compact && Math.abs(value) >= 100000) {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      notation: 'compact',
      maximumFractionDigits: 1,
    }).format(value);
  }
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: value % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(value);
}

export function getLowStockItems(inventory: InventoryItem[]): InventoryItem[] {
  return inventory
    .filter((item) => item.stock <= item.reorderPoint)
    .sort((a, b) => a.stock - a.reorderPoint - (b.stock - b.reorderPoint));
}

export function calculateOverviewMetrics(
  snapshot: Pick<BusinessSnapshot, 'orders' | 'transactions' | 'inventory'>,
  taxRate = 0.18
): OverviewMetrics {
  const paidRevenue = roundCurrency(
    snapshot.transactions
      .filter((t) => t.type === 'Income' && t.status === 'Paid')
      .reduce((sum, t) => sum + t.amount, 0)
  );

  const pendingInvoices = roundCurrency(
    snapshot.transactions
      .filter((t) => t.type === 'Income' && t.status === 'Pending')
      .reduce((sum, t) => sum + t.amount, 0)
  );

  const overdueInvoices = roundCurrency(
    snapshot.transactions
      .filter((t) => t.type === 'Income' && t.status === 'Overdue')
      .reduce((sum, t) => sum + t.amount, 0)
  );

  const totalExpenses = roundCurrency(
    snapshot.transactions
      .filter((t) => t.type === 'Expense')
      .reduce((sum, t) => sum + t.amount, 0)
  );

  const netProfit = roundCurrency(paidRevenue - totalExpenses);
  const profitMarginPct = paidRevenue > 0 ? roundCurrency((netProfit / paidRevenue) * 100) : 0;

  const activeOrdersCount = snapshot.orders.filter(
    (o) => o.status === 'Pending' || o.status === 'Processing' || o.status === 'Shipped'
  ).length;
  const deliveredOrdersCount = snapshot.orders.filter((o) => o.status === 'Delivered').length;
  const totalOrderValue = roundCurrency(
    snapshot.orders
      .filter((o) => o.status !== 'Cancelled')
      .reduce((sum, o) => sum + o.totalAmount, 0)
  );

  const lowStockCount = getLowStockItems(snapshot.inventory).length;
  const inventoryRetailValue = roundCurrency(
    snapshot.inventory.reduce((sum, i) => sum + i.stock * i.unitPrice, 0)
  );
  const inventoryCostValue = roundCurrency(
    snapshot.inventory.reduce((sum, i) => sum + i.stock * i.unitCost, 0)
  );
  const estimatedTaxReserve = netProfit > 0 ? roundCurrency(netProfit * taxRate) : 0;

  return {
    paidRevenue,
    pendingInvoices,
    overdueInvoices,
    totalExpenses,
    netProfit,
    profitMarginPct,
    activeOrdersCount,
    deliveredOrdersCount,
    totalOrderValue,
    lowStockCount,
    inventoryRetailValue,
    inventoryCostValue,
    estimatedTaxReserve,
  };
}

export function buildMonthlyCashflow(transactions: Transaction[]): MonthlyCashflowPoint[] {
  const buckets = new Map<string, { income: number; expenses: number }>();

  for (const tx of transactions) {
    const key = tx.date.slice(0, 7); // YYYY-MM
    const current = buckets.get(key) ?? { income: 0, expenses: 0 };
    if (tx.type === 'Income') {
      current.income = roundCurrency(current.income + tx.amount);
    } else {
      current.expenses = roundCurrency(current.expenses + tx.amount);
    }
    buckets.set(key, current);
  }

  return Array.from(buckets.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([ym, vals]) => {
      const [year, month] = ym.split('-');
      const d = new Date(Number(year), Number(month) - 1, 1);
      const label = d.toLocaleDateString('en-US', { month: 'short', year: '2-digit' });
      return {
        month: label,
        income: vals.income,
        expenses: vals.expenses,
        net: roundCurrency(vals.income - vals.expenses),
      };
    });
}

export function buildChannelBreakdown(orders: Order[]): ChannelBreakdownPoint[] {
  const channels: OrderChannel[] = ['Online Store', 'Wholesale', 'Direct', 'Freelance'];
  const validOrders = orders.filter((o) => o.status !== 'Cancelled');
  const total = validOrders.reduce((sum, o) => sum + o.totalAmount, 0);

  return channels.map((channel) => {
    const list = validOrders.filter((o) => o.channel === channel);
    const revenue = roundCurrency(list.reduce((sum, o) => sum + o.totalAmount, 0));
    const sharePct = total > 0 ? roundCurrency((revenue / total) * 100) : 0;
    return {
      channel,
      revenue,
      orders: list.length,
      sharePct,
    };
  });
}

export function buildTraceSummary(traces: AiTrace[]) {
  const total = traces.length;
  const passed = traces.filter((t) => t.verdict === 'Passed').length;
  const flagged = traces.filter((t) => t.verdict === 'Flagged').length;
  const blocked = traces.filter((t) => t.verdict === 'Blocked').length;
  const avgLatencyMs =
    total > 0 ? Math.round(traces.reduce((sum, t) => sum + t.latencyMs, 0) / total) : 0;
  const avgGrounding =
    total > 0 ? Math.round(traces.reduce((sum, t) => sum + t.groundingScore, 0) / total) : 0;
  const passRatePct = total > 0 ? Math.round((passed / total) * 100) : 0;

  return {
    total,
    passed,
    flagged,
    blocked,
    avgLatencyMs,
    avgGrounding,
    passRatePct,
  };
}

export const ORDER_STATUS_SEQUENCE: OrderStatus[] = [
  'Pending',
  'Processing',
  'Shipped',
  'Delivered',
];

export function getNextOrderStatus(current: OrderStatus): OrderStatus | null {
  const idx = ORDER_STATUS_SEQUENCE.indexOf(current);
  if (idx === -1 || idx === ORDER_STATUS_SEQUENCE.length - 1) return null;
  return ORDER_STATUS_SEQUENCE[idx + 1];
}

export function sanitizeCsvCell(value: string | number | undefined): string {
  const raw = String(value ?? '');
  const formulaSafe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${formulaSafe.replace(/"/g, '""')}"`;
}

export function ordersToCsv(orders: Order[]): string {
  const header = [
    'Order Number',
    'Customer',
    'Email',
    'Channel',
    'Items',
    'Quantity',
    'Total (INR)',
    'Status',
    'Payment',
    'Order Date',
  ]
    .map(sanitizeCsvCell)
    .join(',');

  const rows = orders.map((o) =>
    [
      o.orderNumber,
      o.customerName,
      o.customerEmail ?? '',
      o.channel,
      o.itemsSummary,
      o.quantity,
      o.totalAmount.toFixed(2),
      o.status,
      o.paymentStatus,
      o.orderDate,
    ]
      .map(sanitizeCsvCell)
      .join(',')
  );

  return [header, ...rows].join('\n');
}

export function nextSequenceNumber(prefix: string, existingRefs: string[]): string {
  let max = 1000;
  const regex = new RegExp(`${prefix}-(\\d+)`);
  for (const ref of existingRefs) {
    const match = regex.exec(ref);
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > max) {
        max = n;
      }
    }
  }
  return `${prefix}-${max + 1}`;
}

export function extractStockDelta(
  prevStock: number,
  quantity: number,
  mode: 'decrement' | 'increment'
): number {
  if (mode === 'decrement') {
    return Math.max(0, prevStock - Math.max(0, quantity));
  }
  return prevStock + Math.max(0, quantity);
}
