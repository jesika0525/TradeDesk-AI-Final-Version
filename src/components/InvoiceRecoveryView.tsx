import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Database,
  FileCheck2,
  PauseCircle,
  Play,
  RefreshCw,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import type {
  RecoveryDecision,
  RecoveryRunStatus,
  RecoveryRunView,
  RecoveryStatusResponse,
  Transaction,
} from '../types';
import {
  approveFirestoreOmegaRun,
  listFirestoreOmegaRuns,
  resumeFirestoreOmegaRun,
  startFirestoreOmegaRun,
} from '../lib/omegaFirestoreClient';
import { formatCurrency } from '../utils/businessMetrics';

interface InvoiceRecoveryViewProps {
  transactions: Transaction[];
  hasCloudUser: boolean;
  userId: string | null;
  onSignIn: () => void;
}

const STATUS_META: Record<
  RecoveryRunStatus,
  { label: string; color: string; bg: string }
> = {
  queued: { label: 'Queued', color: 'text-[#94A3B8]', bg: 'bg-[#172033]' },
  running: { label: 'Running', color: 'text-[#60A5FA]', bg: 'bg-[#172554]' },
  paused: { label: 'Interrupted · Resumable', color: 'text-[#FBBF24]', bg: 'bg-[#451A03]/60' },
  waiting_for_input: {
    label: 'Awaiting Approval',
    color: 'text-[#FBBF24]',
    bg: 'bg-[#451A03]/60',
  },
  succeeded: { label: 'Completed', color: 'text-[#34D399]', bg: 'bg-[#064E3B]/50' },
  failed: { label: 'Failed', color: 'text-[#F87171]', bg: 'bg-[#450A0A]/60' },
  cancelled: { label: 'Cancelled', color: 'text-[#94A3B8]', bg: 'bg-[#172033]' },
};

function priorityColor(priority: string): string {
  if (priority === 'Critical') return 'text-[#F87171]';
  if (priority === 'High') return 'text-[#FB923C]';
  if (priority === 'Medium') return 'text-[#FBBF24]';
  return 'text-[#60A5FA]';
}

function stepBadge(status: string) {
  if (status === 'succeeded') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-[#34D399]">
        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
        Journaled
      </span>
    );
  }
  if (status === 'interrupted') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-[#FBBF24]">
        <PauseCircle className="w-3.5 h-3.5" aria-hidden="true" />
        Paused boundary
      </span>
    );
  }
  if (status === 'awaiting_approval') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-[#FBBF24]">
        <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
        Approval gate
      </span>
    );
  }
  if (status === 'failed') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-[#F87171]">
        <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
        Failed
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-[#8193AC]">
      <Clock className="w-3.5 h-3.5" aria-hidden="true" />
      Pending
    </span>
  );
}

