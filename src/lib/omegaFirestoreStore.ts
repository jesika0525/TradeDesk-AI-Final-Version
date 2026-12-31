import type {
  RecoveryDecision,
  RecoveryRunStatus,
  RecoveryRunView,
  Transaction,
} from '../types';

export const DEFAULT_RUN_LEASE_MS = 60_000;
export const MAX_LISTED_RUNS = 30;
export const MAX_SUBCOLLECTION_DOCS = 60;

export type OmegaJournalStatus = 'started' | 'succeeded' | 'failed' | 'compensated';

export interface OmegaCheckpointRecord {
  id: string;
  status: RecoveryRunStatus;
  reason: string;
  metadata?: Record<string, unknown>;
  createdAt: string;
}

export interface OmegaJournalRecord {
  protocol: 'omega-durable-task-journal-record/v0';
  recordId: string;
  taskId: string;
  epochId: string;
  stepId: string;
  idempotencyKey: string;
  stepKind: 'compute' | 'activity' | 'memory_write';
  status: OmegaJournalStatus;
  identityFingerprint: string;
  fingerprint: string;
  input?: unknown;
  result?: unknown;
  error?: string;
  metadata?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface OmegaDurableRunRecordSnapshot {
  id: string;
  status: RecoveryRunStatus;
  checkpoints: OmegaCheckpointRecord[];
  createdAt: string;
  updatedAt: string;
  [key: string]: unknown;
}

export interface HydratedOmegaSnapshot {
  runRecord: OmegaDurableRunRecordSnapshot;
  checkpoints: OmegaCheckpointRecord[];
  journalEntries: OmegaJournalRecord[];
}

export interface ExecuteRecoveryRequest {
  mode: 'start' | 'resume' | 'approve';
  transactions?: Transaction[];
  referenceDate?: string;
  waitForApproval?: boolean;
  interruptAfterStep?: string;
  sourceLabel?: string;
  hydratedState?: HydratedOmegaSnapshot;
  claimId?: string;
  decisions?: Record<string, RecoveryDecision>;
  note?: string;
}

export interface ExecuteRecoveryResponse {
  run: RecoveryRunView;
  persistedSnapshot: HydratedOmegaSnapshot;
  claimId?: string;
}

export interface OmegaRunDocument {
  ownerId: string;
  runId: string;
  agentId: string;
  taskId: string;
  epochId: string;
  status: RecoveryRunStatus;
  phase: 'prepare' | 'awaiting_approval' | 'finalize' | 'completed' | 'interrupted' | 'failed';
  referenceDate: string;
  sourceLabel: string;
  waitForApproval: boolean;
  revision: number;
  activeClaimId: string | null;
  activeClaimExpiresAt: string | null;
  runRecord: OmegaDurableRunRecordSnapshot;
  runView: RecoveryRunView;
  error?: string | null;
  omegaCreatedAt: string;
  omegaUpdatedAt: string;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface OmegaCheckpointDocument {
  ownerId: string;
  runId: string;
  checkpointId: string;
  status: RecoveryRunStatus;
  reason: string;
  metadata?: Record<string, unknown>;
  omegaCreatedAt: string;
  createdAt: unknown;
}

export interface OmegaJournalDocument {
  ownerId: string;
  runId: string;
  protocol: 'omega-durable-task-journal-record/v0';
  recordId: string;
  taskId: string;
  epochId: string;
  stepId: string;
  idempotencyKey: string;
  stepKind: 'compute' | 'activity' | 'memory_write';
  status: OmegaJournalStatus;
  identityFingerprint: string;
  fingerprint: string;
  input?: unknown;
  result?: unknown;
  error?: string;
  metadata?: Record<string, unknown>;
  omegaCreatedAt: string;
  omegaUpdatedAt: string;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface DocSnapshotLike<T = Record<string, unknown>> {
  exists: boolean;
  id: string;
  data: () => T | undefined;
}

export interface TransactionContextLike {
  get<T = Record<string, unknown>>(path: string): Promise<DocSnapshotLike<T>>;
  set<T = Record<string, unknown>>(path: string, data: T): void;
}

export interface OmegaFirestoreAdapter {
  serverTimestamp(): unknown;
  nowMs(): number;
  makeClaimId(): string;
  runTransaction<T>(fn: (tx: TransactionContextLike) => Promise<T>): Promise<T>;
  listRuns(uid: string, maxDocs: number): Promise<OmegaRunDocument[]>;
  getRun(uid: string, runId: string): Promise<OmegaRunDocument | null>;
  listCheckpoints(
    uid: string,
    runId: string,
    maxDocs: number
  ): Promise<OmegaCheckpointDocument[]>;
  listJournal(
    uid: string,
    runId: string,
    maxDocs: number
  ): Promise<OmegaJournalDocument[]>;
}

export type RecoveryExecutor = (
  payload: ExecuteRecoveryRequest
) => Promise<ExecuteRecoveryResponse>;

export class ConcurrentRunError extends Error {
  readonly runId: string;
  constructor(runId: string, message: string) {
    super(message);
    this.name = 'ConcurrentRunError';
    this.runId = runId;
  }
}

export class TerminalRunError extends Error {
  readonly runId: string;
  readonly status: RecoveryRunStatus;
  constructor(runId: string, status: RecoveryRunStatus) {
    super(`Recovery run "${runId}" is already ${status} and cannot be modified.`);
    this.name = 'TerminalRunError';
    this.runId = runId;
    this.status = status;
  }
}

export class IllegalJournalTransitionError extends Error {
  readonly idempotencyKey: string;
  readonly fromStatus: OmegaJournalStatus;
  readonly toStatus: OmegaJournalStatus;
  constructor(
    idempotencyKey: string,
    fromStatus: OmegaJournalStatus,
    toStatus: OmegaJournalStatus
  ) {
    super(
      `Illegal journal status transition for "${idempotencyKey}": ${fromStatus} -> ${toStatus}.`
    );
    this.name = 'IllegalJournalTransitionError';
    this.idempotencyKey = idempotencyKey;
    this.fromStatus = fromStatus;
    this.toStatus = toStatus;
  }
}

export function omegaRunDocPath(uid: string, runId: string): string {
  return `users/${uid}/omegaRuns/${runId}`;
}

export function omegaCheckpointDocPath(
  uid: string,
  runId: string,
  checkpointId: string
): string {
  return `users/${uid}/omegaRuns/${runId}/checkpoints/${checkpointId}`;
}

export function omegaJournalDocPath(
  uid: string,
  runId: string,
  idempotencyKey: string
): string {
  return `users/${uid}/omegaRuns/${runId}/journal/${idempotencyKey}`;
}

export function isLegalJournalTransition(
  oldStatus: OmegaJournalStatus,
  newStatus: OmegaJournalStatus
): boolean {
  return (
    oldStatus === newStatus ||
    (oldStatus === 'started' && (newStatus === 'succeeded' || newStatus === 'failed')) ||
    (oldStatus === 'succeeded' && newStatus === 'compensated')
  );
}

function clampString(value: string, maxLen: number): string {
  return value.length > maxLen ? value.slice(0, maxLen) : value;
}

/**
 * Recursively removes `undefined` object keys so Firestore never rejects writes.
 * `undefined` elements inside arrays are converted to `null`.
 */
export function stripUndefined<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => (item === undefined ? null : stripUndefined(item))) as unknown as T;
  }
  // Preserve Firestore Timestamp, Date, and FieldValue sentinels untouched
  if (value.constructor && value.constructor !== Object) {
    return value;
  }
  const output: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (v !== undefined) {
      output[k] = stripUndefined(v);
    }
  }
  return output as T;
}

