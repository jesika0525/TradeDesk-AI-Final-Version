import path from 'path';
import crypto from 'crypto';
import {
  DurableRunClaimError,
  DurableRunController,
  FileDurableRunStore,
  FileOmegaDurableTaskJournalStore,
  OmegaRuntime,
  ProviderRegistry,
  ToolRegistry,
  checkpointDurableRunRecord,
  createDurableRunRecord,
  filterOmegaDurableTaskJournalRecords,
  mergeOmegaDurableTaskJournalRecord,
  normalizeOmegaDurableTaskJournalRecord,
  omegaDurableTaskJournalRecordToJson,
  patchDurableRunRecord,
  planOmegaDurableTaskRecovery,
  runOmegaDurableTaskEpoch,
  summarizeDurableRun,
  type DurableRunCheckpoint,
  type DurableRunClaimResult,
  type DurableRunCreate,
  type DurableRunPatch,
  type DurableRunRecord,
  type DurableRunStatus,
  type DurableRunStore,
  type JsonObject,
  type JsonValue,
  type ModelProvider,
  type ModelResponse,
  type OmegaDurableTaskEpochReceipt,
  type OmegaDurableTaskJournalFilter,
  type OmegaDurableTaskJournalRecord,
  type OmegaDurableTaskJournalRecordInput,
  type OmegaDurableTaskJournalStore,
  type OmegaDurableTaskRecoveryPlan,
  type OmegaDurableTaskStepDefinition,
} from '@future-agi/omega-core';
import { agent, tool } from '@future-agi/omega-sdk';
import {
  DEFAULT_GUARDRAIL_POLICY,
  evaluateGuardrails,
} from '../src/utils/futureAgiGuardrails.js';
import type {
  RecoveryAgingBucket,
  RecoveryDecision,
  RecoveryFollowUpAction,
  RecoveryInvoiceItem,
  RecoveryPriority,
  RecoveryReport,
  RecoveryRunView,
  RecoveryStepReceipt,
  RecoveryStepStatus,
  Transaction,
} from '../src/types.js';

export const OMEGA_RECOVERY_AGENT_ID = 'tradedesk-invoice-recovery-agent';
export const OMEGA_RECOVERY_PROVIDER_ID = 'tradedesk-omega-deterministic';
export const OMEGA_RECOVERY_TASK_PREFIX = 'invoice-recovery';
export const RECOVERY_STEP_IDS = [
  'retrieve_unpaid_invoices',
  'analyze_due_dates',
  'identify_overdue',
  'prioritize_tasks',
  'prepare_followup_actions',
  'apply_human_decisions',
  'generate_activity_report',
] as const;

export type RecoveryStepId = (typeof RECOVERY_STEP_IDS)[number];

const PREPARE_STEP_IDS = RECOVERY_STEP_IDS.slice(0, 5) as readonly RecoveryStepId[];
const ALL_STEP_IDS = RECOVERY_STEP_IDS as readonly RecoveryStepId[];

const STEP_LABELS: Record<RecoveryStepId, string> = {
  retrieve_unpaid_invoices: 'Retrieve unpaid invoices',
  analyze_due_dates: 'Analyze due dates & aging',
  identify_overdue: 'Identify overdue invoices',
  prioritize_tasks: 'Prioritize collection tasks',
  prepare_followup_actions: 'Prepare follow-up drafts (guardrail screened)',
  apply_human_decisions: 'Apply human approval decisions',
  generate_activity_report: 'Generate final activity report',
};

export interface RecoveryStorageConfig {
  readonly baseDir: string;
  readonly ephemeral: boolean;
  readonly storageLabel: string;
}

export function resolveDefaultRecoveryStorage(): RecoveryStorageConfig {
  const customDir = process.env.OMEGA_RUNS_DIR?.trim();
  if (customDir) {
    return {
      baseDir: path.resolve(customDir),
      ephemeral: Boolean(process.env.VERCEL),
      storageLabel: process.env.VERCEL
        ? 'Custom directory (Vercel serverless filesystem is ephemeral)'
        : 'Custom file-backed Omega store',
    };
  }
  if (process.env.VERCEL) {
    return {
      baseDir: path.join('/tmp', 'tradedesk-omega-runs'),
      ephemeral: true,
      storageLabel: '/tmp ephemeral serverless file store (resets on cold starts)',
    };
  }
  return {
    baseDir: path.resolve(process.cwd(), '.omega-runs'),
    ephemeral: false,
    storageLabel: 'Local file-backed Omega store (.omega-runs/)',
  };
}

export interface RecoveryInvoiceInput {
  readonly id: string;
  readonly reference: string;
  readonly type: 'Income' | 'Expense';
  readonly category: string;
  readonly counterparty: string;
  readonly amount: number;
  readonly status: 'Paid' | 'Pending' | 'Overdue';
  readonly date: string;
  readonly dueDate?: string;
  readonly notes?: string;
}

export interface RecoveryRunMetadata extends JsonObject {
  taskId: string;
  epochId: string;
  referenceDate: string;
  waitForApproval: boolean;
  interruptAfterStep: string | null;
  invoices: JsonValue[];
  phase: 'prepare' | 'awaiting_approval' | 'finalize' | 'completed' | 'interrupted' | 'failed';
  humanDecisions: Record<string, RecoveryDecision> | null;
  humanNote: string | null;
  guardrailEngine: 'local-rubric';
  lastEpochReceipt: JsonObject | null;
  lastErrorStepId: string | null;
  sourceLabel: string;
}

export interface RecoveryAgentHooks {
  onStepExecuted?: (stepId: RecoveryStepId, epochId: string) => void | Promise<void>;
  failAtStep?: RecoveryStepId;
  failErrorMessage?: string;
}

export interface RecoveryServiceOptions {
  runStore?: DurableRunStore;
  journalStore?: OmegaDurableTaskJournalStore;
  baseDir?: string;
  ephemeral?: boolean;
  storageLabel?: string;
  hooks?: RecoveryAgentHooks;
}

export interface StartRecoveryRunInput {
  transactions: readonly Transaction[] | readonly RecoveryInvoiceInput[];
  referenceDate?: string;
  waitForApproval?: boolean;
  interruptAfterStep?: RecoveryStepId;
  sourceLabel?: string;
}

export interface ApproveRecoveryRunInput {
  decisions: Record<string, RecoveryDecision>;
  note?: string;
}

const VALID_RUN_ID_PATTERN = /^[a-zA-Z0-9_-]{3,120}$/;

export function isValidRecoveryRunId(runId: string): boolean {
  return VALID_RUN_ID_PATTERN.test(runId);
}

function roundInr(value: number): number {
  return Math.round(value * 100) / 100;
}

function parseIsoDay(value: string | undefined, fallback: string): Date {
  const candidate = value && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : fallback;
  const parsed = new Date(`${candidate}T00:00:00.000Z`);
  return Number.isNaN(parsed.getTime()) ? new Date(`${fallback}T00:00:00.000Z`) : parsed;
}

function diffDays(later: Date, earlier: Date): number {
  return Math.round((later.getTime() - earlier.getTime()) / (24 * 60 * 60 * 1000));
}

function formatInrPlain(amount: number): string {
  return `₹${Math.round(amount).toLocaleString('en-IN')}`;
}

function normalizeInvoice(tx: Transaction | RecoveryInvoiceInput): JsonObject {
  return {
    id: tx.id,
    reference: tx.reference,
    type: tx.type,
    category: tx.category,
    counterparty: tx.counterparty,
    amount: roundInr(Number(tx.amount)),
    status: tx.status,
    date: tx.date,
    dueDate: tx.dueDate ?? null,
    notes: tx.notes ?? null,
  };
}

