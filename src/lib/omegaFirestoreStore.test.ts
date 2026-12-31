import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ConcurrentRunError,
  IllegalJournalTransitionError,
  TerminalRunError,
  approveOmegaRunWithAdapter,
  commitClaimedSnapshotWithAdapter,
  isLegalJournalTransition,
  listOmegaRunsWithAdapter,
  loadOmegaRunWithAdapter,
  omegaCheckpointDocPath,
  omegaJournalDocPath,
  omegaRunDocPath,
  resumeOmegaRunWithAdapter,
  startOmegaRunWithAdapter,
  type DocSnapshotLike,
  type ExecuteRecoveryRequest,
  type ExecuteRecoveryResponse,
  type OmegaCheckpointDocument,
  type OmegaFirestoreAdapter,
  type OmegaJournalDocument,
  type OmegaRunDocument,
  type RecoveryExecutor,
  type TransactionContextLike,
} from './omegaFirestoreStore.js';
import {
  executeStatelessRecovery,
  type HydratedOmegaState,
  type RecoveryStepId,
} from '../../server/invoiceRecoveryAgent.js';
import type { Transaction } from '../types.js';

const TEST_UID = 'user_verified_001';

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
    id: 'tx-overdue-1',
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
    id: 'tx-overdue-2',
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

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * Faithful in-memory transactional Firestore simulator:
 * - Enforces atomic all-or-nothing writes per runTransaction
 * - Enforces read-before-write transaction ordering
 * - Supports simulated clock advancement to test lease expiry & stale-claim fencing
 * - Enforces ownerId equality on all collection queries
 * - Serializes concurrent transactions deterministically (like Firestore OCC contention)
 */
class SimulatedFirestoreAdapter implements OmegaFirestoreAdapter {
  readonly docs = new Map<string, Record<string, unknown>>();
  private claimCounter = 0;
  private txTail: Promise<void> = Promise.resolve();
  currentTimeMs = Date.parse('2026-12-31T10:00:00.000Z');

  serverTimestamp(): unknown {
    return { _serverTime: this.currentTimeMs };
  }

  nowMs(): number {
    return this.currentTimeMs;
  }

  advanceMs(ms: number): void {
    this.currentTimeMs += ms;
  }

  makeClaimId(): string {
    this.claimCounter += 1;
    return `claim-sim-${this.claimCounter}`;
  }

  async runTransaction<T>(fn: (tx: TransactionContextLike) => Promise<T>): Promise<T> {
    let release!: () => void;
    const prev = this.txTail;
    this.txTail = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prev;

    try {
      const stagedWrites = new Map<string, Record<string, unknown>>();
      let wroteAny = false;

      const tx: TransactionContextLike = {
        get: async <D = Record<string, unknown>>(path: string): Promise<DocSnapshotLike<D>> => {
          if (wroteAny) {
            throw new Error(
              `Firestore transaction violation: get("${path}") called after set().`
            );
          }
          const raw = this.docs.get(path);
          return {
            exists: raw !== undefined,
            id: path.split('/').pop() ?? '',
            data: () => (raw !== undefined ? (clone(raw) as D) : undefined),
          };
        },
        set: <D = Record<string, unknown>>(path: string, data: D): void => {
          wroteAny = true;
          stagedWrites.set(path, clone(data) as Record<string, unknown>);
        },
      };

      const result = await fn(tx);
      // Commit atomically ONLY if fn did not throw
      for (const [k, v] of stagedWrites.entries()) {
        this.docs.set(k, v);
      }
      return result;
    } finally {
      release();
    }
  }

  async listRuns(uid: string, maxDocs: number): Promise<OmegaRunDocument[]> {
    const prefix = `users/${uid}/omegaRuns/`;
    const matches: OmegaRunDocument[] = [];
    for (const [path, data] of this.docs.entries()) {
      if (!path.startsWith(prefix)) continue;
      const rest = path.slice(prefix.length);
      if (rest.includes('/')) continue;
      if (data.ownerId !== uid) continue;
      matches.push(clone(data) as unknown as OmegaRunDocument);
    }
    return matches.slice(0, maxDocs);
  }