function checkpointDocToOmega(doc: OmegaCheckpointDocument): OmegaCheckpointRecord {
  return stripUndefined({
    id: doc.checkpointId,
    status: doc.status,
    reason: doc.reason,
    ...(doc.metadata ? { metadata: doc.metadata } : {}),
    createdAt: doc.omegaCreatedAt,
  });
}

function journalDocToOmega(doc: OmegaJournalDocument): OmegaJournalRecord {
  return stripUndefined({
    protocol: doc.protocol,
    recordId: doc.recordId,
    taskId: doc.taskId,
    epochId: doc.epochId,
    stepId: doc.stepId,
    idempotencyKey: doc.idempotencyKey,
    stepKind: doc.stepKind,
    status: doc.status,
    identityFingerprint: doc.identityFingerprint,
    fingerprint: doc.fingerprint,
    ...(doc.input !== undefined ? { input: doc.input } : {}),
    ...(doc.result !== undefined ? { result: doc.result } : {}),
    ...(doc.error !== undefined ? { error: doc.error } : {}),
    ...(doc.metadata ? { metadata: doc.metadata } : {}),
    createdAt: doc.omegaCreatedAt,
    updatedAt: doc.omegaUpdatedAt,
  });
}

function buildRunDocument(params: {
  uid: string;
  run: RecoveryRunView;
  runRecord: OmegaDurableRunRecordSnapshot;
  revision: number;
  activeClaimId: string | null;
  activeClaimExpiresAt: string | null;
  createdAt: unknown;
  updatedAt: unknown;
  omegaCreatedAt: string;
  omegaUpdatedAt: string;
}): OmegaRunDocument {
  const compactRecord: OmegaDurableRunRecordSnapshot = stripUndefined({
    ...params.runRecord,
    checkpoints: [],
  });
  const doc: OmegaRunDocument = {
    ownerId: params.uid,
    runId: params.run.runId,
    agentId: params.run.agentId,
    taskId: params.run.taskId,
    epochId: params.run.epochId,
    status: params.run.status,
    phase:
      params.run.phase === 'prepare' ||
      params.run.phase === 'awaiting_approval' ||
      params.run.phase === 'finalize' ||
      params.run.phase === 'completed' ||
      params.run.phase === 'interrupted' ||
      params.run.phase === 'failed'
        ? params.run.phase
        : 'prepare',
    referenceDate: params.run.referenceDate,
    sourceLabel: clampString(params.run.sourceLabel, 120),
    waitForApproval: params.run.waitForApproval,
    revision: params.revision,
    activeClaimId: params.activeClaimId,
    activeClaimExpiresAt: params.activeClaimExpiresAt,
    runRecord: compactRecord,
    runView: stripUndefined(params.run),
    error: params.run.error ? clampString(params.run.error, 1000) : null,
    omegaCreatedAt: params.omegaCreatedAt,
    omegaUpdatedAt: params.omegaUpdatedAt,
    createdAt: params.createdAt,
    updatedAt: params.updatedAt,
  };
  return stripUndefined(doc);
}