function computePriority(invoice: {
  isOverdue: boolean;
  daysPastDue: number;
  amount: number;
}): { priority: RecoveryPriority; score: number; reason: string } {
  if (!invoice.isOverdue) {
    const score = Math.min(39, Math.round(invoice.amount / 1000) + 10);
    return {
      priority: invoice.amount >= 15000 ? 'Medium' : 'Low',
      score,
      reason: 'Upcoming due date — courtesy reminder recommended before due date.',
    };
  }
  const ageWeight = Math.min(50, invoice.daysPastDue * 2);
  const amountWeight = Math.min(40, Math.round(invoice.amount / 500));
  const score = Math.min(100, 15 + ageWeight + amountWeight);
  if (invoice.daysPastDue >= 21 || (invoice.daysPastDue >= 10 && invoice.amount >= 10000)) {
    return {
      priority: 'Critical',
      score,
      reason: `${invoice.daysPastDue} days overdue with ${formatInrPlain(invoice.amount)} outstanding.`,
    };
  }
  if (invoice.daysPastDue >= 7 || invoice.amount >= 4000) {
    return {
      priority: 'High',
      score,
      reason: `${invoice.daysPastDue} days past due; escalate politely for settlement timeline.`,
    };
  }
  return {
    priority: 'Medium',
    score,
    reason: `${invoice.daysPastDue} day(s) past due; gentle reminder draft recommended.`,
  };
}

function buildDraftMessage(invoice: RecoveryInvoiceItem, priority: RecoveryPriority): {
  subject: string;
  draftMessage: string;
  channel: RecoveryFollowUpAction['channel'];
  recommendedAction: string;
} {
  const amt = formatInrPlain(invoice.amount);
  const dueText = invoice.dueDate ?? 'the agreed due date';
  if (priority === 'Critical') {
    return {
      subject: `Urgent payment follow-up: Invoice ${invoice.reference} (${amt})`,
      channel: 'Email',
      recommendedAction: 'Send formal reminder draft & request settlement date',
      draftMessage: `Hello ${invoice.counterparty} team, invoice ${invoice.reference} for ${amt} (due ${dueText}) is now ${invoice.daysPastDue} days overdue. Please share your expected payment date or reply if you need the invoice PDF resent so we can keep your account current.`,
    };
  }
  if (priority === 'High' || invoice.isOverdue) {
    return {
      subject: `Reminder: Invoice ${invoice.reference} due ${dueText} (${amt})`,
      channel: 'Email',
      recommendedAction: 'Send polite overdue reminder draft',
      draftMessage: `Hello ${invoice.counterparty}, this is a quick reminder that invoice ${invoice.reference} for ${amt} was due on ${dueText} (${invoice.daysPastDue} days past due). Could you confirm when payment is scheduled?`,
    };
  }
  return {
    subject: `Upcoming invoice notice: ${invoice.reference} (${amt})`,
    channel: 'WhatsApp Draft',
    recommendedAction: 'Send courtesy reminder ahead of due date',
    draftMessage: `Hi ${invoice.counterparty}, friendly heads-up that invoice ${invoice.reference} for ${amt} is coming up on ${dueText}. Thank you for your continued business.`,
  };
}

function buildAgingBuckets(items: readonly RecoveryInvoiceItem[]): RecoveryAgingBucket[] {
  const buckets: RecoveryAgingBucket[] = [
    { label: 'Current / Upcoming', count: 0, amount: 0 },
    { label: '1–7 days overdue', count: 0, amount: 0 },
    { label: '8–30 days overdue', count: 0, amount: 0 },
    { label: '30+ days overdue', count: 0, amount: 0 },
  ];
  for (const item of items) {
    const idx =
      !item.isOverdue || item.daysPastDue <= 0
        ? 0
        : item.daysPastDue <= 7
          ? 1
          : item.daysPastDue <= 30
            ? 2
            : 3;
    buckets[idx] = {
      ...buckets[idx],
      count: buckets[idx].count + 1,
      amount: roundInr(buckets[idx].amount + item.amount),
    };
  }
  return buckets;
}

class InterruptionRequestedError extends Error {
  readonly stepId: RecoveryStepId;
  constructor(stepId: RecoveryStepId) {
    super(`Controlled interruption requested after step "${stepId}". Completed steps are persisted for recovery.`);
    this.name = 'InterruptionRequestedError';
    this.stepId = stepId;
  }
}

class ApprovalRequiredError extends Error {
  readonly pendingCount: number;
  constructor(pendingCount: number) {
    super(`Human approval required before finalizing ${pendingCount} recommended follow-up action(s).`);
    this.name = 'ApprovalRequiredError';
    this.pendingCount = pendingCount;
  }
}

function createOmegaRecoveryAgentDefinition() {
  const retrieveInvoicesTool = tool({
    name: 'retrieve_unpaid_invoices',
    description: 'Reads unpaid Income invoices (Pending or Overdue) from the TradeDesk ledger snapshot.',
    annotations: {
      title: 'Retrieve Unpaid Invoices',
      readOnly: true,
      idempotent: true,
      risk: 'low',
    },
    inputSchema: { referenceDate: 'string' },
    execute: async () => ({ status: 'bound_to_durable_epoch' }),
  });

  const prepareFollowUpTool = tool({
    name: 'queue_followup_draft',
    description: 'Queues a draft invoice reminder for human approval. Never sends external messages or processes payments.',
    annotations: {
      title: 'Queue Follow-Up Draft',
      readOnly: false,
      idempotent: true,
      risk: 'medium',
      approval: {
        mode: 'always',
        reason: 'Human approval is required before acting on any customer follow-up draft.',
      },
    },
    inputSchema: { invoiceRef: 'string', priority: 'string' },
    execute: async ({ invoiceRef, priority }) => ({
      invoiceRef: String(invoiceRef),
      priority: String(priority),
      executionMode: 'draft_only_no_auto_send',
    }),
  });

  return agent({
    id: OMEGA_RECOVERY_AGENT_ID,
    name: 'TradeDesk Invoice Recovery Agent',
    version: '1.0.0',
    description:
      'Durable Future AGI Omega agent that analyzes unpaid INR invoices, prioritizes overdue collections, drafts guarded follow-up actions, pauses for human approval, and emits a recovery report.',
    instructions:
      'Analyze unpaid invoices deterministically, journal every step for crash-safe replay, never send messages or process payments without explicit human approval, and produce an auditable recovery activity report.',
    model: OMEGA_RECOVERY_PROVIDER_ID,
    tools: [retrieveInvoicesTool, prepareFollowUpTool],
  });
}

