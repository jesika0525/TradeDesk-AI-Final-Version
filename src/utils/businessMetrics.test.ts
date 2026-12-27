import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildChannelBreakdown,
  calculateOverviewMetrics,
  extractStockDelta,
  getLowStockItems,
  getNextOrderStatus,
  ordersToCsv,
  sanitizeCsvCell,
} from './businessMetrics';
import type { InventoryItem, Order, Transaction } from '../types';

const sampleOrders: Order[] = [
  {
    id: 'o1',
    orderNumber: 'ORD-1001',
    customerName: 'Hannah Park',
    channel: 'Online Store',
    status: 'Pending',
    paymentStatus: 'Paid',
    itemsSummary: 'Ceramic Pour-Over Set',
    quantity: 2,
    totalAmount: 180,
    orderDate: '2026-12-10',
  },
  {
    id: 'o2',
    orderNumber: 'ORD-1002',
    customerName: 'Bramwell Cafe',
    channel: 'Wholesale',
    status: 'Delivered',
    paymentStatus: 'Paid',
    itemsSummary: 'Espresso Cups',
    quantity: 24,
    totalAmount: 420,
    orderDate: '2026-12-12',
  },
  {
    id: 'o3',
    orderNumber: 'ORD-1003',
    customerName: 'Cancelled Buyer',
    channel: 'Direct',
    status: 'Cancelled',
    paymentStatus: 'Refunded',
    itemsSummary: 'Vase',
    quantity: 1,
    totalAmount: 95,
    orderDate: '2026-12-14',
  },
];

const sampleTransactions: Transaction[] = [
  {
    id: 't1',
    reference: 'INV-2001',
    type: 'Income',
    category: 'Product Sales',
    counterparty: 'Hannah Park',
    amount: 1000,
    status: 'Paid',
    date: '2026-12-01',
  },
  {
    id: 't2',
    reference: 'INV-2002',
    type: 'Income',
    category: 'Wholesale',
    counterparty: 'Bramwell Cafe',
    amount: 500,
    status: 'Pending',
    date: '2026-12-05',
  },
  {
    id: 't3',
    reference: 'INV-2003',
    type: 'Income',
    category: 'Consulting',
    counterparty: 'Studio K',
    amount: 250,
    status: 'Overdue',
    date: '2026-11-18',
  },
  {
    id: 't4',
    reference: 'EXP-3001',
    type: 'Expense',
    category: 'Materials',
    counterparty: 'Clay Supply Co',
    amount: 400,
    status: 'Paid',
    date: '2026-12-03',
  },
];

const sampleInventory: InventoryItem[] = [
  {
    id: 'i1',
    sku: 'CER-01',
    name: 'Pour-Over Set',
    category: 'Drinkware',
    stock: 4,
    reorderPoint: 8,
    unitCost: 22,
    unitPrice: 90,
  },
  {
    id: 'i2',
    sku: 'CER-02',
    name: 'Espresso Cup',
    category: 'Drinkware',
    stock: 40,
    reorderPoint: 15,
    unitCost: 5,
    unitPrice: 18,
  },
];

test('calculateOverviewMetrics computes accurate revenue, profit, tax, and inventory values', () => {
  const m = calculateOverviewMetrics(
    { orders: sampleOrders, transactions: sampleTransactions, inventory: sampleInventory },
    0.2
  );
  assert.equal(m.paidRevenue, 1000);
  assert.equal(m.pendingInvoices, 500);
  assert.equal(m.overdueInvoices, 250);
  assert.equal(m.totalExpenses, 400);
  assert.equal(m.netProfit, 600);
  assert.equal(m.profitMarginPct, 60);
  assert.equal(m.estimatedTaxReserve, 120);
  assert.equal(m.activeOrdersCount, 1);
  assert.equal(m.deliveredOrdersCount, 1);
  assert.equal(m.totalOrderValue, 600); // excludes cancelled
  assert.equal(m.lowStockCount, 1);
  assert.equal(m.inventoryRetailValue, 4 * 90 + 40 * 18);
});

test('getLowStockItems flags items at or below reorderPoint', () => {
  const low = getLowStockItems(sampleInventory);
  assert.equal(low.length, 1);
  assert.equal(low[0].sku, 'CER-01');
});

test('buildChannelBreakdown ignores cancelled orders and sums to 100%', () => {
  const breakdown = buildChannelBreakdown(sampleOrders);
  const online = breakdown.find((c) => c.channel === 'Online Store');
  const wholesale = breakdown.find((c) => c.channel === 'Wholesale');
  assert.equal(online?.revenue, 180);
  assert.equal(wholesale?.revenue, 420);
  assert.equal(online?.sharePct, 30);
  assert.equal(wholesale?.sharePct, 70);
});

test('getNextOrderStatus advances valid sequence and stops at terminal states', () => {
  assert.equal(getNextOrderStatus('Pending'), 'Processing');
  assert.equal(getNextOrderStatus('Processing'), 'Shipped');
  assert.equal(getNextOrderStatus('Shipped'), 'Delivered');
  assert.equal(getNextOrderStatus('Delivered'), null);
  assert.equal(getNextOrderStatus('Cancelled'), null);
});

test('extractStockDelta clamps decrements at zero', () => {
  assert.equal(extractStockDelta(3, 5, 'decrement'), 0);
  assert.equal(extractStockDelta(10, 3, 'decrement'), 7);
  assert.equal(extractStockDelta(10, 4, 'increment'), 14);
});

test('sanitizeCsvCell escapes formulas and quotes cleanly', () => {
  assert.equal(sanitizeCsvCell('=SUM(A1:A2)'), `"'=SUM(A1:A2)"`);
  const csv = ordersToCsv([sampleOrders[0]]);
  assert.ok(csv.includes('"ORD-1001"'));
  assert.ok(csv.includes('"Hannah Park"'));
});