function buildCheckpointDocument(
  uid: string,
  runId: string,
  cp: OmegaCheckpointRecord,
  serverTime: unknown
): OmegaCheckpointDocument {
  const doc: OmegaCheckpointDocument = {
    ownerId: uid,
    runId,
    checkpointId: cp.id,
    status: cp.status,
    reason: clampString(cp.reason, 1000),
    ...(cp.metadata && typeof cp.metadata === 'object'
      ? { metadata: stripUndefined(cp.metadata) }
      : {}),
    omegaCreatedAt: cp.createdAt,
    createdAt: serverTime,
  };
  return stripUndefined(doc);
}

function buildJournalDocument(
  uid: string,
  runId: string,
  entry: OmegaJournalRecord,
  createdAt: unknown,
  updatedAt: unknown,
  omegaCreatedAt: string
): OmegaJournalDocument {
  const doc: OmegaJournalDocument = {
    ownerId: uid,
    runId,
    protocol: entry.protocol,
    recordId: entry.recordId,
    taskId: entry.taskId,
    epochId: entry.epochId,
    stepId: entry.stepId,
    idempotencyKey: entry.idempotencyKey,
    stepKind: entry.stepKind,
    status: entry.status,
    identityFingerprint: entry.identityFingerprint,
    fingerprint: entry.fingerprint,
    ...(entry.input !== undefined ? { input: stripUndefined(entry.input) } : {}),
    ...(entry.result !== undefined ? { result: stripUndefined(entry.result) } : {}),
    ...(entry.error !== undefined ? { error: clampString(entry.error, 1000) } : {}),
    ...(entry.metadata && typeof entry.metadata === 'object'
      ? { metadata: stripUndefined(entry.metadata) }
      : {}),
    omegaCreatedAt,
    omegaUpdatedAt: entry.updatedAt,
    createdAt,
    updatedAt,
  };
  return stripUndefined(doc);
}

export async function listOmegaRunsWithAdapter(
  adapter: OmegaFirestoreAdapter,
  uid: string
): Promise<RecoveryRunView[]> {
  const docs = await adapter.listRuns(uid, MAX_LISTED_RUNS);
  return docs
    .sort((a, b) => b.omegaCreatedAt.localeCompare(a.omegaCreatedAt))
    .map((d) => ({
      ...d.runView,
      storageLabel: 'Firebase Firestore (atomic runTransaction)',
      storageEphemeral: false,
    }));
}