function buildSteps(params: {
  invoices: JsonObject[];
  referenceDate: string;
  includeFinalizeSteps: boolean;
  humanDecisions: Record<string, RecoveryDecision> | null;
  humanNote: string | null;
  interruptAfterStep: RecoveryStepId | null;
  allowInterrupt: boolean;
  hooks?: RecoveryAgentHooks;
  epochId: string;
}): OmegaDurableTaskStepDefinition[] {
  const {
    invoices,
    referenceDate,
    includeFinalizeSteps,
    humanDecisions,
    humanNote,
    interruptAfterStep,
    allowInterrupt,
    hooks,
    epochId,
  } = params;

  const refDay = parseIsoDay(referenceDate, referenceDate);

  const checkFailureAndHook = async (stepId: RecoveryStepId) => {
    if (hooks?.failAtStep === stepId) {
      throw new Error(
        hooks.failErrorMessage || `Simulated failure at step "${stepId}".`
      );
    }
    if (hooks?.onStepExecuted) {
      await hooks.onStepExecuted(stepId, epochId);
    }
  };

  const baseSteps: OmegaDurableTaskStepDefinition[] = [
    {
      stepId: 'retrieve_unpaid_invoices',
      stepKind: 'activity',
      input: { referenceDate, sourceCount: invoices.length },
      handler: async () => {
        await checkFailureAndHook('retrieve_unpaid_invoices');
        const unpaid = invoices.filter(
          (tx) =>
            tx.type === 'Income' &&
            (tx.status === 'Pending' || tx.status === 'Overdue')
        );
        return {
          result: unpaid as unknown as JsonValue,
          metadata: { stepLabel: STEP_LABELS.retrieve_unpaid_invoices, count: unpaid.length },
        };
      },
    },
    {
      stepId: 'analyze_due_dates',
      stepKind: 'activity',
      input: { referenceDate },
      handler: async ({ priorResults }) => {
        await checkFailureAndHook('analyze_due_dates');
        const unpaid = (priorResults.retrieve_unpaid_invoices as unknown as JsonObject[]) ?? [];
        const analyzed: RecoveryInvoiceItem[] = unpaid.map((tx) => {
          const dueRaw = typeof tx.dueDate === 'string' && tx.dueDate ? tx.dueDate : undefined;
          const dateRaw = typeof tx.date === 'string' ? tx.date : referenceDate;
          const effectiveDue = dueRaw ? parseIsoDay(dueRaw, referenceDate) : parseIsoDay(dateRaw, referenceDate);
          const daysPastDue = dueRaw ? diffDays(refDay, effectiveDue) : tx.status === 'Overdue' ? Math.max(1, diffDays(refDay, effectiveDue)) : 0;
          const isOverdue = tx.status === 'Overdue' || daysPastDue > 0;
          const priorityInfo = computePriority({
            isOverdue,
            daysPastDue: Math.max(0, daysPastDue),
            amount: Number(tx.amount) || 0,
          });
          return {
            id: String(tx.id),
            reference: String(tx.reference),
            counterparty: String(tx.counterparty),
            category: String(tx.category),
            amount: roundInr(Number(tx.amount) || 0),
            status: (tx.status === 'Overdue' ? 'Overdue' : 'Pending') as 'Pending' | 'Overdue',
            date: String(tx.date),
            dueDate: dueRaw,
            notes: typeof tx.notes === 'string' ? tx.notes : undefined,
            daysPastDue: Math.max(0, daysPastDue),
            isOverdue,
            priority: priorityInfo.priority,
            priorityScore: priorityInfo.score,
            priorityReason: priorityInfo.reason,
          };
        });
        const totalOutstanding = roundInr(analyzed.reduce((sum, i) => sum + i.amount, 0));
        const agingBuckets = buildAgingBuckets(analyzed);
        return {
          result: {
            items: analyzed as unknown as JsonValue,
            totalOutstanding,
            agingBuckets: agingBuckets as unknown as JsonValue,
          } as JsonObject,
          metadata: { stepLabel: STEP_LABELS.analyze_due_dates, totalOutstanding },
        };
      },
    },
    {
      stepId: 'identify_overdue',
      stepKind: 'activity',
      input: { referenceDate },
      handler: async ({ priorResults }) => {
        await checkFailureAndHook('identify_overdue');
        const analysis = (priorResults.analyze_due_dates as JsonObject) ?? {};
        const items = (analysis.items as unknown as RecoveryInvoiceItem[]) ?? [];
        const overdueItems = items.filter((item) => item.isOverdue);
        const overdueAmount = roundInr(overdueItems.reduce((sum, i) => sum + i.amount, 0));
        return {
          result: {
            overdueItems: overdueItems as unknown as JsonValue,
            overdueCount: overdueItems.length,
            overdueAmount,
          } as JsonObject,
          metadata: { stepLabel: STEP_LABELS.identify_overdue, overdueCount: overdueItems.length },
        };
      },
    },
    {
      stepId: 'prioritize_tasks',
      stepKind: 'activity',
      input: { strategy: 'severity_days_amount_v1' },
      handler: async ({ priorResults }) => {
        await checkFailureAndHook('prioritize_tasks');
        const analysis = (priorResults.analyze_due_dates as JsonObject) ?? {};
        const items = [...((analysis.items as unknown as RecoveryInvoiceItem[]) ?? [])];
        items.sort((a, b) => {
          if (b.priorityScore !== a.priorityScore) return b.priorityScore - a.priorityScore;
          if (b.daysPastDue !== a.daysPastDue) return b.daysPastDue - a.daysPastDue;
          return b.amount - a.amount;
        });
        return {
          result: items as unknown as JsonValue,
          metadata: { stepLabel: STEP_LABELS.prioritize_tasks, rankedCount: items.length },
        };
      },
    },
    {
      stepId: 'prepare_followup_actions',
      stepKind: 'activity',
      input: { guardrailEngine: 'local-rubric', autoExecute: false },
      handler: async ({ priorResults }) => {
        await checkFailureAndHook('prepare_followup_actions');
        const prioritized = (priorResults.prioritize_tasks as unknown as RecoveryInvoiceItem[]) ?? [];
        const knownNumbers = prioritized.map((i) => i.amount);
        const actions: RecoveryFollowUpAction[] = prioritized.map((item) => {
          const draft = buildDraftMessage(item, item.priority);
          const guardrail = evaluateGuardrails({
            text: draft.draftMessage,
            policy: DEFAULT_GUARDRAIL_POLICY,
            knownNumbers,
            stage: 'output',
          });
          return {
            id: `act-${item.id}`,
            invoiceId: item.id,
            invoiceRef: item.reference,
            counterparty: item.counterparty,
            amount: item.amount,
            daysPastDue: item.daysPastDue,
            priority: item.priority,
            channel: draft.channel,
            recommendedAction: draft.recommendedAction,
            subject: draft.subject,
            draftMessage: guardrail.redactedText,
            guardrailVerdict: guardrail.verdict,
            guardrailFailedRules: guardrail.failedRules,
            requiresApproval: true,
            autoExecuted: false,
            decision: 'pending',
          };
        });
        return {
          result: actions as unknown as JsonValue,
          metadata: { stepLabel: STEP_LABELS.prepare_followup_actions, actionCount: actions.length },
        };
      },
    },
  ];

  if (allowInterrupt && interruptAfterStep) {
    const cutIdx = baseSteps.findIndex((s) => s.stepId === interruptAfterStep);
    if (cutIdx >= 0 && cutIdx < baseSteps.length - 1) {
      return baseSteps.slice(0, cutIdx + 1);
    }
  }

  if (!includeFinalizeSteps) {
    return baseSteps;
  }

  const normalizedDecisions = humanDecisions ?? {};
  const finalizeSteps: OmegaDurableTaskStepDefinition[] = [
    {
      stepId: 'apply_human_decisions',
      stepKind: 'activity',
      input: {
        decisionCount: Object.keys(normalizedDecisions).length,
        decisions: normalizedDecisions as unknown as JsonValue,
        humanNote: humanNote ?? null,
      },
      handler: async ({ priorResults }) => {
        await checkFailureAndHook('apply_human_decisions');
        const drafts = (priorResults.prepare_followup_actions as unknown as RecoveryFollowUpAction[]) ?? [];
        const decided: RecoveryFollowUpAction[] = drafts.map((action) => {
          const decision: RecoveryDecision =
            normalizedDecisions[action.id] === 'approved'
              ? 'approved'
              : normalizedDecisions[action.id] === 'rejected'
                ? 'rejected'
                : 'rejected';
          return {
            ...action,
            decision,
            decisionNote:
              decision === 'approved'
                ? humanNote?.trim() || 'Approved by human operator for manual send (not auto-sent).'
                : humanNote?.trim() || 'Held / rejected by human operator.',
            autoExecuted: false,
          };
        });
        const approvedCount = decided.filter((a) => a.decision === 'approved').length;
        const rejectedCount = decided.filter((a) => a.decision === 'rejected').length;
        return {
          result: {
            actions: decided as unknown as JsonValue,
            approvedCount,
            rejectedCount,
            messagesAutoSent: 0,
            paymentsProcessed: 0,
          } as JsonObject,
          metadata: {
            stepLabel: STEP_LABELS.apply_human_decisions,
            approvedCount,
            rejectedCount,
          },
        };
      },
    },
    {
      stepId: 'generate_activity_report',
      stepKind: 'activity',
      input: { reportVersion: '1.0', referenceDate },
      handler: async ({ priorResults }) => {
        await checkFailureAndHook('generate_activity_report');
        const analysis = (priorResults.analyze_due_dates as JsonObject) ?? {};
        const overdue = (priorResults.identify_overdue as JsonObject) ?? {};
        const applied = (priorResults.apply_human_decisions as JsonObject) ?? {};
        const actions = (applied.actions as unknown as RecoveryFollowUpAction[]) ?? [];
        const agingBuckets = (analysis.agingBuckets as unknown as RecoveryAgingBucket[]) ?? [];
        const prioritized = (priorResults.prioritize_tasks as unknown as RecoveryInvoiceItem[]) ?? [];

        const approved = actions.filter((a) => a.decision === 'approved');
        const rejected = actions.filter((a) => a.decision === 'rejected');
        const pending = actions.filter((a) => a.decision === 'pending');

        const summaryLines = [
          `Reviewed ${prioritized.length} unpaid invoice(s) totaling ${formatInrPlain(Number(analysis.totalOutstanding) || 0)}.`,
          `${Number(overdue.overdueCount) || 0} invoice(s) are overdue (${formatInrPlain(Number(overdue.overdueAmount) || 0)}).`,
          `${approved.length} follow-up draft(s) approved for manual send, ${rejected.length} rejected, ${pending.length} pending.`,
          'No customer messages were sent automatically and no payments were processed.',
        ];

        const report: RecoveryReport = {
          generatedAt: new Date().toISOString(),
          referenceDate,
          totalUnpaidInvoices: prioritized.length,
          totalOutstandingAmount: roundInr(Number(analysis.totalOutstanding) || 0),
          overdueCount: Number(overdue.overdueCount) || 0,
          overdueAmount: roundInr(Number(overdue.overdueAmount) || 0),
          criticalCount: prioritized.filter((i) => i.priority === 'Critical').length,
          approvedActionsCount: approved.length,
          rejectedActionsCount: rejected.length,
          pendingActionsCount: pending.length,
          messagesAutoSent: 0,
          paymentsProcessed: 0,
          agingBuckets,
          summary: summaryLines.join(' '),
          recommendedNextSteps: approved.slice(0, 5).map(
            (a) => `Manually send ${a.channel.toLowerCase()} for ${a.invoiceRef} (${a.counterparty}, ${formatInrPlain(a.amount)}).`
          ),
        };
        return {
          result: report as unknown as JsonValue,
          metadata: { stepLabel: STEP_LABELS.generate_activity_report },
        };
      },
    },
  ];

  return [...baseSteps, ...finalizeSteps];
}

