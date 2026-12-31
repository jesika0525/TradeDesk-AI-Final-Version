export type AppTab =
  | 'overview'
  | 'orders'
  | 'finance'
  | 'recovery'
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

export type RecoveryPriority = 'Critical' | 'High' | 'Medium' | 'Low';
export type RecoveryDecision = 'pending' | 'approved' | 'rejected';
export type RecoveryStepStatus =
  | 'pending'
  | 'succeeded'
  | 'interrupted'
  | 'awaiting_approval'
  | 'failed';

export type RecoveryRunStatus =
  | 'queued'
  | 'running'
  | 'paused'
  | 'waiting_for_input'
  | 'succeeded'
  | 'failed'
  | 'cancelled';

export interface RecoveryInvoiceItem {
  id: string;
  reference: string;
  counterparty: string;
  category: string;
  amount: number;
  status: 'Pending' | 'Overdue';
  date: string;
  dueDate?: string;
  notes?: string;
  daysPastDue: number;
  isOverdue: boolean;
  priority: RecoveryPriority;
  priorityScore: number;
  priorityReason: string;
}

export interface RecoveryAgingBucket {
  label: string;
  count: number;
  amount: number;
}

export interface RecoveryFollowUpAction {
  id: string;
  invoiceId: string;
  invoiceRef: string;
  counterparty: string;
  amount: number;
  daysPastDue: number;
  priority: RecoveryPriority;
  channel: 'Email' | 'WhatsApp Draft';
  recommendedAction: string;
  subject: string;
  draftMessage: string;
  guardrailVerdict: GuardrailVerdict;
  guardrailFailedRules: string[];
  requiresApproval: boolean;
  autoExecuted: boolean;
  decision: RecoveryDecision;
  decisionNote?: string;
}

export interface RecoveryStepReceipt {
  stepId: string;
  label: string;
  sequence: number;
  status: RecoveryStepStatus;
  idempotencyKey?: string;
  summary: string;
  error?: string;
  updatedAt?: string;
}

export interface RecoveryReport {
  generatedAt: string;
  referenceDate: string;
  totalUnpaidInvoices: number;
  totalOutstandingAmount: number;
  overdueCount: number;
  overdueAmount: number;
  criticalCount: number;
  approvedActionsCount: number;
  rejectedActionsCount: number;
  pendingActionsCount: number;
  messagesAutoSent: number;
  paymentsProcessed: number;
  agingBuckets: RecoveryAgingBucket[];
  summary: string;
  recommendedNextSteps: string[];
}

export interface RecoveryRunView {
  runId: string;
  agentId: string;
  agentName: string;
  taskId: string;
  epochId: string;
  status: RecoveryRunStatus;
  phase: string;
  referenceDate: string;
  sourceLabel: string;
  createdAt: string;
  updatedAt: string;
  startedAt?: string;
  endedAt?: string;
  error?: string;
  waitForApproval: boolean;
  storageLabel: string;
  storageEphemeral: boolean;
  guardrailEngine: 'local-rubric';
  runtimeFramework: string;
  omegaSummary: Record<string, unknown>;
  lastEpochStats?: {
    replayed: number;
    executed: number;
    journaled: number;
    total: number;
  } | null;
  recoveryPlan: {
    decision: string;
    recoveryStatus: string;
    nextStepId?: string;
    completedStepIds: string[];
    pendingStepIds: string[];
    failedStepIds: string[];
    reasons: string[];
  };
  checkpoints: Array<{
    id: string;
    status: RecoveryRunStatus;
    reason: string;
    createdAt: string;
  }>;
  steps: RecoveryStepReceipt[];
  prioritizedInvoices: RecoveryInvoiceItem[];
  agingBuckets: RecoveryAgingBucket[];
  followUpActions: RecoveryFollowUpAction[];
  report: RecoveryReport | null;
  counts: {
    totalSteps: number;
    completedSteps: number;
    failedSteps: number;
    unpaidCount: number;
    overdueCount: number;
    totalOutstanding: number;
    overdueAmount: number;
  };
}

export interface RecoveryStatusResponse {
  omegaAvailable: boolean;
  omegaCoreVersion: string;
  omegaSdkVersion: string;
  agentId: string;
  agentName: string;
  storageLabel: string;
  storageEphemeral: boolean;
  runCount: number;
  guardrailNote: string;
  futureAgiGuardrailMode: 'cloud' | 'local-fallback';
}