export async function loadOmegaRunWithAdapter(
  adapter: OmegaFirestoreAdapter,
  uid: string,
  runId: string
): Promise<{
  runDoc: OmegaRunDocument;
  hydratedState: HydratedOmegaSnapshot;
} | null> {
  const runDoc = await adapter.getRun(uid, runId);
  if (!runDoc) return null;
  const [cpDocs, journalDocs] = await Promise.all([
    adapter.listCheckpoints(uid, runId, MAX_SUBCOLLECTION_DOCS),
    adapter.listJournal(uid, runId, MAX_SUBCOLLECTION_DOCS),
  ]);
  const checkpoints = cpDocs
    .sort((a, b) => a.omegaCreatedAt.localeCompare(b.omegaCreatedAt))
    .map(checkpointDocToOmega);
  const journalEntries = journalDocs
    .sort((a, b) => a.omegaCreatedAt.localeCompare(b.omegaCreatedAt))
    .map(journalDocToOmega);

  return {
    runDoc,
    hydratedState: {
      runRecord: {
        ...runDoc.runRecord,
        checkpoints,
      },
      checkpoints,
      journalEntries,
    },
  };
}

export async function commitInitialRunWithAdapter(
  adapter: OmegaFirestoreAdapter,
  uid: string,
  response: ExecuteRecoveryResponse
): Promise<RecoveryRunView> {
  const { run, persistedSnapshot } = response;
  const runPath = omegaRunDocPath(uid, run.runId);
  const serverNow = adapter.serverTimestamp();

  await adapter.runTransaction(async (tx) => {
    const existing = await tx.get<OmegaRunDocument>(runPath);
    if (existing.exists) {
      throw new ConcurrentRunError(
        run.runId,
        `Recovery run "${run.runId}" already exists in Firestore.`
      );
    }

    const runDoc = buildRunDocument({
      uid,
      run: {
        ...run,
        storageLabel: 'Firebase Firestore (atomic runTransaction)',
        storageEphemeral: false,
      },
      runRecord: persistedSnapshot.runRecord,
      revision: 1,
      activeClaimId: null,
      activeClaimExpiresAt: null,
      createdAt: serverNow,
      updatedAt: serverNow,
      omegaCreatedAt: persistedSnapshot.runRecord.createdAt,
      omegaUpdatedAt: persistedSnapshot.runRecord.updatedAt,
    });
    tx.set(runPath, runDoc);

    for (const cp of persistedSnapshot.checkpoints) {
      tx.set(
        omegaCheckpointDocPath(uid, run.runId, cp.id),
        buildCheckpointDocument(uid, run.runId, cp, serverNow)
      );
    }

    for (const entry of persistedSnapshot.journalEntries) {
      tx.set(
        omegaJournalDocPath(uid, run.runId, entry.idempotencyKey),
        buildJournalDocument(
          uid,
          run.runId,
          entry,
          serverNow,
          serverNow,
          entry.createdAt
        )
      );
    }
  });

  return {
    ...run,
    storageLabel: 'Firebase Firestore (atomic runTransaction)',
    storageEphemeral: false,
  };
}

export async function claimRunLeaseWithAdapter(
  adapter: OmegaFirestoreAdapter,
  uid: string,
  runId: string,
  leaseMs: number = DEFAULT_RUN_LEASE_MS
): Promise<{ claimId: string; runDoc: OmegaRunDocument }> {
  const runPath = omegaRunDocPath(uid, runId);
  const claimId = adapter.makeClaimId();
  const nowMs = adapter.nowMs();
  const expiresAtIso = new Date(nowMs + leaseMs).toISOString();
  const serverNow = adapter.serverTimestamp();

  const claimedDoc = await adapter.runTransaction(async (tx) => {
    const snap = await tx.get<OmegaRunDocument>(runPath);
    if (!snap.exists) {
      throw new Error(`Recovery run "${runId}" not found in Firestore.`);
    }
    const current = snap.data()!;
    if (current.status === 'succeeded' || current.status === 'cancelled') {
      throw new TerminalRunError(runId, current.status);
    }
    if (
      current.status === 'running' &&
      current.activeClaimId &&
      current.activeClaimExpiresAt &&
      Date.parse(current.activeClaimExpiresAt) > nowMs
    ) {
      throw new ConcurrentRunError(
        runId,
        `Recovery run "${runId}" is already executing in another tab or request. Please wait for it to finish or retry shortly.`
      );
    }

    const updated: OmegaRunDocument = stripUndefined({
      ...current,
      status: 'running',
      revision: current.revision + 1,
      activeClaimId: claimId,
      activeClaimExpiresAt: expiresAtIso,
      omegaUpdatedAt: new Date(nowMs).toISOString(),
      updatedAt: serverNow,
    });
    tx.set(runPath, updated);
    return updated;
  });

  return { claimId, runDoc: claimedDoc };
}