function getMetadata(record: DurableRunRecord): RecoveryRunMetadata {
  const raw = (record.metadata ?? {}) as Partial<RecoveryRunMetadata>;
  return {
    taskId: typeof raw.taskId === 'string' ? raw.taskId : `${OMEGA_RECOVERY_TASK_PREFIX}-${record.id}`,
    epochId: typeof raw.epochId === 'string' ? raw.epochId : `epoch-${record.id}`,
    referenceDate:
      typeof raw.referenceDate === 'string'
        ? raw.referenceDate
        : new Date().toISOString().slice(0, 10),
    waitForApproval: raw.waitForApproval !== false,
    interruptAfterStep:
      typeof raw.interruptAfterStep === 'string' ? raw.interruptAfterStep : null,
    invoices: Array.isArray(raw.invoices) ? raw.invoices : [],
    phase:
      raw.phase === 'awaiting_approval' ||
      raw.phase === 'finalize' ||
      raw.phase === 'completed' ||
      raw.phase === 'interrupted' ||
      raw.phase === 'failed'
        ? raw.phase
        : 'prepare',
    humanDecisions:
      raw.humanDecisions && typeof raw.humanDecisions === 'object'
        ? (raw.humanDecisions as Record<string, RecoveryDecision>)
        : null,
    humanNote: typeof raw.humanNote === 'string' ? raw.humanNote : null,
    guardrailEngine: 'local-rubric',
    lastEpochReceipt:
      raw.lastEpochReceipt && typeof raw.lastEpochReceipt === 'object'
        ? (raw.lastEpochReceipt as JsonObject)
        : null,
    lastErrorStepId: typeof raw.lastErrorStepId === 'string' ? raw.lastErrorStepId : null,
    sourceLabel: typeof raw.sourceLabel === 'string' ? raw.sourceLabel : 'TradeDesk Ledger',
  };
}

export class InvoiceRecoveryService {
  readonly storage: RecoveryStorageConfig;
  private readonly runStore: DurableRunStore;
  private readonly journalStore: OmegaDurableTaskJournalStore;
  private readonly agentDef = createOmegaRecoveryAgentDefinition();
  private readonly hooks?: RecoveryAgentHooks;

  constructor(options: RecoveryServiceOptions = {}) {
    const defaults = resolveDefaultRecoveryStorage();
    const baseDir = options.baseDir ?? defaults.baseDir;
    this.storage = {
      baseDir,
      ephemeral: options.ephemeral ?? defaults.ephemeral,
      storageLabel: options.storageLabel ?? defaults.storageLabel,
    };
    this.runStore =
      options.runStore ?? new FileDurableRunStore(path.join(baseDir, 'durable-runs.json'));
    this.journalStore =
      options.journalStore ??
      new FileOmegaDurableTaskJournalStore(path.join(baseDir, 'task-journal.jsonl'));
    this.hooks = options.hooks;
  }