export function InvoiceRecoveryView({
  transactions,
  hasCloudUser,
  userId,
  onSignIn,
}: InvoiceRecoveryViewProps) {
  const [statusInfo, setStatusInfo] = useState<RecoveryStatusResponse | null>(null);
  const [runs, setRuns] = useState<RecoveryRunView[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [decisions, setDecisions] = useState<Record<string, RecoveryDecision>>({});
  const [approvalNote, setApprovalNote] = useState('');

  const usingFirestore = Boolean(userId);
  const unpaidPreview = transactions.filter(
    (t) => t.type === 'Income' && (t.status === 'Pending' || t.status === 'Overdue')
  );
  const selectedRun = runs.find((r) => r.runId === selectedRunId) ?? runs[0] ?? null;

  const fetchState = useCallback(async (keepSelection?: string) => {
    setError('');
    setLoading(true);
    try {
      const statusPromise = fetch('/api/omega/recovery/status')
        .then((res) => (res.ok ? (res.json() as Promise<RecoveryStatusResponse>) : null))
        .catch(() => null);

      let list: RecoveryRunView[] = [];
      if (userId) {
        const [sData, firestoreRuns] = await Promise.all([
          statusPromise,
          listFirestoreOmegaRuns(userId),
        ]);
        if (sData) setStatusInfo(sData);
        list = firestoreRuns;
      } else {
        const [sData, runsRes] = await Promise.all([
          statusPromise,
          fetch('/api/omega/recovery/runs'),
        ]);
        if (sData) setStatusInfo(sData);
        if (!runsRes.ok) {
          const errData = (await runsRes.json().catch(() => ({}))) as { error?: string };
          setError(errData.error || 'Unable to load Omega recovery runs.');
          return;
        }
        const rData = (await runsRes.json()) as { runs?: RecoveryRunView[] };
        list = Array.isArray(rData.runs) ? rData.runs : [];
      }

      setRuns(list);
      if (keepSelection && list.some((r) => r.runId === keepSelection)) {
        setSelectedRunId(keepSelection);
      } else if (list.length > 0) {
        setSelectedRunId((prev) =>
          prev && list.some((r) => r.runId === prev) ? prev : list[0].runId
        );
      } else {
        setSelectedRunId(null);
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Unable to reach the Omega recovery storage backend.';
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    void fetchState();
  }, [fetchState]);

  useEffect(() => {
    if (!selectedRun) return;
    const next: Record<string, RecoveryDecision> = {};
    for (const action of selectedRun.followUpActions) {
      next[action.id] = action.decision === 'pending' ? 'approved' : action.decision;
    }
    setDecisions(next);
  }, [selectedRun?.runId, selectedRun?.status]);

  async function startRun(interruptDemo: boolean) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      let created: RecoveryRunView;
      if (userId) {
        created = await startFirestoreOmegaRun(userId, {
          transactions,
          waitForApproval: true,
          interruptAfterStep: interruptDemo ? 'identify_overdue' : undefined,
          sourceLabel: 'Firebase Workspace Ledger',
        });
      } else {
        const response = await fetch('/api/omega/recovery/runs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            transactions,
            waitForApproval: true,
            interruptAfterStep: interruptDemo ? 'identify_overdue' : undefined,
            sourceLabel: hasCloudUser ? 'Firebase Workspace Ledger' : 'Local Demo Workspace Ledger',
          }),
        });
        const data = (await response.json()) as { run?: RecoveryRunView; error?: string };
        if (!response.ok || !data.run) {
          setError(data.error || 'Failed to start Invoice Recovery Agent run.');
          return;
        }
        created = data.run;
      }
      setRuns((prev) => [created, ...prev.filter((r) => r.runId !== created.runId)]);
      setSelectedRunId(created.runId);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Network error while starting Omega durable run.'
      );
    } finally {
      setBusy(false);
    }
  }

  async function resumeRun(runId: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      let updated: RecoveryRunView;
      if (userId) {
        updated = await resumeFirestoreOmegaRun(userId, runId);
      } else {
        const response = await fetch(`/api/omega/recovery/runs/${encodeURIComponent(runId)}/resume`, {
          method: 'POST',
        });
        const data = (await response.json()) as { run?: RecoveryRunView; error?: string };
        if (!response.ok || !data.run) {
          setError(data.error || 'Failed to resume interrupted run.');
          return;
        }
        updated = data.run;
      }
      setRuns((prev) => prev.map((r) => (r.runId === updated.runId ? updated : r)));
      setSelectedRunId(updated.runId);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Network error while resuming Omega durable run.'
      );
    } finally {
      setBusy(false);
    }
  }

  async function submitDecisions(runId: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      let updated: RecoveryRunView;
      if (userId) {
        updated = await approveFirestoreOmegaRun(
          userId,
          runId,
          decisions,
          approvalNote.trim() || undefined
        );
      } else {
        const response = await fetch(`/api/omega/recovery/runs/${encodeURIComponent(runId)}/approve`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            decisions,
            note: approvalNote.trim() || undefined,
          }),
        });
        const data = (await response.json()) as { run?: RecoveryRunView; error?: string };
        if (!response.ok || !data.run) {
          setError(data.error || 'Failed to submit human approval decisions.');
          return;
        }
        updated = data.run;
      }
      setRuns((prev) => prev.map((r) => (r.runId === updated.runId ? updated : r)));
      setSelectedRunId(updated.runId);
      setApprovalNote('');
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Network error while finalizing recovery report.'
      );
    } finally {
      setBusy(false);
    }
  }

  const unpaidTotal = unpaidPreview.reduce((sum, tx) => sum + tx.amount, 0);
  const overdueCount = unpaidPreview.filter((tx) => tx.status === 'Overdue').length;

  return (
    <div className="space-y-6">
      {/* Architecture banner clearly distinguishing Omega from local guardrails */}
      <section className="bg-[#111827] border border-[#222E42] rounded-lg p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-[#F1F5F9]">
              TradeDesk Invoice Recovery Agent
            </h2>
            <span className="text-[11px] font-mono text-[#60A5FA] bg-[#172554] px-2 py-0.5 rounded border border-[#3B82F6]/30">
              Future AGI Omega v{statusInfo?.omegaCoreVersion ?? '1.17.3'}
            </span>
          </div>
          <p className="text-sm text-[#94A3B8] max-w-3xl">
            Durable execution agent powered by official{' '}
            <span className="font-mono text-xs text-[#CBD5E1]">@future-agi/omega-core</span> and{' '}
            <span className="font-mono text-xs text-[#CBD5E1]">@future-agi/omega-sdk</span>.
            Progress is journaled per step for crash-safe resumption. Consequential actions pause for human approval — no messages are sent and no payments are processed automatically.
          </p>
          <p className="text-xs text-[#8193AC]">
            Guardrail separation: Draft screening uses TradeDesk&apos;s local guardrail rubric; Omega handles durable runs, step journaling, and approval checkpoints.{' '}
            Storage:{' '}
            {usingFirestore
              ? 'Firebase Firestore (atomic runTransaction + lease fencing).'
              : statusInfo?.storageLabel
                ? `Local Demo Mode — ${statusInfo.storageLabel}.`
                : 'Local Demo Mode.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={busy}
            onClick={() => void startRun(false)}
            className="px-4 py-2 text-xs font-medium text-white bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-50 rounded-md inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" aria-hidden="true" />
            Run recovery agent
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void startRun(true)}
            className="px-3.5 py-2 text-xs font-medium text-[#FBBF24] bg-[#451A03]/40 hover:bg-[#451A03]/70 border border-[#92400E]/60 disabled:opacity-50 rounded-md inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <PauseCircle className="w-3.5 h-3.5" aria-hidden="true" />
            Run interruption demo
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void fetchState(selectedRun?.runId)}
            aria-label="Refresh recovery runs"
            className="p-2 text-[#94A3B8] hover:text-[#F1F5F9] bg-[#172033] border border-[#334155] rounded-md transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          </button>
        </div>
      </section>

      {usingFirestore ? (
        <div
          role="status"
          className="px-4 py-3 text-xs text-[#6EE7B7] bg-[#064E3B]/35 border border-[#059669]/50 rounded-md flex items-start gap-2"
        >
          <Database className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            Durable recovery persistence is active in <span className="font-mono">Firebase Firestore</span> with atomic <span className="font-mono">runTransaction</span> lease locking, append-only checkpoints, and idempotent step journals. Runs survive server restarts and new serverless instances.
          </span>
        </div>
      ) : (
        <div
          role="status"
          className="px-4 py-3 text-xs text-[#FCD34D] bg-[#451A03]/40 border border-[#92400E]/60 rounded-md flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Signed out — running in local demo mode ({statusInfo?.storageLabel ?? 'ephemeral server file store'}). Sign in with Google to save durable runs, checkpoints, and journals in Firebase Firestore across restarts and serverless instances.
            </span>
          </div>
          <button
            type="button"
            onClick={onSignIn}
            className="px-3 py-1.5 text-xs font-medium text-[#0B0F17] bg-[#FBBF24] hover:bg-[#F59E0B] rounded-md whitespace-nowrap shrink-0 transition-colors"
          >
            Sign in for Firestore sync
          </button>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="px-4 py-3 text-xs font-medium text-[#FCA5A5] bg-[#450A0A]/50 border border-[#7F1D1D] rounded-md"
        >
          {error}
        </div>
      )}

      {/* Summary metrics */}
      <section className="grid grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-[#111827] border border-[#222E42] rounded-lg p-5">
          <p className="text-xs font-medium text-[#8193AC]">Unpaid ledger invoices</p>
          <p className="mt-2 font-display text-2xl font-semibold tracking-tight text-[#F1F5F9] tabular-nums">
            {unpaidPreview.length}
          </p>
          <p className="mt-1 text-xs text-[#8193AC] tabular-nums">
            {formatCurrency(unpaidTotal)} total exposure
          </p>
        </div>
        <div className="bg-[#111827] border border-[#222E42] rounded-lg p-5">
          <p className="text-xs font-medium text-[#8193AC]">Flagged overdue</p>
          <p className="mt-2 font-display text-2xl font-semibold tracking-tight text-[#F87171] tabular-nums">
            {selectedRun ? selectedRun.counts.overdueCount : overdueCount}
          </p>
          <p className="mt-1 text-xs text-[#8193AC] tabular-nums">
            {selectedRun
              ? `${formatCurrency(selectedRun.counts.overdueAmount)} overdue`
              : 'Run agent for due-date analysis'}
          </p>
        </div>
        <div className="bg-[#111827] border border-[#222E42] rounded-lg p-5">
          <p className="text-xs font-medium text-[#8193AC]">Durable runs stored</p>
          <p className="mt-2 font-display text-2xl font-semibold tracking-tight text-[#60A5FA] tabular-nums">
            {runs.length}
          </p>
          <p className="mt-1 text-xs text-[#8193AC]">
            {selectedRun?.lastEpochStats
              ? `Last pass: ${selectedRun.lastEpochStats.replayed} replayed, ${selectedRun.lastEpochStats.executed} executed`
              : 'Journal-backed idempotency'}
          </p>
        </div>
        <div className="bg-[#111827] border border-[#222E42] rounded-lg p-5">
          <p className="text-xs font-medium text-[#8193AC]">Auto-sent / charged</p>
          <p className="mt-2 font-display text-2xl font-semibold tracking-tight text-[#34D399] tabular-nums">
            0
          </p>
          <p className="mt-1 text-xs text-[#8193AC]">Strict human approval enforced</p>
        </div>
      </section>

      {loading ? (
        <div className="h-56 bg-[#111827] border border-[#222E42] rounded-lg animate-pulse" />
      ) : runs.length === 0 ? (
        <section className="bg-[#111827] border border-[#222E42] rounded-lg p-8 text-center space-y-3">
          <FileCheck2 className="w-8 h-8 text-[#60A5FA] mx-auto" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-[#F1F5F9]">No durable recovery runs yet</h3>
          <p className="text-xs text-[#94A3B8] max-w-md mx-auto">
            Click <strong className="text-[#F1F5F9]">Run recovery agent</strong> to analyze unpaid INR invoices and pause for approval, or{' '}
            <strong className="text-[#FBBF24]">Run interruption demo</strong> to test real mid-run checkpoint recovery without repeating completed steps.
          </p>
        </section>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          {/* Left: Run History */}
          <aside className="xl:col-span-4 xl:sticky xl:top-20 xl:self-start space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#8193AC]">
              Durable Run History
            </h3>
            <div className="space-y-2">
              {runs.map((run) => {
                const meta = STATUS_META[run.status] ?? STATUS_META.queued;
                const active = selectedRun?.runId === run.runId;
                return (
                  <button
                    key={run.runId}
                    type="button"
                    onClick={() => setSelectedRunId(run.runId)}
                    className={`w-full text-left p-3.5 rounded-lg border transition-colors ${
                      active
                        ? 'bg-[#172033] border-[#3B82F6]'
                        : 'bg-[#111827] border-[#222E42] hover:bg-[#172033]/60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs text-[#F1F5F9] truncate">
                        {run.runId}
                      </span>
                      <span className={`text-[11px] font-medium px-2 py-0.5 rounded shrink-0 ${meta.bg} ${meta.color}`}>
                        {meta.label}
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs text-[#94A3B8] tabular-nums">
                      {run.counts.completedSteps}/{run.counts.totalSteps} steps journaled ·{' '}
                      {run.counts.overdueCount} overdue
                    </p>
                    <p className="mt-0.5 font-mono text-[11px] text-[#8193AC]">
                      {new Date(run.updatedAt).toLocaleString('en-IN')}
                    </p>
                  </button>
                );
              })}
            </div>
          </aside>

          {/* Right: Active Run Inspector */}
          {selectedRun && (
            <div className="xl:col-span-8 space-y-5">
              {/* Run header + Recovery Action */}
              <section className="bg-[#111827] border border-[#222E42] rounded-lg p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-mono text-sm font-semibold text-[#F1F5F9]">
                        {selectedRun.runId}
                      </h3>
                      <span
                        className={`text-xs font-medium px-2.5 py-0.5 rounded ${STATUS_META[selectedRun.status].bg} ${STATUS_META[selectedRun.status].color}`}
                      >
                        {STATUS_META[selectedRun.status].label}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-[#8193AC] font-mono">
                      Task: {selectedRun.taskId} · Epoch: {selectedRun.epochId} · Planner: {selectedRun.recoveryPlan.decision}
                    </p>
                  </div>

                  {(selectedRun.status === 'paused' || selectedRun.status === 'failed') && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void resumeRun(selectedRun.runId)}
                      className="px-4 py-2 text-xs font-medium text-[#0B0F17] bg-[#FBBF24] hover:bg-[#F59E0B] disabled:opacity-50 rounded-md inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                    >
                      <Play className="w-3.5 h-3.5" aria-hidden="true" />
                      Resume from checkpoint
                    </button>
                  )}
                </div>

                {selectedRun.error && (
                  <p className="text-xs text-[#FCA5A5] bg-[#450A0A]/50 border border-[#7F1D1D] rounded-md px-3 py-2">
                    {selectedRun.error}
                  </p>
                )}

                {selectedRun.lastEpochStats && (
                  <div className="grid grid-cols-3 gap-3 text-xs">
                    <div className="bg-[#0B0F17] border border-[#222E42] rounded-md px-3 py-2">
                      <span className="text-[#8193AC]">Replayed (skipped)</span>
                      <p className="font-mono text-sm font-semibold text-[#34D399] tabular-nums mt-0.5">
                        {selectedRun.lastEpochStats.replayed}
                      </p>
                    </div>
                    <div className="bg-[#0B0F17] border border-[#222E42] rounded-md px-3 py-2">
                      <span className="text-[#8193AC]">Executed fresh</span>
                      <p className="font-mono text-sm font-semibold text-[#60A5FA] tabular-nums mt-0.5">
                        {selectedRun.lastEpochStats.executed}
                      </p>
                    </div>
                    <div className="bg-[#0B0F17] border border-[#222E42] rounded-md px-3 py-2">
                      <span className="text-[#8193AC]">Journal entries</span>
                      <p className="font-mono text-sm font-semibold text-[#F1F5F9] tabular-nums mt-0.5">
                        {selectedRun.counts.completedSteps}/{selectedRun.counts.totalSteps}
                      </p>
                    </div>
                  </div>
                )}

                {/* Durable step timeline */}
                <div className="divide-y divide-[#222E42] border border-[#222E42] rounded-md overflow-hidden">
                  {selectedRun.steps.map((step) => (
                    <div
                      key={step.stepId}
                      className="px-4 py-3 bg-[#0B0F17]/60 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-[#F1F5F9]">
                          <span className="font-mono text-[#8193AC] mr-2">0{step.sequence}</span>
                          {step.label}
                        </p>
                        <p className="text-xs text-[#94A3B8] mt-0.5">{step.summary}</p>
                        {step.idempotencyKey && (
                          <p className="font-mono text-[10px] text-[#64748B] mt-0.5 truncate">
                            key: {step.idempotencyKey}
                          </p>
                        )}
                      </div>
                      <div className="shrink-0">{stepBadge(step.status)}</div>
                    </div>
                  ))}
                </div>
              </section>

              {/* Human Approval Queue */}
              {selectedRun.followUpActions.length > 0 && (
                <section className="bg-[#111827] border border-[#222E42] rounded-lg p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-[#F1F5F9]">
                        Recommended Follow-Up Actions (Human Approval Gate)
                      </h3>
                      <p className="text-xs text-[#94A3B8] mt-0.5">
                        Approving marks a draft ready for manual send. TradeDesk AI never emails customers or processes payments automatically.
                      </p>
                    </div>
                  </div>

                  <div className="space-y-3">
                    {selectedRun.followUpActions.map((action) => {
                      const currentDecision =
                        selectedRun.status === 'waiting_for_input'
                          ? (decisions[action.id] ?? 'approved')
                          : action.decision;
                      return (
                        <div
                          key={action.id}
                          className="p-4 bg-[#0B0F17] border border-[#222E42] rounded-lg space-y-2.5"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono text-xs font-semibold text-[#F1F5F9]">
                                  {action.invoiceRef}
                                </span>
                                <span className="text-xs text-[#CBD5E1]">{action.counterparty}</span>
                                <span className={`text-xs font-semibold ${priorityColor(action.priority)}`}>
                                  {action.priority}
                                </span>
                              </div>
                              <p className="text-xs text-[#8193AC] mt-0.5 tabular-nums">
                                {formatCurrency(action.amount)} ·{' '}
                                {action.daysPastDue > 0 ? `${action.daysPastDue}d overdue` : 'Upcoming'} ·{' '}
                                {action.channel} · Guardrail: {action.guardrailVerdict} (local rubric)
                              </p>
                            </div>

                            {selectedRun.status === 'waiting_for_input' ? (
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setDecisions((prev) => ({ ...prev, [action.id]: 'approved' }))
                                  }
                                  className={`px-2.5 py-1 text-xs font-medium rounded border transition-colors ${
                                    currentDecision === 'approved'
                                      ? 'bg-[#064E3B]/70 border-[#10B981] text-[#34D399]'
                                      : 'bg-[#172033] border-[#334155] text-[#94A3B8] hover:text-[#F1F5F9]'
                                  }`}
                                >
                                  Approve draft
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setDecisions((prev) => ({ ...prev, [action.id]: 'rejected' }))
                                  }
                                  className={`px-2.5 py-1 text-xs font-medium rounded border transition-colors ${
                                    currentDecision === 'rejected'
                                      ? 'bg-[#450A0A]/80 border-[#EF4444] text-[#FCA5A5]'
                                      : 'bg-[#172033] border-[#334155] text-[#94A3B8] hover:text-[#F1F5F9]'
                                  }`}
                                >
                                  Reject
                                </button>
                              </div>
                            ) : (
                              <span
                                className={`text-xs font-medium px-2 py-0.5 rounded ${
                                  action.decision === 'approved'
                                    ? 'bg-[#064E3B]/50 text-[#34D399]'
                                    : action.decision === 'rejected'
                                      ? 'bg-[#450A0A]/50 text-[#FCA5A5]'
                                      : 'bg-[#172033] text-[#94A3B8]'
                                }`}
                              >
                                {action.decision === 'approved'
                                  ? 'Approved for manual send'
                                  : action.decision === 'rejected'
                                    ? 'Rejected'
                                    : 'Pending'}
                              </span>
                            )}
                          </div>
                          <p className="text-xs font-medium text-[#CBD5E1]">{action.subject}</p>
                          <p className="text-xs text-[#94A3B8] leading-relaxed">
                            {action.draftMessage}
                          </p>
                        </div>
                      );
                    })}
                  </div>

                  {selectedRun.status === 'waiting_for_input' && (
                    <div className="pt-2 border-t border-[#222E42] flex flex-col sm:flex-row gap-3">
                      <input
                        type="text"
                        value={approvalNote}
                        onChange={(e) => setApprovalNote(e.target.value)}
                        placeholder="Optional reviewer note (recorded in durable audit trail)"
                        className="flex-1 px-3 py-2 text-xs text-[#F1F5F9] placeholder-[#64748B] bg-[#0B0F17] border border-[#334155] rounded-md focus:outline-none focus:ring-2 focus:ring-[#3B82F6]"
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void submitDecisions(selectedRun.runId)}
                        className="px-4 py-2 text-xs font-medium text-white bg-[#10B981] hover:bg-[#059669] disabled:opacity-50 rounded-md whitespace-nowrap transition-colors"
                      >
                        Confirm decisions &amp; finalize report
                      </button>
                    </div>
                  )}
                </section>
              )}

              {/* Final Activity Report */}
              {selectedRun.report && (
                <section className="bg-[#111827] border border-[#10B981]/40 rounded-lg p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-[#34D399]">
                      Final Recovery Activity Report
                    </h3>
                    <span className="font-mono text-[11px] text-[#8193AC]">
                      {new Date(selectedRun.report.generatedAt).toLocaleString('en-IN')}
                    </span>
                  </div>
                  <p className="text-sm text-[#F1F5F9] leading-relaxed">
                    {selectedRun.report.summary}
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs pt-1">
                    <div className="bg-[#0B0F17] border border-[#222E42] rounded p-3">
                      <span className="text-[#8193AC]">Outstanding</span>
                      <p className="font-mono text-sm font-semibold text-[#F1F5F9] mt-0.5 tabular-nums">
                        {formatCurrency(selectedRun.report.totalOutstandingAmount)}
                      </p>
                    </div>
                    <div className="bg-[#0B0F17] border border-[#222E42] rounded p-3">
                      <span className="text-[#8193AC]">Overdue</span>
                      <p className="font-mono text-sm font-semibold text-[#F87171] mt-0.5 tabular-nums">
                        {formatCurrency(selectedRun.report.overdueAmount)}
                      </p>
                    </div>
                    <div className="bg-[#0B0F17] border border-[#222E42] rounded p-3">
                      <span className="text-[#8193AC]">Approved drafts</span>
                      <p className="font-mono text-sm font-semibold text-[#34D399] mt-0.5 tabular-nums">
                        {selectedRun.report.approvedActionsCount}
                      </p>
                    </div>
                    <div className="bg-[#0B0F17] border border-[#222E42] rounded p-3">
                      <span className="text-[#8193AC]">Auto-sent / paid</span>
                      <p className="font-mono text-sm font-semibold text-[#34D399] mt-0.5 tabular-nums">
                        {selectedRun.report.messagesAutoSent} / {selectedRun.report.paymentsProcessed}
                      </p>
                    </div>
                  </div>
                  {selectedRun.report.recommendedNextSteps.length > 0 && (
                    <ul className="space-y-1 pt-2 border-t border-[#222E42]">
                      {selectedRun.report.recommendedNextSteps.map((line, i) => (
                        <li key={i} className="text-xs text-[#CBD5E1]">
                          • {line}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              )}

              {/* Checkpoints Audit Log */}
              <section className="bg-[#111827] border border-[#222E42] rounded-lg p-5 space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#8193AC]">
                  Omega Durable Checkpoints ({selectedRun.checkpoints.length})
                </h3>
                <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                  {selectedRun.checkpoints.map((cp) => (
                    <div
                      key={cp.id}
                      className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 text-xs border-b border-[#222E42] pb-2 last:border-b-0 last:pb-0"
                    >
                      <span className="text-[#CBD5E1]">
                        <span className="font-mono text-[11px] text-[#60A5FA] mr-2">
                          {cp.status}
                        </span>
                        {cp.reason}
                      </span>
                      <span className="font-mono text-[10px] text-[#64748B] shrink-0">
                        {new Date(cp.createdAt).toLocaleTimeString('en-IN')}
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