export async function commitClaimedSnapshotWithAdapter(
  adapter: OmegaFirestoreAdapter,
  uid: string,
  runId: string,
  claimId: string,
  response: ExecuteRecoveryResponse
): Promise<RecoveryRunView> {
  const { run, persistedSnapshot } = response;
  const runPath = omegaRunDocPath(uid, runId);
  const serverNow = adapter.serverTimestamp();

  await adapter.runTransaction(async (tx) => {
    // Firestore rule: ALL reads before ANY writes inside a transaction!
    const parentSnap = await tx.get<OmegaRunDocument>(runPath);
    if (!parentSnap.exists) {
      throw new Error(`Recovery run "${runId}" not found in Firestore.`);
    }
    const existingParent = parentSnap.data()!;
    if (existingParent.status === 'succeeded' || existingParent.status === 'cancelled') {
      throw new TerminalRunError(runId, existingParent.status);
    }
    if (existingParent.activeClaimId !== claimId) {
      throw new ConcurrentRunError(
        runId,
        `Stale lease detected for run "${runId}": another worker reclaimed this run before commit. Discarding duplicate write.`
      );
    }

    const cpReads = await Promise.all(
      persistedSnapshot.checkpoints.map(async (cp) => ({
        cp,
        snap: await tx.get<OmegaCheckpointDocument>(
          omegaCheckpointDocPath(uid, runId, cp.id)
        ),
      }))
    );

    const journalReads = await Promise.all(
      persistedSnapshot.journalEntries.map(async (entry) => ({
        entry,
        snap: await tx.get<OmegaJournalDocument>(
          omegaJournalDocPath(uid, runId, entry.idempotencyKey)
        ),
      }))
    );

    // Validate legal journal transitions before writing anything
    for (const { entry, snap } of journalReads) {
      if (snap.exists) {
        const existingEntry = snap.data()!;
        if (!isLegalJournalTransition(existingEntry.status, entry.status)) {
          throw new IllegalJournalTransitionError(
            entry.idempotencyKey,
            existingEntry.status,
            entry.status
          );
        }
        if (existingEntry.identityFingerprint !== entry.identityFingerprint) {
          throw new Error(
            `Journal identity mismatch for "${entry.idempotencyKey}". Refusing unsafe replay commit.`
          );
        }
      }
    }

    // All reads and invariants passed — issue atomic writes
    const nextRunDoc = buildRunDocument({
      uid,
      run: {
        ...run,
        storageLabel: 'Firebase Firestore (atomic runTransaction)',
        storageEphemeral: false,
      },
      runRecord: persistedSnapshot.runRecord,
      revision: existingParent.revision + 1,
      activeClaimId: null,
      activeClaimExpiresAt: null,
      createdAt: existingParent.createdAt,
      updatedAt: serverNow,
      omegaCreatedAt: existingParent.omegaCreatedAt,
      omegaUpdatedAt: persistedSnapshot.runRecord.updatedAt,
    });
    tx.set(runPath, nextRunDoc);

    // Append-only checkpoints: never overwrite existing docs
    for (const { cp, snap } of cpReads) {
      if (!snap.exists) {
        tx.set(
          omegaCheckpointDocPath(uid, runId, cp.id),
          buildCheckpointDocument(uid, runId, cp, serverNow)
        );
      }
    }

    // Idempotent journal entries: create new or legally transition changed records
    for (const { entry, snap } of journalReads) {
      if (!snap.exists) {
        tx.set(
          omegaJournalDocPath(uid, runId, entry.idempotencyKey),
          buildJournalDocument(
            uid,
            runId,
            entry,
            serverNow,
            serverNow,
            entry.createdAt
          )
        );
      } else {
        const existingEntry = snap.data()!;
        const unchanged =
          existingEntry.status === entry.status &&
          existingEntry.fingerprint === entry.fingerprint;
        if (!unchanged) {
          tx.set(
            omegaJournalDocPath(uid, runId, entry.idempotencyKey),
            buildJournalDocument(
              uid,
              runId,
              entry,
              existingEntry.createdAt,
              serverNow,
              existingEntry.omegaCreatedAt
            )
          );
        }
      }
    }
  });

  return {
    ...run,
    storageLabel: 'Firebase Firestore (atomic runTransaction)',
    storageEphemeral: false,
  };
}