  private createController(): DurableRunController {
    const providers = new ProviderRegistry();
    const self = this;

    const deterministicProvider: ModelProvider = {
      id: OMEGA_RECOVERY_PROVIDER_ID,
      supports: ['text'],
      billing: 'free',
      billingSource: 'caller',
      async generate(request): Promise<ModelResponse> {
        const meta = (request.metadata ?? {}) as Record<string, unknown>;
        const taskId = String(meta.taskId ?? '');
        const epochId = String(meta.epochId ?? '');
        const referenceDate = String(meta.referenceDate ?? new Date().toISOString().slice(0, 10));
        const waitForApproval = meta.waitForApproval !== false;
        const interruptAfterStep =
          typeof meta.interruptAfterStep === 'string' &&
          RECOVERY_STEP_IDS.includes(meta.interruptAfterStep as RecoveryStepId)
            ? (meta.interruptAfterStep as RecoveryStepId)
            : null;
        const allowInterrupt = meta.allowInterrupt === true;
        const phase = meta.phase === 'finalize' ? 'finalize' : 'prepare';
        const invoices = Array.isArray(meta.invoices) ? (meta.invoices as JsonObject[]) : [];
        const humanDecisions =
          meta.humanDecisions && typeof meta.humanDecisions === 'object'
            ? (meta.humanDecisions as Record<string, RecoveryDecision>)
            : null;
        const humanNote = typeof meta.humanNote === 'string' ? meta.humanNote : null;

        const includeFinalizeSteps = phase === 'finalize' || (!waitForApproval && !allowInterrupt);

        const steps = buildSteps({
          invoices,
          referenceDate,
          includeFinalizeSteps,
          humanDecisions,
          humanNote,
          interruptAfterStep,
          allowInterrupt,
          hooks: self.hooks,
          epochId,
        });

        const receipt: OmegaDurableTaskEpochReceipt = await runOmegaDurableTaskEpoch({
          taskId,
          epochId,
          steps,
          journal: self.journalStore,
          metadata: {
            agentId: OMEGA_RECOVERY_AGENT_ID,
            phase,
            guardrailEngine: 'local-rubric',
          },
        });

        const epochStats = {
          replayed: receipt.counts.replayed,
          executed: Math.max(0, receipt.counts.succeeded - receipt.counts.replayed),
          journaled: receipt.counts.journaled,
          total: receipt.counts.total,
        };

        // Persist exact Omega epoch replay stats on the durable run record metadata
        const runId = typeof meta.runId === 'string' ? meta.runId : '';
        if (runId) {
          const current = await self.runStore.get(runId);
          if (current) {
            await self.runStore.update(runId, {
              metadata: {
                ...(current.metadata ?? {}),
                lastEpochReceipt: epochStats as unknown as JsonObject,
              },
            });
          }
        }

        if (receipt.status === 'failed') {
          const failedStep = receipt.steps.find((s) => s.status === 'failed');
          const errMsg = failedStep?.error ?? receipt.summary;
          const failureErr = new Error(errMsg);
          (failureErr as Error & { failedStepId?: string }).failedStepId = failedStep?.stepId;
          throw failureErr;
        }

        // Clean boundary interruption: completed steps are journaled as `succeeded`,
        // remaining steps were never started/failed so replay resumes seamlessly!
        if (
          allowInterrupt &&
          interruptAfterStep &&
          steps.length < PREPARE_STEP_IDS.length
        ) {
          throw new InterruptionRequestedError(interruptAfterStep);
        }

        // If prepare pass completed and approval gate is active, park for human input.
        const actionStep = receipt.steps.find((s) => s.stepId === 'prepare_followup_actions');
        const preparedActions = Array.isArray(actionStep?.result)
          ? (actionStep.result as unknown as RecoveryFollowUpAction[])
          : [];

        if (!includeFinalizeSteps && waitForApproval && preparedActions.length > 0) {
          throw new ApprovalRequiredError(preparedActions.length);
        }

        const reportStep = receipt.steps.find((s) => s.stepId === 'generate_activity_report');
        const report = reportStep?.result as unknown as RecoveryReport | undefined;

        return {
          content: report?.summary ?? receipt.summary,
          usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
          metadata: {
            omegaEpochStatus: receipt.status,
            replayedSteps: epochStats.replayed,
            executedSteps: epochStats.executed,
            journaledSteps: epochStats.journaled,
          },
        };
      },
    };

    providers.register(deterministicProvider);
    const tools = new ToolRegistry();
    for (const toolDef of this.agentDef.tools) {
      tools.register(toolDef);
    }
    const runtime = new OmegaRuntime({ providers, tools });
    return new DurableRunController({
      runtime,
      store: this.runStore,
    });
  }

  private async dispatchRunSafely(
    controller: DurableRunController,
    runId: string,
    phase: 'prepare' | 'finalize',
    allowInterrupt: boolean
  ): Promise<DurableRunRecord> {
    const existing = await this.runStore.get(runId);
    if (!existing) {
      throw new Error(`Recovery run "${runId}" not found.`);
    }
    const meta = getMetadata(existing);

    // Update input metadata so our Omega deterministic provider reads the exact run context
    await this.runStore.update(runId, {
      input: {
        input:
          phase === 'finalize'
            ? `Finalize invoice recovery report for ${meta.referenceDate}`
            : `Run invoice recovery analysis for ${meta.referenceDate}`,
        metadata: {
          runId,
          taskId: meta.taskId,
          epochId: meta.epochId,
          referenceDate: meta.referenceDate,
          waitForApproval: meta.waitForApproval,
          interruptAfterStep: meta.interruptAfterStep,
          allowInterrupt,
          phase,
          invoices: meta.invoices,
          humanDecisions: meta.humanDecisions,
          humanNote: meta.humanNote,
        },
      },
      metadata: {
        ...meta,
        phase,
      },
    });

    const dispatched = await controller.dispatch(runId, {
      workerId: 'tradedesk-omega-worker',
    });

    // DurableRunController records thrown errors as `failed`. Reclassify expected
    // control-flow pauses (controlled interruption or human-approval gate) into
    // Omega's genuine `paused` / `waiting_for_input` durable states with checkpoints!
    if (dispatched.status === 'failed' && dispatched.error) {
      // Reload latest metadata so lastEpochReceipt captured during execution isn't overwritten
      const latestAfter = (await this.runStore.get(runId)) ?? dispatched;
      const latestMeta = getMetadata(latestAfter);

      if (dispatched.error.includes('Controlled interruption requested')) {
        const match = dispatched.error.match(/after step "([^"]+)"/);
        const stepId = match?.[1] ?? latestMeta.interruptAfterStep ?? 'retrieve_unpaid_invoices';
        const records = await this.journalStore.list({
          taskId: latestMeta.taskId,
          epochId: latestMeta.epochId,
        });
        const completedCount = records.filter((r) => r.status === 'succeeded').length;
        await this.runStore.update(runId, {
          status: 'paused',
          endedAt: undefined,
          error: undefined,
          metadata: {
            ...latestMeta,
            phase: 'interrupted',
            lastErrorStepId: null,
          },
        });
        return this.runStore.checkpoint(runId, {
          status: 'paused',
          reason: `Interrupted after step "${stepId}" (${completedCount} step(s) durably journaled). Ready to resume without repeating completed work.`,
          metadata: { interruptedAfterStep: stepId, completedSteps: completedCount },
        });
      }

      if (dispatched.error.includes('Human approval required')) {
        const records = await this.journalStore.list({
          taskId: latestMeta.taskId,
          epochId: latestMeta.epochId,
        });
        const completedCount = records.filter((r) => r.status === 'succeeded').length;
        await this.runStore.update(runId, {
          status: 'waiting_for_input',
          endedAt: undefined,
          error: undefined,
          metadata: {
            ...latestMeta,
            phase: 'awaiting_approval',
            lastErrorStepId: null,
          },
        });
        return this.runStore.checkpoint(runId, {
          status: 'waiting_for_input',
          reason: dispatched.error,
          metadata: { completedSteps: completedCount, approvalGate: 'human_required' },
        });
      }

      // Real failure: preserve failed status and identify failed step from journal
      const records = await this.journalStore.list({
        taskId: latestMeta.taskId,
        epochId: latestMeta.epochId,
      });
      const failedRecord = [...records].reverse().find((r) => r.status === 'failed');
      await this.runStore.update(runId, {
        metadata: {
          ...latestMeta,
          phase: 'failed',
          lastErrorStepId: failedRecord?.stepId ?? null,
        },
      });
      return this.runStore.checkpoint(runId, {
        status: 'failed',
        reason: `Run failed${failedRecord ? ` at step "${failedRecord.stepId}"` : ''}: ${dispatched.error}`,
        metadata: { failedStepId: failedRecord?.stepId ?? null },
      });
    }

