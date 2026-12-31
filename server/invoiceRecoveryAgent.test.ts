import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  InvoiceRecoveryService,
  executeStatelessRecovery,
  type RecoveryStepId,
} from './invoiceRecoveryAgent.js';
import type { Transaction } from '../src/types.js';

const SAMPLE_TRANSACTIONS: Transaction[] = [
  {
    id: 'tx-paid',
    reference: 'INV-1001',
    type: 'Income',
    category: 'Wholesale',
    counterparty: 'Roastcraft Coffee Lab',
    amount: 12000,
    status: 'Paid',
    date: '2026-12-01',
    dueDate: '2026-12-10',
  },
  {
    id: 'tx-exp',
    reference: 'EXP-1002',
    type: 'Expense',
    category: 'Raw Materials',
    counterparty: 'Jaipur Kiln Co.',
    amount: 4500,
    status: 'Pending',
    date: '2026-12-05',
    dueDate: '2026-12-15',
  },
  {
    id: 'tx-overdue-critical',
    reference: 'INV-2101',
    type: 'Income',
    category: 'Wholesale',
    counterparty: 'Solstice Interiors BLR',
    amount: 14200,
    status: 'Overdue',
    date: '2026-11-10',
    dueDate: '2026-11-25',
  },
  {
    id: 'tx-overdue-high',
    reference: 'INV-2102',
    type: 'Income',
    category: 'Online Store',
    counterparty: 'Kora Boutique Stay',
    amount: 4800,
    status: 'Pending',
    date: '2026-12-01',
    dueDate: '2026-12-20',
  },
  {
    id: 'tx-upcoming',
    reference: 'INV-2103',
    type: 'Income',
    category: 'Retainer',
    counterparty: 'Banyan Table Collective',
    amount: 8500,
    status: 'Pending',
    date: '2026-12-22',
    dueDate: '2027-01-05',
  },
];

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tradedesk-omega-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
});