export async function releaseClaimOnErrorWithAdapter(
  adapter: OmegaFirestoreAdapter,
  uid: string,
  runId: string,
  claimId: string
): Promise<void> {
  const runPath = omegaRunDocPath(uid, runId);
  const nowIso = new Date(adapter.nowMs()).toISOString();
  const serverNow = adapter.serverTimestamp();

  try {
    await adapter.runTransaction(async (tx) => {
      const snap = await tx.get<OmegaRunDocument>(runPath);
      if (!snap.exists) return;
      const current = snap.data()!;
      if (current.status === 'succeeded' || current.status === 'cancelled') return;
      if (current.activeClaimId !== claimId) return;

      const restoredStatus: RecoveryRunStatus =
        current.runRecord.status === 'running' ? 'paused' : current.runRecord.status;

      tx.set(
        runPath,
        stripUndefined({
          ...current,
          status: restoredStatus,
          revision: current.revision + 1,
          activeClaimId: null,
          activeClaimExpiresAt: null,
          omegaUpdatedAt: nowIso,
          updatedAt: serverNow,
        })
      );
    });
  } catch {
    // Lease expires automatically after DEFAULT_RUN_LEASE_MS if releasing fails offline
  }
}

export async function startOmegaRunWithAdapter(
  adapter: OmegaFirestoreAdapter,
  execute: RecoveryExecutor,
  uid: string,
  params: {
    transactions: Transaction[];
    waitForApproval?: boolean;
    interruptAfterStep?: string;
    referenceDate?: string;
    sourceLabel?: string;
  }
): Promise<RecoveryRunView> {
  const response = await execute({
    mode: 'start',
    transactions: params.transactions,
    waitForApproval: params.waitForApproval ?? true,
    interruptAfterStep: params.interruptAfterStep,
    referenceDate: params.referenceDate,
    sourceLabel: params.sourceLabel ?? 'Firebase Workspace Ledger',
  });
  return commitInitialRunWithAdapter(adapter, uid, response);
}

export async function resumeOmegaRunWithAdapter(
  adapter: OmegaFirestoreAdapter,
  execute: RecoveryExecutor,
  uid: string,
  runId: string,
  leaseMs: number = DEFAULT_RUN_LEASE_MS
): Promise<RecoveryRunView> {
  const { claimId } = await claimRunLeaseWithAdapter(adapter, uid, runId, leaseMs);
  try {
    const loaded = await loadOmegaRunWithAdapter(adapter, uid, runId);
    if (!loaded) {
      throw new Error(`Recovery run "${runId}" disappeared during hydration.`);
    }
    const response = await execute({
      mode: 'resume',
      hydratedState: loaded.hydratedState,
      claimId,
    });
    return await commitClaimedSnapshotWithAdapter(adapter, uid, runId, claimId, response);
  } catch (err) {
    if (!(err instanceof ConcurrentRunError) && !(err instanceof TerminalRunError)) {
      await releaseClaimOnErrorWithAdapter(adapter, uid, runId, claimId);
    }
    throw err;
  }
}

export async function approveOmegaRunWithAdapter(
  adapter: OmegaFirestoreAdapter,
  execute: RecoveryExecutor,
  uid: string,
  runId: string,
  decisions: Record<string, RecoveryDecision>,
  note?: string,
  leaseMs: number = DEFAULT_RUN_LEASE_MS
): Promise<RecoveryRunView> {
  const { claimId } = await claimRunLeaseWithAdapter(adapter, uid, runId, leaseMs);
  try {
    const loaded = await loadOmegaRunWithAdapter(adapter, uid, runId);
    if (!loaded) {
      throw new Error(`Recovery run "${runId}" disappeared during hydration.`);
    }
    const response = await execute({
      mode: 'approve',
      hydratedState: loaded.hydratedState,
      claimId,
      decisions,
      note,
    });
    return await commitClaimedSnapshotWithAdapter(adapter, uid, runId, claimId, response);
  } catch (err) {
    if (!(err instanceof ConcurrentRunError) && !(err instanceof TerminalRunError)) {
      await releaseClaimOnErrorWithAdapter(adapter, uid, runId, claimId);
    }
    throw err;
  }
}