    if (dispatched.status === 'succeeded') {
      const latestAfter = (await this.runStore.get(runId)) ?? dispatched;
      const latestMeta = getMetadata(latestAfter);
      await this.runStore.update(runId, {
        metadata: {
          ...latestMeta,
          phase: 'completed',
          lastErrorStepId: null,
        },
      });
      const stats = latestMeta.lastEpochReceipt;
      const replayed = Number(stats?.replayed) || 0;
      const executed = Number(stats?.executed) || 0;
      return this.runStore.checkpoint(runId, {
        status: 'succeeded',
        reason: `Completed invoice recovery activity report (${replayed} step(s) replayed from journal, ${executed} executed fresh; 0 messages auto-sent, 0 payments processed).`,
        metadata: { replayedSteps: replayed, executedSteps: executed },
      });
    }

    return dispatched;
  }

  async startRun(input: StartRecoveryRunInput): Promise<RecoveryRunView> {
    const controller = this.createController();
    const referenceDate =
      input.referenceDate && /^\d{4}-\d{2}-\d{2}$/.test(input.referenceDate)
        ? input.referenceDate
        : new Date().toISOString().slice(0, 10);
    const waitForApproval = input.waitForApproval !== false;
    const interruptAfterStep = input.interruptAfterStep ?? null;
    const suffix = crypto.randomBytes(4).toString('hex');
    const taskId = `${OMEGA_RECOVERY_TASK_PREFIX}-${referenceDate}-${suffix}`;
    const epochId = `epoch-${suffix}-1`;
    const normalizedInvoices = input.transactions.map(normalizeInvoice);

    const metadata: RecoveryRunMetadata = {
      taskId,
      epochId,
      referenceDate,
      waitForApproval,
      interruptAfterStep,
      invoices: normalizedInvoices,
      phase: 'prepare',
      humanDecisions: null,
      humanNote: null,
      guardrailEngine: 'local-rubric',
      lastEpochReceipt: null,
      lastErrorStepId: null,
      sourceLabel: input.sourceLabel?.trim() || 'TradeDesk Ledger',
    };

    const created = await controller.submit(
      this.agentDef.spec,
      {
        input: `Recover unpaid invoices as of ${referenceDate}`,
        metadata: metadata as unknown as JsonObject,
      },
      {
        reason: 'Submitted TradeDesk Invoice Recovery Agent durable run.',
        metadata,
      }
    );

    const updated = await this.dispatchRunSafely(
      controller,
      created.id,
      !waitForApproval && !interruptAfterStep ? 'finalize' : 'prepare',
      Boolean(interruptAfterStep)
    );

    return this.buildRunView(updated);
  }

  async resumeRun(runId: string): Promise<RecoveryRunView> {
    if (!isValidRecoveryRunId(runId)) {
      throw new Error('Invalid recovery run ID.');
    }
    const existing = await this.runStore.get(runId);
    if (!existing) {
      throw new Error(`Recovery run "${runId}" not found.`);
    }
    if (existing.status === 'succeeded') {
      return this.buildRunView(existing);
    }
    if (existing.status === 'waiting_for_input') {
      return this.buildRunView(existing);
    }
    if (existing.status === 'cancelled') {
      throw new Error(`Recovery run "${runId}" is cancelled and cannot be resumed.`);
    }

    const meta = getMetadata(existing);
    const controller = this.createController();

    // Put paused/failed run back into queued state via Omega's durable checkpoint lifecycle
    await this.runStore.update(runId, {
      status: 'queued',
      error: undefined,
      endedAt: undefined,
      metadata: {
        ...meta,
        interruptAfterStep: null,
      },
    });
    await this.runStore.checkpoint(runId, {
      status: 'queued',
      reason: 'Resuming interrupted Omega durable run; completed steps will replay from journal.',
    });

    const nextPhase = meta.humanDecisions ? 'finalize' : 'prepare';
    const updated = await this.dispatchRunSafely(controller, runId, nextPhase, false);
    return this.buildRunView(updated);
  }

  async approveRun(
    runId: string,
    input: ApproveRecoveryRunInput
  ): Promise<RecoveryRunView> {
    if (!isValidRecoveryRunId(runId)) {
      throw new Error('Invalid recovery run ID.');
    }
    const existing = await this.runStore.get(runId);
    if (!existing) {
      throw new Error(`Recovery run "${runId}" not found.`);
    }
    if (existing.status === 'succeeded') {
      return this.buildRunView(existing);
    }
    if (existing.status !== 'waiting_for_input') {
      throw new Error(
        `Recovery run "${runId}" is in status "${existing.status}" and is not awaiting human approval.`
      );
    }

    const meta = getMetadata(existing);
    const sanitizedDecisions: Record<string, RecoveryDecision> = {};
    for (const [key, value] of Object.entries(input.decisions)) {
      if (value === 'approved' || value === 'rejected' || value === 'pending') {
        sanitizedDecisions[key] = value;
      }
    }

    const controller = this.createController();
    await this.runStore.update(runId, {
      status: 'queued',
      error: undefined,
      endedAt: undefined,
      metadata: {
        ...meta,
        phase: 'finalize',
        humanDecisions: sanitizedDecisions,
        humanNote: input.note?.trim().slice(0, 400) || null,
      },
    });
    await this.runStore.checkpoint(runId, {
      status: 'queued',
      reason: 'Human approval decisions recorded; resuming durable run to finalize activity report (no auto-send/payments).',
      metadata: {
        approvedCount: Object.values(sanitizedDecisions).filter((d) => d === 'approved').length,
        rejectedCount: Object.values(sanitizedDecisions).filter((d) => d === 'rejected').length,
      },
    });

    const updated = await this.dispatchRunSafely(controller, runId, 'finalize', false);
    return this.buildRunView(updated);
  }

  async getRun(runId: string): Promise<RecoveryRunView | null> {
    if (!isValidRecoveryRunId(runId)) return null;
    const record = await this.runStore.get(runId);
    if (!record) return null;
    return this.buildRunView(record);
  }

  async listRuns(): Promise<RecoveryRunView[]> {
    const records = await this.runStore.list();
    const sorted = [...records].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return Promise.all(sorted.map((record) => this.buildRunView(record)));
  }

  private async buildRunView(record: DurableRunRecord): Promise<RecoveryRunView> {
    const meta = getMetadata(record);
    const journalRecords = await this.journalStore.list({
      taskId: meta.taskId,
      epochId: meta.epochId,
    });
    const byStep = new Map(journalRecords.map((r) => [r.stepId, r]));

    const expectedSteps = meta.waitForApproval && !meta.humanDecisions && record.status !== 'succeeded'
      ? PREPARE_STEP_IDS
      : ALL_STEP_IDS;

    const recoveryPlan: OmegaDurableTaskRecoveryPlan = await planOmegaDurableTaskRecovery({
      taskId: meta.taskId,
      epochId: meta.epochId,
      journal: this.journalStore,
      expectedStepIds: [...expectedSteps],
    });

    const retrieveRec = byStep.get('retrieve_unpaid_invoices');
    const analysisRec = byStep.get('analyze_due_dates');
    const overdueRec = byStep.get('identify_overdue');
    const prioritizeRec = byStep.get('prioritize_tasks');
    const actionsRec = byStep.get('prepare_followup_actions');
    const appliedRec = byStep.get('apply_human_decisions');
    const reportRec = byStep.get('generate_activity_report');

    const analysisObj = (analysisRec?.result ?? {}) as JsonObject;
    const overdueObj = (overdueRec?.result ?? {}) as JsonObject;
    const appliedObj = (appliedRec?.result ?? {}) as JsonObject;

    const actions: RecoveryFollowUpAction[] = Array.isArray(appliedObj.actions)
      ? (appliedObj.actions as unknown as RecoveryFollowUpAction[])
      : Array.isArray(actionsRec?.result)
        ? (actionsRec.result as unknown as RecoveryFollowUpAction[])
        : [];

    const steps: RecoveryStepReceipt[] = ALL_STEP_IDS.map((stepId, index) => {
      const rec = byStep.get(stepId);
      let status: RecoveryStepStatus = 'pending';
      if (rec?.status === 'succeeded') {
        status = 'succeeded';
      } else if (rec?.status === 'failed') {
        status = rec.error?.includes('Controlled interruption requested')
          ? 'interrupted'
          : 'failed';
      } else if (rec?.status === 'started') {
        status = 'interrupted';
      } else if (
        stepId === 'apply_human_decisions' &&
        record.status === 'waiting_for_input'
      ) {
        status = 'awaiting_approval';
      }

      let summaryText = 'Waiting to execute.';
      if (rec?.status === 'succeeded') {
        switch (stepId) {
          case 'retrieve_unpaid_invoices':
            summaryText = `Found ${Array.isArray(retrieveRec?.result) ? retrieveRec.result.length : 0} unpaid invoice(s).`;
            break;
          case 'analyze_due_dates':
            summaryText = `Outstanding total: ${formatInrPlain(Number(analysisObj.totalOutstanding) || 0)}.`;
            break;
          case 'identify_overdue':
            summaryText = `${Number(overdueObj.overdueCount) || 0} overdue (${formatInrPlain(Number(overdueObj.overdueAmount) || 0)}).`;
            break;
          case 'prioritize_tasks':
            summaryText = `Ranked ${Array.isArray(prioritizeRec?.result) ? prioritizeRec.result.length : 0} collection task(s).`;
            break;
          case 'prepare_followup_actions':
            summaryText = `Prepared ${actions.length} draft(s) — gated for human approval.`;
            break;
          case 'apply_human_decisions':
            summaryText = `Approved ${Number(appliedObj.approvedCount) || 0}, rejected ${Number(appliedObj.rejectedCount) || 0} (0 auto-sent).`;
            break;
          case 'generate_activity_report':
            summaryText = 'Final recovery activity report generated.';
            break;
        }
      } else if (status === 'interrupted') {
        summaryText = 'Interrupted at boundary. Resume to continue from journal.';
      } else if (status === 'failed') {
        summaryText = rec?.error || 'Step failed.';
      } else if (status === 'awaiting_approval') {
        summaryText = 'Paused at Omega waiting_for_input gate for human approval.';
      }

      return {
        stepId,
        label: STEP_LABELS[stepId],
        sequence: index + 1,
        status,
        idempotencyKey: rec?.idempotencyKey,
        summary: summaryText,
        error: status === 'failed' ? rec?.error : undefined,
        updatedAt: rec?.updatedAt,
      };
    });

    const summary = summarizeDurableRun(record);

    return {
      runId: record.id,
      agentId: record.agent.id,
      agentName: record.agent.name,
      taskId: meta.taskId,
      epochId: meta.epochId,
      status: record.status as DurableRunStatus,
      phase: meta.phase,
      referenceDate: meta.referenceDate,
      sourceLabel: meta.sourceLabel,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      startedAt: record.startedAt,
      endedAt: record.endedAt,
      error: record.error,
      waitForApproval: meta.waitForApproval,
      storageLabel: this.storage.storageLabel,
      storageEphemeral: this.storage.ephemeral,
      guardrailEngine: 'local-rubric',
      runtimeFramework: '@future-agi/omega-core + @future-agi/omega-sdk',
      omegaSummary: summary as Record<string, unknown>,
      lastEpochStats: meta.lastEpochReceipt
        ? {
            replayed: Number(meta.lastEpochReceipt.replayed) || 0,
            executed: Number(meta.lastEpochReceipt.executed) || 0,
            journaled: Number(meta.lastEpochReceipt.journaled) || 0,
            total: Number(meta.lastEpochReceipt.total) || 0,
          }
        : null,
      recoveryPlan: {
        decision: recoveryPlan.decision,
        recoveryStatus: recoveryPlan.recoveryStatus,
        nextStepId: recoveryPlan.nextStepId,
        completedStepIds: [...recoveryPlan.completedStepIds],
        pendingStepIds: [...recoveryPlan.pendingStepIds],
        failedStepIds: [...recoveryPlan.failedStepIds],
        reasons: [...recoveryPlan.reasons],
      },
      checkpoints: record.checkpoints.map((cp: DurableRunCheckpoint) => ({
        id: cp.id,
        status: cp.status,
        reason: cp.reason,
        createdAt: cp.createdAt,
      })),
      steps,
      prioritizedInvoices: Array.isArray(prioritizeRec?.result)
        ? (prioritizeRec.result as unknown as RecoveryInvoiceItem[])
        : [],
      agingBuckets: Array.isArray(analysisObj.agingBuckets)
        ? (analysisObj.agingBuckets as unknown as RecoveryAgingBucket[])
        : [],
      followUpActions: actions,
      report:
        reportRec?.status === 'succeeded' && reportRec.result
          ? (reportRec.result as unknown as RecoveryReport)
          : null,
      counts: {
        totalSteps: ALL_STEP_IDS.length,
        completedSteps: journalRecords.filter((r) => r.status === 'succeeded').length,
        failedSteps: journalRecords.filter(
          (r) =>
            r.status === 'failed' &&
            !r.error?.includes('Controlled interruption requested')
        ).length,
        unpaidCount: Array.isArray(retrieveRec?.result) ? retrieveRec.result.length : 0,
        overdueCount: Number(overdueObj.overdueCount) || 0,
        totalOutstanding: roundInr(Number(analysisObj.totalOutstanding) || 0),
        overdueAmount: roundInr(Number(overdueObj.overdueAmount) || 0),
      },
    };
  }
}