  async getRun(uid: string, runId: string): Promise<OmegaRunDocument | null> {
    const data = this.docs.get(omegaRunDocPath(uid, runId));
    if (!data || data.ownerId !== uid) return null;
    return clone(data) as unknown as OmegaRunDocument;
  }

  async listCheckpoints(
    uid: string,
    runId: string,
    maxDocs: number
  ): Promise<OmegaCheckpointDocument[]> {
    const prefix = `users/${uid}/omegaRuns/${runId}/checkpoints/`;
    const matches: OmegaCheckpointDocument[] = [];
    for (const [path, data] of this.docs.entries()) {
      if (!path.startsWith(prefix)) continue;
      if (data.ownerId !== uid) continue;
      matches.push(clone(data) as unknown as OmegaCheckpointDocument);
    }
    return matches.slice(0, maxDocs);
  }

  async listJournal(
    uid: string,
    runId: string,
    maxDocs: number
  ): Promise<OmegaJournalDocument[]> {
    const prefix = `users/${uid}/omegaRuns/${runId}/journal/`;
    const matches: OmegaJournalDocument[] = [];
    for (const [path, data] of this.docs.entries()) {
      if (!path.startsWith(prefix)) continue;
      if (data.ownerId !== uid) continue;
      matches.push(clone(data) as unknown as OmegaJournalDocument);
    }
    return matches.slice(0, maxDocs);
  }
}

function makeServerExecutor(
  onStepExecuted: (stepId: RecoveryStepId, epochId: string) => void,
  delayMs = 0
): RecoveryExecutor {
  return async (payload: ExecuteRecoveryRequest): Promise<ExecuteRecoveryResponse> => {
    if (delayMs > 0) {
      await new Promise((r) => setTimeout(r, delayMs));
    }
    const result = await executeStatelessRecovery({
      mode: payload.mode,
      transactions: payload.transactions,
      referenceDate: payload.referenceDate,
      waitForApproval: payload.waitForApproval,
      interruptAfterStep: payload.interruptAfterStep as RecoveryStepId | undefined,
      sourceLabel: payload.sourceLabel,
      hydratedState: payload.hydratedState as unknown as HydratedOmegaState | undefined,
      claimId: payload.claimId,
      decisions: payload.decisions,
      note: payload.note,
      hooks: { onStepExecuted },
    });
    return clone(result) as unknown as ExecuteRecoveryResponse;
  };
}