describe('TradeDesk Invoice Recovery Agent (Future AGI Omega)', () => {
  it('1. completes assigned task, prioritizes overdue INR invoices, and emits final report', async () => {
    const dir = await makeTempDir();
    const service = new InvoiceRecoveryService({ baseDir: dir });

    const run = await service.startRun({
      transactions: SAMPLE_TRANSACTIONS,
      referenceDate: '2026-12-31',
      waitForApproval: false,
    });

    assert.equal(run.status, 'succeeded');
    assert.equal(run.counts.unpaidCount, 3);
    assert.equal(run.counts.overdueCount, 2);
    assert.equal(run.counts.totalOutstanding, 27500);
    assert.equal(run.counts.overdueAmount, 19000);
    assert.equal(run.counts.completedSteps, 7);
    assert.equal(run.prioritizedInvoices[0]?.reference, 'INV-2101');
    assert.equal(run.prioritizedInvoices[0]?.priority, 'Critical');
    assert.ok(run.report);
    assert.equal(run.report?.messagesAutoSent, 0);
    assert.equal(run.report?.paymentsProcessed, 0);
    assert.equal(run.report?.totalUnpaidInvoices, 3);
    assert.ok(run.checkpoints.length >= 1);
  });

  it('2. does not repeat completed steps when resuming an interrupted run', async () => {
    const dir = await makeTempDir();
    const callCounts: Partial<Record<RecoveryStepId, number>> = {};
    const recordCall = (stepId: RecoveryStepId) => {
      callCounts[stepId] = (callCounts[stepId] ?? 0) + 1;
    };

    const serviceA = new InvoiceRecoveryService({
      baseDir: dir,
      hooks: { onStepExecuted: recordCall },
    });

    const interrupted = await serviceA.startRun({
      transactions: SAMPLE_TRANSACTIONS,
      referenceDate: '2026-12-31',
      waitForApproval: true,
      interruptAfterStep: 'identify_overdue',
    });

    assert.equal(interrupted.status, 'paused');
    assert.equal(interrupted.counts.completedSteps, 3);
    assert.equal(callCounts.retrieve_unpaid_invoices, 1);
    assert.equal(callCounts.analyze_due_dates, 1);
    assert.equal(callCounts.identify_overdue, 1);
    assert.equal(callCounts.prioritize_tasks, undefined);

    // Resume on a brand-new service instance reading ONLY from disk files!
    const serviceB = new InvoiceRecoveryService({
      baseDir: dir,
      hooks: { onStepExecuted: recordCall },
    });

    const awaiting = await serviceB.resumeRun(interrupted.runId);
    assert.equal(awaiting.status, 'waiting_for_input');
    assert.equal(awaiting.counts.completedSteps, 5);
    assert.equal(awaiting.lastEpochStats?.replayed, 3);
    assert.equal(awaiting.lastEpochStats?.executed, 2);

    // Steps 1-3 MUST NOT have executed again!
    assert.equal(callCounts.retrieve_unpaid_invoices, 1);
    assert.equal(callCounts.analyze_due_dates, 1);
    assert.equal(callCounts.identify_overdue, 1);
    assert.equal(callCounts.prioritize_tasks, 1);
    assert.equal(callCounts.prepare_followup_actions, 1);

    // Approve & finalize on a THIRD service instance — steps 1-5 replay!
    const serviceC = new InvoiceRecoveryService({
      baseDir: dir,
      hooks: { onStepExecuted: recordCall },
    });
    const decisions = Object.fromEntries(
      awaiting.followUpActions.map((a) => [a.id, 'approved' as const])
    );
    const finalized = await serviceC.approveRun(interrupted.runId, {
      decisions,
      note: 'Reviewed by owner',
    });

    assert.equal(finalized.status, 'succeeded');
    assert.equal(finalized.lastEpochStats?.replayed, 5);
    assert.equal(finalized.lastEpochStats?.executed, 2);
    for (const stepId of Object.keys(callCounts) as RecoveryStepId[]) {
      assert.equal(callCounts[stepId], 1, `Step "${stepId}" ran more than once!`);
    }
  });

  it('3. persists interrupted state on disk and recovers across service restarts', async () => {
    const dir = await makeTempDir();
    const writer = new InvoiceRecoveryService({ baseDir: dir });

    const paused = await writer.startRun({
      transactions: SAMPLE_TRANSACTIONS,
      referenceDate: '2026-12-31',
      waitForApproval: false,
      interruptAfterStep: 'analyze_due_dates',
    });

    assert.equal(paused.status, 'paused');
    assert.equal(paused.counts.completedSteps, 2);
    assert.equal(paused.recoveryPlan.decision, 'resume');
    assert.equal(paused.recoveryPlan.nextStepId, 'identify_overdue');

    // Verify durable files actually exist on disk
    const files = await fs.readdir(dir);
    assert.ok(files.includes('durable-runs.json'));
    assert.ok(files.includes('task-journal.jsonl'));

    // New service instance simulates a restarted process
    const restarted = new InvoiceRecoveryService({ baseDir: dir });
    const loaded = await restarted.getRun(paused.runId);
    assert.ok(loaded);
    assert.equal(loaded?.status, 'paused');
    assert.equal(loaded?.counts.completedSteps, 2);

    const resumed = await restarted.resumeRun(paused.runId);
    assert.equal(resumed.status, 'succeeded');
    assert.equal(resumed.counts.completedSteps, 7);
    assert.ok(resumed.report);
  });

  it('4. respects human approval gate and never auto-sends or executes rejected actions', async () => {
    const dir = await makeTempDir();
    const service = new InvoiceRecoveryService({ baseDir: dir });

    const awaiting = await service.startRun({
      transactions: SAMPLE_TRANSACTIONS,
      referenceDate: '2026-12-31',
      waitForApproval: true,
    });

    assert.equal(awaiting.status, 'waiting_for_input');
    assert.equal(awaiting.report, null);
    assert.equal(awaiting.followUpActions.length, 3);
    assert.ok(awaiting.followUpActions.every((a) => a.requiresApproval === true));
    assert.ok(awaiting.followUpActions.every((a) => a.autoExecuted === false));
    assert.ok(awaiting.followUpActions.every((a) => a.decision === 'pending'));

    // Approve 1 critical invoice, reject the rest
    const [first, ...rest] = awaiting.followUpActions;
    const decisions: Record<string, 'approved' | 'rejected'> = {
      [first.id]: 'approved',
    };
    for (const action of rest) {
      decisions[action.id] = 'rejected';
    }

    const done = await service.approveRun(awaiting.runId, {
      decisions,
      note: 'Send only critical reminder manually',
    });

    assert.equal(done.status, 'succeeded');
    assert.equal(done.report?.approvedActionsCount, 1);
    assert.equal(done.report?.rejectedActionsCount, 2);
    assert.equal(done.report?.pendingActionsCount, 0);
    assert.equal(done.report?.messagesAutoSent, 0);
    assert.equal(done.report?.paymentsProcessed, 0);
    assert.equal(done.followUpActions.filter((a) => a.autoExecuted).length, 0);
    assert.equal(
      done.followUpActions.find((a) => a.id === first.id)?.decision,
      'approved'
    );
    for (const action of rest) {
      assert.equal(
        done.followUpActions.find((a) => a.id === action.id)?.decision,
        'rejected'
      );
    }
  });

  it('5. reports failed runs accurately with preserved error details and checkpoints', async () => {
    const dir = await makeTempDir();
    const service = new InvoiceRecoveryService({
      baseDir: dir,
      hooks: {
        failAtStep: 'prioritize_tasks',
        failErrorMessage: 'Priority engine unavailable during test',
      },
    });

    const failed = await service.startRun({
      transactions: SAMPLE_TRANSACTIONS,
      referenceDate: '2026-12-31',
      waitForApproval: true,
    });

    assert.equal(failed.status, 'failed');
    assert.equal(failed.report, null);
    assert.equal(failed.counts.completedSteps, 3);
    assert.equal(failed.counts.failedSteps, 1);
    assert.ok(failed.error?.includes('Priority engine unavailable during test'));
    assert.ok(failed.recoveryPlan.failedStepIds.includes('prioritize_tasks'));
    const failedStep = failed.steps.find((s) => s.stepId === 'prioritize_tasks');
    assert.equal(failedStep?.status, 'failed');
    assert.ok(failed.checkpoints.some((cp) => cp.status === 'failed'));
  });

  it('6. stateless hydration recovers across completely fresh invocations with zero disk or shared memory', async () => {
    const callCounts: Partial<Record<RecoveryStepId, number>> = {};
    const recordCall = (stepId: RecoveryStepId) => {
      callCounts[stepId] = (callCounts[stepId] ?? 0) + 1;
    };

    // Pass 1: start interrupted at step 3 (simulates Vercel invocation #1)
    const first = await executeStatelessRecovery({
      mode: 'start',
      transactions: SAMPLE_TRANSACTIONS,
      referenceDate: '2026-12-31',
      waitForApproval: true,
      interruptAfterStep: 'identify_overdue',
      hooks: { onStepExecuted: recordCall },
    });

    assert.equal(first.run.status, 'paused');
    assert.equal(first.run.counts.completedSteps, 3);
    assert.equal(first.persistedSnapshot.journalEntries.length, 3);
    assert.equal(first.persistedSnapshot.checkpoints.length >= 1, true);
    assert.equal(first.run.storageEphemeral, false);

    // JSON round-trip simulates Firestore serialization & a fresh serverless instance
    const serialized = JSON.parse(JSON.stringify(first.persistedSnapshot));

    // Pass 2: resume strictly from serialized snapshot (simulates Vercel invocation #2)
    const second = await executeStatelessRecovery({
      mode: 'resume',
      hydratedState: serialized,
      hooks: { onStepExecuted: recordCall },
    });

    assert.equal(second.run.status, 'waiting_for_input');
    assert.equal(second.run.counts.completedSteps, 5);
    assert.equal(second.run.lastEpochStats?.replayed, 3);
    assert.equal(second.run.lastEpochStats?.executed, 2);

    // Steps 1-3 MUST NOT execute a second time
    assert.equal(callCounts.retrieve_unpaid_invoices, 1);
    assert.equal(callCounts.analyze_due_dates, 1);
    assert.equal(callCounts.identify_overdue, 1);
    assert.equal(callCounts.prioritize_tasks, 1);
    assert.equal(callCounts.prepare_followup_actions, 1);

    // Pass 3: approve & finalize from fresh serialized snapshot (Vercel invocation #3)
    const serialized2 = JSON.parse(JSON.stringify(second.persistedSnapshot));
    const decisions = Object.fromEntries(
      second.run.followUpActions.map((a) => [a.id, 'approved' as const])
    );
    const third = await executeStatelessRecovery({
      mode: 'approve',
      hydratedState: serialized2,
      decisions,
      note: 'Finalized via stateless Omega hydration',
      hooks: { onStepExecuted: recordCall },
    });

    assert.equal(third.run.status, 'succeeded');
    assert.equal(third.run.counts.completedSteps, 7);
    assert.equal(third.run.lastEpochStats?.replayed, 5);
    assert.equal(third.run.lastEpochStats?.executed, 2);
    assert.equal(third.run.report?.messagesAutoSent, 0);
    assert.equal(third.run.report?.paymentsProcessed, 0);
    for (const stepId of Object.keys(callCounts) as RecoveryStepId[]) {
      assert.equal(callCounts[stepId], 1, `Stateless step "${stepId}" executed more than once!`);
    }
  });
});
