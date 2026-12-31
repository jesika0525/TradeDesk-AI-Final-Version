import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  ConcurrentRunError,
  TerminalRunError,
  approveOmegaRunWithAdapter,
  listOmegaRunsWithAdapter,
  resumeOmegaRunWithAdapter,
  startOmegaRunWithAdapter,
  type DocSnapshotLike,
  type ExecuteRecoveryRequest,
  type ExecuteRecoveryResponse,
  type OmegaCheckpointDocument,
  type OmegaFirestoreAdapter,
  type OmegaJournalDocument,
  type OmegaRunDocument,
  type TransactionContextLike,
} from './omegaFirestoreStore';
import type { RecoveryDecision, RecoveryRunView, Transaction } from '../types';

function makeBrowserClaimId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `claim-${crypto.randomUUID()}`;
  }
  return `claim-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

const browserFirestoreAdapter: OmegaFirestoreAdapter = {
  serverTimestamp: () => serverTimestamp(),
  nowMs: () => Date.now(),
  makeClaimId: makeBrowserClaimId,

  async runTransaction<T>(fn: (tx: TransactionContextLike) => Promise<T>): Promise<T> {
    return runTransaction(db, async (firestoreTx) => {
      const ctx: TransactionContextLike = {
        async get<D = Record<string, unknown>>(path: string): Promise<DocSnapshotLike<D>> {
          const ref = doc(db, path);
          const snap = await firestoreTx.get(ref);
          return {
            exists: snap.exists(),
            id: snap.id,
            data: () => snap.data() as D | undefined,
          };
        },
        set<D = Record<string, unknown>>(path: string, data: D): void {
          const ref = doc(db, path);
          firestoreTx.set(ref, data as Record<string, unknown>);
        },
      };
      return fn(ctx);
    });
  },

  async listRuns(uid: string, maxDocs: number): Promise<OmegaRunDocument[]> {
    const colPath = `users/${uid}/omegaRuns`;
    try {
      const q = query(
        collection(db, colPath),
        where('ownerId', '==', uid),
        limit(maxDocs)
      );
      const snap = await getDocs(q);
      return snap.docs.map((d) => d.data() as OmegaRunDocument);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, colPath);
    }
  },

  async getRun(uid: string, runId: string): Promise<OmegaRunDocument | null> {
    const docPath = `users/${uid}/omegaRuns/${runId}`;
    try {
      const snap = await getDoc(doc(db, docPath));
      return snap.exists() ? (snap.data() as OmegaRunDocument) : null;
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, docPath);
    }
  },

  async listCheckpoints(
    uid: string,
    runId: string,
    maxDocs: number
  ): Promise<OmegaCheckpointDocument[]> {
    const colPath = `users/${uid}/omegaRuns/${runId}/checkpoints`;
    try {
      const q = query(
        collection(db, colPath),
        where('ownerId', '==', uid),
        limit(maxDocs)
      );
      const snap = await getDocs(q);
      return snap.docs.map((d) => d.data() as OmegaCheckpointDocument);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, colPath);
    }
  },

  async listJournal(
    uid: string,
    runId: string,
    maxDocs: number
  ): Promise<OmegaJournalDocument[]> {
    const colPath = `users/${uid}/omegaRuns/${runId}/journal`;
    try {
      const q = query(
        collection(db, colPath),
        where('ownerId', '==', uid),
        limit(maxDocs)
      );
      const snap = await getDocs(q);
      return snap.docs.map((d) => d.data() as OmegaJournalDocument);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, colPath);
    }
  },
};

async function executeViaServerApi(
  payload: ExecuteRecoveryRequest
): Promise<ExecuteRecoveryResponse> {
  const response = await fetch('/api/omega/recovery/execute', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await response.json().catch(() => ({}))) as Partial<ExecuteRecoveryResponse> & {
    error?: string;
  };
  if (!response.ok || !data.run || !data.persistedSnapshot) {
    throw new Error(data.error || 'Stateless Omega recovery API request failed.');
  }
  return data as ExecuteRecoveryResponse;
}

export async function listFirestoreOmegaRuns(uid: string): Promise<RecoveryRunView[]> {
  return listOmegaRunsWithAdapter(browserFirestoreAdapter, uid);
}

export async function startFirestoreOmegaRun(
  uid: string,
  params: {
    transactions: Transaction[];
    waitForApproval?: boolean;
    interruptAfterStep?: string;
    referenceDate?: string;
    sourceLabel?: string;
  }
): Promise<RecoveryRunView> {
  try {
    return await startOmegaRunWithAdapter(
      browserFirestoreAdapter,
      executeViaServerApi,
      uid,
      params
    );
  } catch (err) {
    if (err instanceof ConcurrentRunError || err instanceof TerminalRunError) {
      throw err;
    }
    throw err;
  }
}

export async function resumeFirestoreOmegaRun(
  uid: string,
  runId: string
): Promise<RecoveryRunView> {
  return resumeOmegaRunWithAdapter(
    browserFirestoreAdapter,
    executeViaServerApi,
    uid,
    runId
  );
}

export async function approveFirestoreOmegaRun(
  uid: string,
  runId: string,
  decisions: Record<string, RecoveryDecision>,
  note?: string
): Promise<RecoveryRunView> {
  return approveOmegaRunWithAdapter(
    browserFirestoreAdapter,
    executeViaServerApi,
    uid,
    runId,
    decisions,
    note
  );
}

export { ConcurrentRunError, TerminalRunError };