describe('Omega Firestore Atomic Persistence (Transactional Acceptance Tests)', () => {
  it('1. starts, interrupts, persists in Firestore, recovers in a fresh instance, replays without duplicates, and emits final report', async () => {
    const firestore = new SimulatedFirestoreAdapter();
    const stepCalls: Partial<Record<RecoveryStepId, number>> = {};
    const recordStep = (stepId: RecoveryStepId) => {
      stepCalls[stepId] = (stepCalls[stepId] ?? 0) + 1;
    };

    // Instance #1: start run with controlled interruption after step 3
    const server1 = makeServerExecutor(recordStep);
    const paused = await startOmegaRunWithAdapter(firestore, server1, TEST_UID, {
      transactions: SAMPLE_TRANSACTIONS,
      referenceDate: '2026-12-31',
      waitForApproval: true,
      interruptAfterStep: 'identify_overdue',
    });

    assert.equal(paused.status, 'paused');
    assert.equal(paused.counts.completedSteps, 3);
    assert.equal(paused.storageLabel, 'Firebase Firestore (atomic runTransaction)');
    assert.equal(paused.storageEphemeral, false);

    // Verify run header, checkpoints, and journal docs persisted in Firestore
    const savedRun = await firestore.getRun(TEST_UID, paused.runId);
    assert.ok(savedRun);
    assert.equal(savedRun.revision, 1);
    assert.equal(savedRun.activeClaimId, null);
    assert.equal(savedRun.runRecord.checkpoints.length, 0); // kept compact in parent doc
    const savedCheckpoints = await firestore.listCheckpoints(TEST_UID, paused.runId, 50);
    const savedJournal = await firestore.listJournal(TEST_UID, paused.runId, 50);
    assert.ok(savedCheckpoints.length >= 1);
    assert.equal(savedJournal.length, 3);

    // Fresh Instance #2 (brand-new executor simulating cold serverless restart)
    const server2 = makeServerExecutor(recordStep);
    const listed = await listOmegaRunsWithAdapter(firestore, TEST_UID);
    assert.equal(listed.length, 1);
    assert.equal(listed[0].runId, paused.runId);

    const awaiting = await resumeOmegaRunWithAdapter(
      firestore,
      server2,
      TEST_UID,
      paused.runId
    );
    assert.equal(awaiting.status, 'waiting_for_input');
    assert.equal(awaiting.counts.completedSteps, 5);
    assert.equal(awaiting.lastEpochStats?.replayed, 3);
    assert.equal(awaiting.lastEpochStats?.executed, 2);

    // Steps 1-3 MUST NOT repeat!
    assert.equal(stepCalls.retrieve_unpaid_invoices, 1);
    assert.equal(stepCalls.analyze_due_dates, 1);
    assert.equal(stepCalls.identify_overdue, 1);
    assert.equal(stepCalls.prioritize_tasks, 1);
    assert.equal(stepCalls.prepare_followup_actions, 1);

    // Fresh Instance #3: human approves 1 draft and rejects 2 drafts
    const server3 = makeServerExecutor(recordStep);
    const [first, ...rest] = awaiting.followUpActions;
    const decisions: Record<string, 'approved' | 'rejected'> = { [first.id]: 'approved' };
    for (const action of rest) decisions[action.id] = 'rejected';

    const done = await approveOmegaRunWithAdapter(
      firestore,
      server3,
      TEST_UID,
      paused.runId,
      decisions,
      'Approved critical reminder for manual email send'
    );

    assert.equal(done.status, 'succeeded');
    assert.equal(done.counts.completedSteps, 7);
    assert.equal(done.lastEpochStats?.replayed, 5);
    assert.equal(done.lastEpochStats?.executed, 2);
    assert.ok(done.report);
    assert.equal(done.report?.approvedActionsCount, 1);
    assert.equal(done.report?.rejectedActionsCount, 2);
    assert.equal(done.report?.messagesAutoSent, 0);
    assert.equal(done.report?.paymentsProcessed, 0);

    // Verify every single step across the ENTIRE lifecycle ran strictly ONCE
    for (const [stepId, count] of Object.entries(stepCalls)) {
      assert.equal(count, 1, `Step "${stepId}" executed ${count} times!`);
    }

    // Verify terminal run cannot be resumed or modified again
    await assert.rejects(
      () => resumeOmegaRunWithAdapter(firestore, server3, TEST_UID, paused.runId),
      TerminalRunError
    );

    // Verify final Firestore revision & checkpoint immutability
    const finalDoc = await firestore.getRun(TEST_UID, paused.runId);
    assert.ok(finalDoc);
    assert.equal(finalDoc.revision, 5); // create(1) -> claim(2) -> commit(3) -> claim(4) -> commit(5)
    assert.equal(finalDoc.activeClaimId, null);
    const finalJournal = await firestore.listJournal(TEST_UID, paused.runId, 50);
    assert.equal(finalJournal.length, 7);
  });

  it('2. allows strictly one winner for concurrent resume requests via atomic lease claim', async () => {
    const firestore = new SimulatedFirestoreAdapter();
    const stepCalls: Partial<Record<RecoveryStepId, number>> = {};
    const recordStep = (stepId: RecoveryStepId) => {
      stepCalls[stepId] = (stepCalls[stepId] ?? 0) + 1;
    };

    const paused = await startOmegaRunWithAdapter(
      firestore,
      makeServerExecutor(recordStep),
      TEST_UID,
      {
        transactions: SAMPLE_TRANSACTIONS,
        referenceDate: '2026-12-31',
        waitForApproval: true,
        interruptAfterStep: 'identify_overdue',
      }
    );

    // Two concurrent tabs/requests attempt to resume the SAME run simultaneously
    const slowExecutor = makeServerExecutor(recordStep, 30);
    const [resA, resB] = await Promise.allSettled([
      resumeOmegaRunWithAdapter(firestore, slowExecutor, TEST_UID, paused.runId),
      resumeOmegaRunWithAdapter(firestore, slowExecutor, TEST_UID, paused.runId),
    ]);

    const fulfilled = [resA, resB].filter((r) => r.status === 'fulfilled');
    const rejected = [resA, resB].filter((r) => r.status === 'rejected');

    assert.equal(fulfilled.length, 1, 'Expected exactly one resume to acquire the lease');
    assert.equal(rejected.length, 1, 'Expected the concurrent resume to be rejected');
    assert.ok(
      rejected[0].status === 'rejected' && rejected[0].reason instanceof ConcurrentRunError
    );

    // Steps 4 & 5 ran strictly ONCE despite concurrent resume requests!
    assert.equal(stepCalls.prioritize_tasks, 1);
    assert.equal(stepCalls.prepare_followup_actions, 1);
  });

  it('3. fences out stale writers whose lease expired and was reclaimed by another worker', async () => {
    const firestore = new SimulatedFirestoreAdapter();
    const noop = () => undefined;

    const paused = await startOmegaRunWithAdapter(
      firestore,
      makeServerExecutor(noop),
      TEST_UID,
      {
        transactions: SAMPLE_TRANSACTIONS,
        referenceDate: '2026-12-31',
        waitForApproval: true,
        interruptAfterStep: 'analyze_due_dates',
      }
    );

    const loaded = await loadOmegaRunWithAdapter(firestore, TEST_UID, paused.runId);
    assert.ok(loaded);

    // Simulate slow worker #1 claiming the run, then stalling past lease expiry
    let worker1ClaimId = '';

    const staleResponse = await (async () => {
      // Manually run claim + execute to test delayed commit after reclaim
      const { claimId } = await (async () => {
        const res = await resumeOmegaRunWithAdapter(
          firestore,
          async (p) => {
            worker1ClaimId = p.claimId ?? '';
            const out = await makeServerExecutor(noop)(p);
            // Advance clock past lease expiry and let worker #2 reclaim!
            firestore.advanceMs(120_000);
            await resumeOmegaRunWithAdapter(
              firestore,
              makeServerExecutor(noop),
              TEST_UID,
              paused.runId
            );
            return out;
          },
          TEST_UID,
          paused.runId,
          60_000
        );
        return { claimId: worker1ClaimId, res };
      })();
      return claimId;
    })().catch((err) => err);

    assert.ok(
      staleResponse instanceof ConcurrentRunError || staleResponse instanceof TerminalRunError,
      `Expected stale worker write to be fenced out, got: ${String(staleResponse)}`
    );

    // Extra direct fencing verification on commitClaimedSnapshotWithAdapter
    const currentDoc = await firestore.getRun(TEST_UID, paused.runId);
    assert.ok(currentDoc);
    assert.equal(currentDoc.status, 'waiting_for_input');
  });

  it('4. rejects illegal journal status transitions (succeeded -> failed/started) atomically', async () => {
    assert.equal(isLegalJournalTransition('started', 'succeeded'), true);
    assert.equal(isLegalJournalTransition('started', 'failed'), true);
    assert.equal(isLegalJournalTransition('succeeded', 'compensated'), true);
    assert.equal(isLegalJournalTransition('succeeded', 'started'), false);
    assert.equal(isLegalJournalTransition('succeeded', 'failed'), false);
    assert.equal(isLegalJournalTransition('failed', 'succeeded'), false);

    const firestore = new SimulatedFirestoreAdapter();
    const paused = await startOmegaRunWithAdapter(
      firestore,
      makeServerExecutor(() => undefined),
      TEST_UID,
      {
        transactions: SAMPLE_TRANSACTIONS,
        referenceDate: '2026-12-31',
        waitForApproval: true,
        interruptAfterStep: 'identify_overdue',
      }
    );

    // Claim lease manually via adapter to inject a forged illegal transition
    const runPath = omegaRunDocPath(TEST_UID, paused.runId);
    const runDoc = (await firestore.getRun(TEST_UID, paused.runId))!;
    const forgedClaimId = 'claim-forged-check';
    await firestore.runTransaction(async (tx) => {
      tx.set(runPath, {
        ...runDoc,
        status: 'running',
        revision: runDoc.revision + 1,
        activeClaimId: forgedClaimId,
        activeClaimExpiresAt: new Date(firestore.nowMs() + 60_000).toISOString(),
      });
    });

    const loaded = await loadOmegaRunWithAdapter(firestore, TEST_UID, paused.runId);
    assert.ok(loaded);
    const tamperedJournal = loaded.hydratedState.journalEntries.map((entry, idx) =>
      idx === 0 ? { ...entry, status: 'failed' as const } : entry
    );

    await assert.rejects(
      () =>
        commitClaimedSnapshotWithAdapter(firestore, TEST_UID, paused.runId, forgedClaimId, {
          run: paused,
          persistedSnapshot: {
            ...loaded.hydratedState,
            journalEntries: tamperedJournal,
          },
        }),
      IllegalJournalTransitionError
    );

    // Confirm atomic rollback: the existing journal entry remained `succeeded`!
    const afterJournal = await firestore.listJournal(TEST_UID, paused.runId, 50);
    assert.ok(afterJournal.every((j) => j.status === 'succeeded'));
    // Confirm checkpoint path & journal path match expected Firestore schema
    assert.ok(omegaCheckpointDocPath(TEST_UID, paused.runId, 'cp_1').includes('/checkpoints/'));
    assert.ok(omegaJournalDocPath(TEST_UID, paused.runId, 'dtsk-1').includes('/journal/'));
  });

  it('5. releases claim lease cleanly on network failure so the run stays recoverable', async () => {
    const firestore = new SimulatedFirestoreAdapter();
    const paused = await startOmegaRunWithAdapter(
      firestore,
      makeServerExecutor(() => undefined),
      TEST_UID,
      {
        transactions: SAMPLE_TRANSACTIONS,
        referenceDate: '2026-12-31',
        waitForApproval: true,
        interruptAfterStep: 'retrieve_unpaid_invoices',
      }
    );

    // Simulate transient Vercel 502 / network failure during resume
    await assert.rejects(
      () =>
        resumeOmegaRunWithAdapter(
          firestore,
          async () => {
            throw new Error('Network offline during resume');
          },
          TEST_UID,
          paused.runId
        ),
      /Network offline/
    );

    // Lease MUST be released and status restored to `paused`
    const afterFailure = await firestore.getRun(TEST_UID, paused.runId);
    assert.ok(afterFailure);
    assert.equal(afterFailure.status, 'paused');
    assert.equal(afterFailure.activeClaimId, null);

    // Subsequent retry succeeds cleanly from checkpoint 1!
    const recovered = await resumeOmegaRunWithAdapter(
      firestore,
      makeServerExecutor(() => undefined),
      TEST_UID,
      paused.runId
    );
    assert.equal(recovered.status, 'waiting_for_input');
    assert.equal(recovered.lastEpochStats?.replayed, 1);
    assert.equal(recovered.lastEpochStats?.executed, 4);
  });
});
