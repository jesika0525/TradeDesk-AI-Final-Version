export type AppTab =
  | 'overview'
  | 'orders'
  | 'finance'
  | 'analytics'
  | 'inventory'
  | 'assistant'
  | 'future-agi';

export type OrderChannel = 'Direct' | 'Online Store' | 'Wholesale' | 'Freelance';
export type OrderStatus = 'Pending' | 'Processing' | 'Shipped' | 'Delivered' | 'Cancelled';
export type PaymentStatus = 'Unpaid' | 'Paid' | 'Refunded';

export interface Order {
  id: string;
  orderNumber: string;
  customerName: string;
  customerEmail?: string;
  channel: OrderChannel;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  itemsSummary: string;
  skuId?: string;
  quantity: number;
  totalAmount: number;
  orderDate: string; // YYYY-MM-DD
  notes?: string;
}

export type TransactionType = 'Income' | 'Expense';
export type TransactionStatus = 'Paid' | 'Pending' | 'Overdue';

export interface Transaction {
  id: string;
  reference: string;
  type: TransactionType;
  category: string;
  counterparty: string;
  amount: number;
  status: TransactionStatus;
  date: string; // YYYY-MM-DD
  dueDate?: string;
  notes?: string;
}

export interface InventoryItem {
  id: string;
  sku: string;
  name: string;
  category: string;
  supplier?: string;
  stock: number;
  reorderPoint: number;
  unitCost: number;
  unitPrice: number;
}

export type CustomerSegment = 'Retail' | 'Wholesale' | 'Retainer' | 'One-Time';

export interface Customer {
  id: string;
  name: string;
  email?: string;
  company?: string;
  segment: CustomerSegment;
  totalSpent: number;
  ordersCount: number;
}

export interface GuardrailPolicy {
  piiMasking: boolean;
  toxicityFilter: boolean;
  promptInjectionShield: boolean;
  financialPromiseGuard: boolean;
  groundingThreshold: number; // 0-100
}

export type GuardrailEngine = 'future-agi-cloud' | 'local-rubric';
export type GuardrailVerdict = 'Passed' | 'Flagged' | 'Blocked';

export interface GuardrailRuleResult {
  rule: string;
  passed: boolean;
  severity: 'low' | 'medium' | 'high';
  detail: string;
}

export interface TraceSpan {
  name: string;
  kind: 'guardrail' | 'llm' | 'evaluation';
  durationMs: number;
  status: 'ok' | 'warn' | 'blocked';
  attributes?: Record<string, string | number | boolean>;
}

export interface AiTrace {
  id: string;
  traceId: string;
  source: 'Assistant' | 'Guardrail Lab' | 'Order Review';
  engine: GuardrailEngine;
  verdict: GuardrailVerdict;
  inputPreview: string;
  outputPreview: string;
  latencyMs: number;
  groundingScore: number; // 0-100
  policyCount: number;
  failedRules: string[];
  timestamp: string;
  spans?: TraceSpan[];
  redactedText?: string;
  ruleResults?: GuardrailRuleResult[];
}

export interface AssistantMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  trace?: AiTrace;
  suggestedAction?: {
    label: string;
    tab: AppTab;
  };
  error?: string;
}

export interface BusinessSnapshot {
  orders: Order[];
  transactions: Transaction[];
  inventory: InventoryItem[];
  customers: Customer[];
}