let sharedService: InvoiceRecoveryService | null = null;

export function getInvoiceRecoveryService(): InvoiceRecoveryService {
  if (!sharedService) {
    sharedService = new InvoiceRecoveryService();
  }
  return sharedService;
}

// =============================================================================
// Stateless Firestore-Hydrated Omega Execution
// =============================================================================
// Uses official Omega record/journal transition helpers (`createDurableRunRecord`,
// `patchDurableRunRecord`, `checkpointDurableRunRecord`,
// `normalizeOmegaDurableTaskJournalRecord`, `mergeOmegaDurableTaskJournalRecord`,
// `filterOmegaDurableTaskJournalRecords`) strictly in memory per request so zero
// files are written to `/tmp` or local disk.

export interface HydratedOmegaState {
  readonly runRecord: DurableRunRecord;
  readonly checkpoints: readonly DurableRunCheckpoint[];
  readonly journalEntries: readonly OmegaDurableTaskJournalRecord[];
}

export interface StatelessRecoveryExecuteInput {
  readonly mode: 'start' | 'resume' | 'approve';
  readonly transactions?: readonly Transaction[] | readonly RecoveryInvoiceInput[];
  readonly referenceDate?: string;
  readonly waitForApproval?: boolean;
  readonly interruptAfterStep?: RecoveryStepId;
  readonly sourceLabel?: string;
  readonly hydratedState?: HydratedOmegaState;
  readonly claimId?: string;
  readonly decisions?: Record<string, RecoveryDecision>;
  readonly note?: string;
  readonly hooks?: RecoveryAgentHooks;
}

export interface StatelessRecoveryExecuteResult {
  readonly run: RecoveryRunView;
  readonly persistedSnapshot: HydratedOmegaState;
  readonly claimId?: string;
}

function deepCloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function mergeCheckpoints(
  existing: readonly DurableRunCheckpoint[],
  incoming: readonly DurableRunCheckpoint[]
): DurableRunCheckpoint[] {
  const byId = new Map<string, DurableRunCheckpoint>();
  for (const cp of existing) {
    byId.set(cp.id, cp);
  }
  for (const cp of incoming) {
    if (!byId.has(cp.id)) {
      byId.set(cp.id, cp);
    }
  }
  return [...byId.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export class SeedableDurableRunStore implements DurableRunStore {
  private readonly records = new Map<string, DurableRunRecord>();

  constructor(initial?: {
    runRecord: DurableRunRecord;
    checkpoints?: readonly DurableRunCheckpoint[];
  }) {
    if (initial) {
      const mergedCheckpoints = mergeCheckpoints(
        initial.runRecord.checkpoints ?? [],
        initial.checkpoints ?? []
      );
      this.records.set(initial.runRecord.id, {
        ...deepCloneJson(initial.runRecord),
        checkpoints: deepCloneJson(mergedCheckpoints),
      });
    }
  }

  async create(run: DurableRunCreate): Promise<DurableRunRecord> {
    const record = createDurableRunRecord(run);
    this.records.set(record.id, deepCloneJson(record));
    return deepCloneJson(record);
  }

  async get(id: string): Promise<DurableRunRecord | undefined> {
    const found = this.records.get(id);
    return found ? deepCloneJson(found) : undefined;
  }

  async list(status?: DurableRunStatus): Promise<DurableRunRecord[]> {
    const values = [...this.records.values()];
    const filtered = status ? values.filter((r) => r.status === status) : values;
    return filtered.map((r) => deepCloneJson(r));
  }

  async update(id: string, patch: DurableRunPatch): Promise<DurableRunRecord> {
    const current = this.records.get(id);
    if (!current) {
      throw new Error(`Durable run "${id}" not found in hydrated store.`);
    }
    const next = patchDurableRunRecord(current, patch);
    this.records.set(id, deepCloneJson(next));
    return deepCloneJson(next);
  }

  async checkpoint(
    id: string,
    checkpoint: Omit<DurableRunCheckpoint, 'id' | 'createdAt'>
  ): Promise<DurableRunRecord> {
    const current = this.records.get(id);
    if (!current) {
      throw new Error(`Durable run "${id}" not found in hydrated store.`);
    }
    const next = checkpointDurableRunRecord(current, checkpoint);
    this.records.set(id, deepCloneJson(next));
    return deepCloneJson(next);
  }

  async claim(
    id: string,
    patch: DurableRunPatch,
    expectedStatus?: DurableRunStatus
  ): Promise<DurableRunClaimResult> {
    const current = this.records.get(id);
    if (!current) {
      throw new Error(`Durable run "${id}" not found in hydrated store.`);
    }
    if (
      current.status === 'running' ||
      current.status === 'succeeded' ||
      current.status === 'cancelled' ||
      (expectedStatus !== undefined && current.status !== expectedStatus)
    ) {
      throw new DurableRunClaimError(id, current.status);
    }
    const claimed = patchDurableRunRecord(current, {
      ...patch,
      status: patch.status ?? 'running',
    });
    this.records.set(id, deepCloneJson(claimed));
    return {
      previous: deepCloneJson(current),
      claimed: deepCloneJson(claimed),
    };
  }

  exportSnapshot(id: string): {
    runRecord: DurableRunRecord;
    checkpoints: DurableRunCheckpoint[];
  } {
    const record = this.records.get(id);
    if (!record) {
      throw new Error(`Durable run "${id}" not found in hydrated store.`);
    }
    return {
      runRecord: deepCloneJson(record),
      checkpoints: deepCloneJson([...record.checkpoints]),
    };
  }
}

export class SeedableOmegaJournalStore implements OmegaDurableTaskJournalStore {
  private readonly records = new Map<string, OmegaDurableTaskJournalRecord>();

  constructor(initial: readonly OmegaDurableTaskJournalRecord[] = []) {
    for (const raw of initial) {
      const normalized = normalizeOmegaDurableTaskJournalRecord(raw);
      const current = this.records.get(normalized.idempotencyKey);
      const merged = mergeOmegaDurableTaskJournalRecord(current, normalized);
      this.records.set(merged.idempotencyKey, omegaDurableTaskJournalRecordToJson(merged));
    }
  }

  async save(
    input: OmegaDurableTaskJournalRecordInput | OmegaDurableTaskJournalRecord
  ): Promise<OmegaDurableTaskJournalRecord> {
    const normalized = normalizeOmegaDurableTaskJournalRecord(input);
    const current = this.records.get(normalized.idempotencyKey);
    const merged = mergeOmegaDurableTaskJournalRecord(current, normalized);
    const stored = omegaDurableTaskJournalRecordToJson(merged);
    this.records.set(stored.idempotencyKey, deepCloneJson(stored));
    return deepCloneJson(stored);
  }

  async get(idempotencyKey: string): Promise<OmegaDurableTaskJournalRecord | undefined> {
    const found = this.records.get(idempotencyKey);
    return found ? deepCloneJson(found) : undefined;
  }

  async list(filter?: OmegaDurableTaskJournalFilter): Promise<OmegaDurableTaskJournalRecord[]> {
    const filtered = filterOmegaDurableTaskJournalRecords(
      [...this.records.values()],
      filter
    );
    return filtered.map((r) => deepCloneJson(r));
  }

  exportAll(): OmegaDurableTaskJournalRecord[] {
    return [...this.records.values()]
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((r) => deepCloneJson(r));
  }
}

const FIRESTORE_STORAGE_LABEL = 'Firebase Firestore (atomic runTransaction)';

export async function executeStatelessRecovery(
  input: StatelessRecoveryExecuteInput
): Promise<StatelessRecoveryExecuteResult> {
  const runStore = new SeedableDurableRunStore(
    input.hydratedState
      ? {
          runRecord: input.hydratedState.runRecord,
          checkpoints: input.hydratedState.checkpoints,
        }
      : undefined
  );
  const journalStore = new SeedableOmegaJournalStore(
    input.hydratedState?.journalEntries ?? []
  );

  const service = new InvoiceRecoveryService({
    runStore,
    journalStore,
    baseDir: 'firestore://omegaRuns',
    ephemeral: false,
    storageLabel: FIRESTORE_STORAGE_LABEL,
    hooks: input.hooks,
  });

  let run: RecoveryRunView;
  if (input.mode === 'start') {
    run = await service.startRun({
      transactions: input.transactions ?? [],
      referenceDate: input.referenceDate,
      waitForApproval: input.waitForApproval,
      interruptAfterStep: input.interruptAfterStep,
      sourceLabel: input.sourceLabel ?? 'Firebase Workspace Ledger',
    });
  } else if (input.mode === 'resume') {
    const runId = input.hydratedState?.runRecord.id;
    if (!runId) {
      throw new Error('hydratedState.runRecord is required to resume a durable run.');
    }
    run = await service.resumeRun(runId);
  } else {
    const runId = input.hydratedState?.runRecord.id;
    if (!runId) {
      throw new Error('hydratedState.runRecord is required to approve a durable run.');
    }
    run = await service.approveRun(runId, {
      decisions: input.decisions ?? {},
      note: input.note,
    });
  }

  const exportedRun = runStore.exportSnapshot(run.runId);
  const exportedJournal = journalStore.exportAll();

  return {
    run,
    persistedSnapshot: {
      runRecord: exportedRun.runRecord,
      checkpoints: exportedRun.checkpoints,
      journalEntries: exportedJournal,
    },
    claimId: input.claimId,
  };
}
