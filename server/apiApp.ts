import express, { type Request, type Response } from 'express';
import crypto from 'crypto';
import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import {
  DEFAULT_GUARDRAIL_POLICY,
  evaluateGuardrails,
} from '../src/utils/futureAgiGuardrails.js';
import type {
  AiTrace,
  GuardrailEngine,
  GuardrailRuleResult,
  TraceSpan,
} from '../src/types.js';
import {
  OMEGA_RECOVERY_AGENT_ID,
  RECOVERY_STEP_IDS,
  executeStatelessRecovery,
  getInvoiceRecoveryService,
  isValidRecoveryRunId,
  type HydratedOmegaState,
  type RecoveryStepId,
} from './invoiceRecoveryAgent.js';

const DEFAULT_FI_BASE_URL = 'https://api.futureagi.com';
const GEMINI_MODEL = 'gemini-helium';

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function resolveFutureAgiUrl(): string | null {
  const raw = process.env.FI_BASE_URL?.trim() || DEFAULT_FI_BASE_URL;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '169.254.169.254' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

function getFutureAgiCredentials(): {
  apiKey: string;
  secretKey: string;
  baseUrl: string;
} | null {
  const apiKey = process.env.FI_API_KEY?.trim() || '';
  const secretKey = process.env.FI_SECRET_KEY?.trim() || '';
  const baseUrl = resolveFutureAgiUrl();
  if (!apiKey || !secretKey || !baseUrl) return null;
  return { apiKey, secretKey, baseUrl };
}

const PolicySchema = z.object({
  piiMasking: z.boolean().default(DEFAULT_GUARDRAIL_POLICY.piiMasking),
  toxicityFilter: z.boolean().default(DEFAULT_GUARDRAIL_POLICY.toxicityFilter),
  promptInjectionShield: z
    .boolean()
    .default(DEFAULT_GUARDRAIL_POLICY.promptInjectionShield),
  financialPromiseGuard: z
    .boolean()
    .default(DEFAULT_GUARDRAIL_POLICY.financialPromiseGuard),
  groundingThreshold: z
    .number()
    .min(0)
    .max(100)
    .default(DEFAULT_GUARDRAIL_POLICY.groundingThreshold),
});

const ProtectRequestSchema = z.object({
  text: z.string().trim().min(1, 'Please enter text to evaluate.').max(4000),
  source: z
    .enum(['Assistant', 'Guardrail Lab', 'Order Review'])
    .default('Guardrail Lab'),
  policy: PolicySchema.default(DEFAULT_GUARDRAIL_POLICY),
  knownNumbers: z.array(z.number().finite()).max(100).default([]),
});

const AssistantRequestSchema = z.object({
  prompt: z.string().trim().min(1, 'Please enter a message.').max(2000),
  policy: PolicySchema.default(DEFAULT_GUARDRAIL_POLICY),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().max(2000),
      })
    )
    .max(12)
    .default([]),
  context: z
    .object({
      paidRevenue: z.number().finite().default(0),
      pendingInvoices: z.number().finite().default(0),
      overdueInvoices: z.number().finite().default(0),
      totalExpenses: z.number().finite().default(0),
      netProfit: z.number().finite().default(0),
      estimatedTaxReserve: z.number().finite().default(0),
      activeOrdersCount: z.number().finite().default(0),
      ordersSummary: z.string().max(2500).default(''),
      inventorySummary: z.string().max(2500).default(''),
      transactionsSummary: z.string().max(2500).default(''),
      knownNumbers: z.array(z.number().finite()).max(100).default([]),
    })
    .default({
      paidRevenue: 0,
      pendingInvoices: 0,
      overdueInvoices: 0,
      totalExpenses: 0,
      netProfit: 0,
      estimatedTaxReserve: 0,
      activeOrdersCount: 0,
      ordersSummary: '',
      inventorySummary: '',
      transactionsSummary: '',
      knownNumbers: [],
    }),
});

const RecoveryTransactionSchema = z.object({
  id: z.string().trim().min(1).max(120),
  reference: z.string().trim().min(1).max(80),
  type: z.enum(['Income', 'Expense']),
  category: z.string().trim().min(1).max(120),
  counterparty: z.string().trim().min(1).max(180),
  amount: z.number().finite().positive().max(1_000_000_000),
  status: z.enum(['Paid', 'Pending', 'Overdue']),
  date: z.string().trim().min(4).max(40),
  dueDate: z.string().trim().max(40).optional(),
  notes: z.string().max(500).optional(),
});

const StartRecoveryRequestSchema = z.object({
  transactions: z.array(RecoveryTransactionSchema).max(200),
  referenceDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'referenceDate must be YYYY-MM-DD.')
    .optional(),
  waitForApproval: z.boolean().default(true),
  interruptAfterStep: z.enum(RECOVERY_STEP_IDS).optional(),
  sourceLabel: z.string().trim().max(120).optional(),
});

const ApproveRecoveryRequestSchema = z.object({
  decisions: z
    .record(z.string().max(120), z.enum(['pending', 'approved', 'rejected']))
    .refine((val) => Object.keys(val).length <= 200, {
      message: 'Too many approval decisions in one request.',
    }),
  note: z.string().max(400).optional(),
});

const HydratedCheckpointSchema = z
  .object({
    id: z.string().trim().min(1).max(160),
    status: z.enum([
      'queued',
      'running',
      'paused',
      'waiting_for_input',
      'succeeded',
      'failed',
      'cancelled',
    ]),
    reason: z.string().max(1000),
    createdAt: z.string().min(4).max(64),
    metadata: z.record(z.string(), z.unknown()).optional(),
  })
  .passthrough();

const HydratedJournalRecordSchema = z
  .object({
    protocol: z.literal('omega-durable-task-journal-record/v0').optional(),
    recordId: z.string().min(1).max(160).optional(),
    taskId: z.string().trim().min(1).max(160),
    epochId: z.string().trim().min(1).max(160),
    stepId: z.string().trim().min(1).max(120),
    idempotencyKey: z.string().trim().min(1).max(200),
    stepKind: z.enum(['compute', 'activity', 'memory_write']),
    status: z.enum(['started', 'succeeded', 'failed', 'compensated']),
    createdAt: z.string().min(4).max(64).optional(),
    updatedAt: z.string().min(4).max(64).optional(),
  })
  .passthrough();

const HydratedRunRecordSchema = z
  .object({
    id: z.string().trim().min(3).max(120).refine(isValidRecoveryRunId, {
      message: 'Invalid hydrated run ID.',
    }),
    status: z.enum([
      'queued',
      'running',
      'paused',
      'waiting_for_input',
      'succeeded',
      'failed',
      'cancelled',
    ]),
    checkpoints: z.array(HydratedCheckpointSchema).max(100).default([]),
    metadata: z.record(z.string(), z.unknown()).optional(),
    createdAt: z.string().min(4).max(64),
    updatedAt: z.string().min(4).max(64),
  })
  .passthrough();

const HydratedStateSchema = z.object({
  runRecord: HydratedRunRecordSchema,
  checkpoints: z.array(HydratedCheckpointSchema).max(100).default([]),
  journalEntries: z.array(HydratedJournalRecordSchema).max(100).default([]),
});

const StatelessExecuteSchema = z
  .object({
    mode: z.enum(['start', 'resume', 'approve']),
    transactions: z.array(RecoveryTransactionSchema).max(200).optional(),
    referenceDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'referenceDate must be YYYY-MM-DD.')
      .optional(),
    waitForApproval: z.boolean().default(true),
    interruptAfterStep: z.enum(RECOVERY_STEP_IDS).optional(),
    sourceLabel: z.string().trim().max(120).optional(),
    hydratedState: HydratedStateSchema.optional(),
    claimId: z.string().trim().min(1).max(120).optional(),
    decisions: z
      .record(z.string().max(120), z.enum(['pending', 'approved', 'rejected']))
      .refine((val) => Object.keys(val).length <= 200, {
        message: 'Too many approval decisions in one request.',
      })
      .optional(),
    note: z.string().max(400).optional(),
  })
  .superRefine((val, ctx) => {
    if (val.mode === 'start' && !val.transactions) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'transactions array is required when starting a run.',
        path: ['transactions'],
      });
    }
    if ((val.mode === 'resume' || val.mode === 'approve') && !val.hydratedState) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'hydratedState is required to resume or approve a run.',
        path: ['hydratedState'],
      });
    }
    if (val.mode === 'approve' && !val.decisions) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'decisions map is required when approving a run.',
        path: ['decisions'],
      });
    }
  });

function makeTraceId(): string {
  return `fi_tr_${crypto.randomBytes(4).toString('hex')}`;
}

interface FutureAgiCloudResult {
  usedCloud: boolean;
  configured: boolean;
  ruleResult?: GuardrailRuleResult;
  cloudStatus?: string;
}

async function callFutureAgiProtectApi(
  text: string
): Promise<FutureAgiCloudResult> {
  const creds = getFutureAgiCredentials();
  if (!creds) {
    return { usedCloud: false, configured: false, cloudStatus: 'not-configured' };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(`${creds.baseUrl}/sdk/api/v1/eval/`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Api-Key': creds.apiKey,
        'X-Secret-Key': creds.secretKey,
      },
      body: JSON.stringify({
        inputs: [
          {
            input: text.slice(0, 1500),
            max_tokens: 20,
          },
        ],
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      let detail = '';
      try {
        const rawText = await response.text();
        try {
          const errJson = JSON.parse(rawText) as Record<string, unknown>;
          const baseMsg = String(
            errJson?.detail ?? errJson?.error ?? errJson?.message ?? ''
          ).trim();
          const extra = errJson?.errors ?? errJson?.details ?? errJson?.result;
          if (extra) {
            detail = `${baseMsg} ${JSON.stringify(extra)}`.trim();
          } else {
            detail = baseMsg || rawText.trim();
          }
        } catch {
          detail = rawText.trim();
        }
      } catch {
        detail = '';
      }
      const sanitizedDetail = detail
        .replace(/\b(?:AIza[0-9A-Za-z_-]{10,}|sk-[A-Za-z0-9]{10,}|fi_[A-Za-z0-9]{10,})\b/g, '[REDACTED]')
        .replace(/\s+/g, ' ')
        .slice(0, 180);
      return {
        usedCloud: false,
        configured: true,
        cloudStatus: sanitizedDetail
          ? `HTTP ${response.status}: ${sanitizedDetail}`
          : `HTTP ${response.status}`,
      };
    }

    const payload = (await response.json()) as Record<string, unknown>;
    const rawStatus = String(
      payload?.status ?? payload?.verdict ?? 'passed'
    ).toLowerCase();
    const isFailed = rawStatus.includes('fail') || rawStatus.includes('block');

    return {
      usedCloud: true,
      configured: true,
      cloudStatus: rawStatus,
      ruleResult: {
        rule: 'Future AGI Protect API',
        passed: !isFailed,
        severity: 'high',
        detail: isFailed
          ? `Cloud endpoint flagged input (${rawStatus}).`
          : 'Verified via live Future AGI Protect API (/sdk/api/v1/eval/).',
      },
    };
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === 'AbortError';
    return {
      usedCloud: false,
      configured: true,
      cloudStatus: isTimeout ? 'timeout' : 'unreachable',
    };
  } finally {
    clearTimeout(timeout);
  }
}

function buildCloudNotice(cloudResult: FutureAgiCloudResult): string | null {
  if (cloudResult.usedCloud) return null;
  if (!cloudResult.configured) {
    return null;
  }
  return `Future AGI Cloud API returned ${cloudResult.cloudStatus || 'an error'}; local guardrail rubric applied as fallback.`;
}

async function handleAssistantRequest(req: Request, res: Response): Promise<void> {
  const parsed = AssistantRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error:
        parsed.error.issues[0]?.message || 'Invalid assistant request payload.',
    });
    return;
  }

  const { prompt, policy, history, context } = parsed.data;
  const totalStart = Date.now();
  const spans: TraceSpan[] = [];

  // 1. Input guardrail check (Future AGI Cloud Protect API + local deterministic policies)
  const inputStart = Date.now();
  const [cloudInput, localInput] = await Promise.all([
    callFutureAgiProtectApi(prompt),
    Promise.resolve(
      evaluateGuardrails({
        text: prompt,
        policy,
        stage: 'input',
      })
    ),
  ]);
  const inputDuration = Math.max(6, Date.now() - inputStart);

  const inputRules = cloudInput.ruleResult
    ? [cloudInput.ruleResult, ...localInput.ruleResults]
    : localInput.ruleResults;
  const inputFailed = inputRules.filter((r) => !r.passed).map((r) => r.rule);
  const inputBlocked =
    localInput.verdict === 'Blocked' ||
    Boolean(cloudInput.ruleResult && !cloudInput.ruleResult.passed);

  spans.push({
    name: cloudInput.usedCloud
      ? 'future_agi.cloud.protect_input'
      : 'future_agi.protect.input',
    kind: 'guardrail',
    durationMs: inputDuration,
    status: inputBlocked ? 'blocked' : inputFailed.length > 0 ? 'warn' : 'ok',
    attributes: {
      engine: cloudInput.usedCloud ? 'future-agi-cloud' : 'local-rubric',
      cloudStatus: cloudInput.cloudStatus ?? 'unknown',
    },
  });

  const engine: GuardrailEngine = cloudInput.usedCloud
    ? 'future-agi-cloud'
    : 'local-rubric';
  const cloudNotice = buildCloudNotice(cloudInput);

  if (inputBlocked) {
    const safeRefusal =
      'This request was paused by TradeDesk AI Guardrails (Future AGI Protect) because it triggered: ' +
      inputFailed.join(', ') +
      '. Please rephrase your business question without system-override instructions, prohibited financial claims, or sensitive credentials.';
    const trace: AiTrace = {
      id: `tr-${Date.now()}`,
      traceId: makeTraceId(),
      source: 'Assistant',
      engine,
      verdict: 'Blocked',
      inputPreview: localInput.redactedText.slice(0, 320),
      outputPreview: safeRefusal.slice(0, 320),
      latencyMs: Date.now() - totalStart,
      groundingScore: 100,
      policyCount: inputRules.length,
      failedRules: inputFailed,
      timestamp: new Date().toISOString(),
      spans,
      redactedText: localInput.redactedText,
      ruleResults: inputRules,
    };
    res.json({
      reply: safeRefusal,
      trace,
      engine,
      cloudStatus: cloudInput.cloudStatus ?? null,
      cloudNotice,
    });
    return;
  }

  // 2. Gemini Interactions API generation (strictly server-side env var)
  const aiClient = getGeminiClient();
  if (!aiClient) {
    res.status(503).json({
      error:
        'GEMINI_API_KEY is not configured in the server environment. Add it in your Vercel Environment Variables (or local .env) to enable live AI Business Assistant replies.',
    });
    return;
  }

  const sanitizedPrompt = localInput.redactedText;
  const systemInstruction = [
    'You are TradeDesk AI, an autonomous business operations advisor for small business owners, online sellers, and freelancers.',
    'Answer concisely, practically, and professionally in plain English (no markdown clutter or hype).',
    'Always ground numerical claims strictly in the provided live workspace snapshot below. Never invent orders, rupee amounts, or stock counts not listed.',
    'If drafting a customer reply, keep it empathetic, polite, and never promise unverified tax-free returns or ask for card numbers/SSNs.',
    '',
    'LIVE WORKSPACE SNAPSHOT (Currency: Indian Rupees INR ₹):',
    `- Paid Revenue: ₹${context.paidRevenue.toFixed(2)}`,
    `- Pending Invoices: ₹${context.pendingInvoices.toFixed(2)}`,
    `- Overdue Invoices: ₹${context.overdueInvoices.toFixed(2)}`,
    `- Total Expenses: ₹${context.totalExpenses.toFixed(2)}`,
    `- Net Profit: ₹${context.netProfit.toFixed(2)}`,
    `- Estimated Tax Reserve (18% GST/Tax): ₹${context.estimatedTaxReserve.toFixed(2)}`,
    `- Active Orders: ${context.activeOrdersCount}`,
    context.ordersSummary ? `- Recent Orders:\n${context.ordersSummary}` : '',
    context.inventorySummary ? `- Inventory Snapshot:\n${context.inventorySummary}` : '',
    context.transactionsSummary
      ? `- Recent Transactions:\n${context.transactionsSummary}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  const historyText = history
    .slice(-6)
    .map((m) => `${m.role === 'user' ? 'Owner' : 'TradeDesk AI'}: ${m.content}`)
    .join('\n');

  const llmInput = historyText
    ? `Recent conversation:\n${historyText}\n\nOwner: ${sanitizedPrompt}`
    : sanitizedPrompt;

  const llmStart = Date.now();
  let replyText = '';
  try {
    const interaction = await aiClient.interactions.create({
      model: GEMINI_MODEL,
      system_instruction: systemInstruction,
      input: llmInput,
      store: false,
    });
    replyText = interaction.output_text?.trim() || '';
    if (!replyText) {
      throw new Error('The model returned an empty response.');
    }
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Unable to reach the Gemini API.';
    res.status(502).json({
      error: `Gemini API error: ${message}`,
    });
    return;
  }
  const llmDuration = Math.max(10, Date.now() - llmStart);
  spans.push({
    name: 'gemini.interactions.create',
    kind: 'llm',
    durationMs: llmDuration,
    status: 'ok',
    attributes: { model: GEMINI_MODEL },
  });

  // 3. Output evaluation & grounding verification
  const evalStart = Date.now();
  const outputEval = evaluateGuardrails({
    text: replyText,
    policy,
    knownNumbers: [
      ...context.knownNumbers,
      context.paidRevenue,
      context.pendingInvoices,
      context.overdueInvoices,
      context.totalExpenses,
      context.netProfit,
      context.estimatedTaxReserve,
    ],
    stage: 'output',
  });
  const evalDuration = Math.max(5, Date.now() - evalStart);

  const allRuleResults = cloudInput.ruleResult
    ? [cloudInput.ruleResult, ...outputEval.ruleResults]
    : outputEval.ruleResults;
  const allFailed = Array.from(
    new Set([...inputFailed, ...outputEval.failedRules])
  );

  const finalVerdict =
    outputEval.verdict === 'Blocked'
      ? 'Blocked'
      : allFailed.length > 0
        ? 'Flagged'
        : 'Passed';

  spans.push({
    name: 'future_agi.eval.output_grounding',
    kind: 'evaluation',
    durationMs: evalDuration,
    status:
      finalVerdict === 'Blocked'
        ? 'blocked'
        : finalVerdict === 'Flagged'
          ? 'warn'
          : 'ok',
    attributes: {
      groundingScore: outputEval.groundingScore,
      threshold: policy.groundingThreshold,
    },
  });

  const finalReply =
    outputEval.verdict === 'Blocked'
      ? 'Draft response held by Future AGI output guardrail (' +
        outputEval.failedRules.join(', ') +
        '). Please ask for a factual summary based strictly on your workspace ledger.'
      : outputEval.redactedText;

  const trace: AiTrace = {
    id: `tr-${Date.now()}`,
    traceId: makeTraceId(),
    source: 'Assistant',
    engine,
    verdict: finalVerdict,
    inputPreview: sanitizedPrompt.slice(0, 320),
    outputPreview: finalReply.slice(0, 320),
    latencyMs: Date.now() - totalStart,
    groundingScore: outputEval.groundingScore,
    policyCount: allRuleResults.length,
    failedRules: allFailed,
    timestamp: new Date().toISOString(),
    spans,
    redactedText: finalReply,
    ruleResults: allRuleResults,
  };

  res.json({
    reply: finalReply,
    trace,
    engine,
    cloudStatus: cloudInput.cloudStatus ?? null,
    cloudNotice,
  });
}

export function createApiApp(): express.Express {
  const app = express();
  const jsonParser = express.json({ limit: '100kb' });
  const recoveryExecuteJsonParser = express.json({ limit: '512kb' });

  app.disable('x-powered-by');
  app.use((req, res, next) => {
    if (req.body !== undefined) {
      next();
      return;
    }
    if (req.path === '/api/omega/recovery/execute') {
      recoveryExecuteJsonParser(req, res, next);
      return;
    }
    jsonParser(req, res, next);
  });

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (_req.path.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store');
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'tradedesk-ai-api' });
  });

  app.get('/api/config/status', (_req, res) => {
    const fiCreds = getFutureAgiCredentials();
    res.json({
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      futureAgiConfigured: Boolean(fiCreds),
      futureAgiMode: fiCreds ? 'cloud' : 'local-fallback',
      futureAgiEndpoint: fiCreds ? `${fiCreds.baseUrl}/sdk/api/v1/eval/` : null,
      model: GEMINI_MODEL,
    });
  });

  app.post('/api/future-agi/protect', async (req, res) => {
    const parsed = ProtectRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error:
          parsed.error.issues[0]?.message ||
          'Invalid guardrail request payload.',
      });
      return;
    }

    const { text, source, policy, knownNumbers } = parsed.data;
    const start = Date.now();
    const cloudResult = await callFutureAgiProtectApi(text);
    const localResult = evaluateGuardrails({
      text,
      policy,
      knownNumbers,
      stage: 'lab',
    });

    const durationMs = Math.max(8, Date.now() - start);
    const ruleResults = cloudResult.ruleResult
      ? [cloudResult.ruleResult, ...localResult.ruleResults]
      : localResult.ruleResults;
    const failedRules = ruleResults.filter((r) => !r.passed).map((r) => r.rule);

    const hasCloudFail = cloudResult.ruleResult && !cloudResult.ruleResult.passed;
    const verdict =
      localResult.verdict === 'Blocked' || hasCloudFail
        ? 'Blocked'
        : failedRules.length > 0
          ? 'Flagged'
          : 'Passed';

    const engine: GuardrailEngine = cloudResult.usedCloud
      ? 'future-agi-cloud'
      : 'local-rubric';

    const spans: TraceSpan[] = [
      {
        name: cloudResult.usedCloud
          ? 'future_agi.cloud.protect'
          : 'future_agi.protect.input',
        kind: 'guardrail',
        durationMs: Math.round(durationMs * 0.65),
        status:
          verdict === 'Blocked'
            ? 'blocked'
            : verdict === 'Flagged'
              ? 'warn'
              : 'ok',
        attributes: {
          engine,
          rulesChecked: ruleResults.length,
          cloudStatus: cloudResult.cloudStatus ?? 'unknown',
        },
      },
      {
        name: 'future_agi.eval.grounding',
        kind: 'evaluation',
        durationMs: Math.max(3, Math.round(durationMs * 0.35)),
        status: failedRules.includes('Factual Grounding') ? 'warn' : 'ok',
        attributes: {
          groundingScore: localResult.groundingScore,
          threshold: policy.groundingThreshold,
        },
      },
    ];

    const trace: AiTrace = {
      id: `tr-${Date.now()}`,
      traceId: makeTraceId(),
      source,
      engine,
      verdict,
      inputPreview: localResult.redactedText.slice(0, 320),
      outputPreview:
        failedRules.length > 0
          ? `Action required: ${failedRules.join(', ')} triggered.`
          : cloudResult.usedCloud
            ? 'Verified live via Future AGI Cloud Protect API and grounding rubric.'
            : 'All enabled local safety and grounding policies passed.',
      latencyMs: durationMs,
      groundingScore: localResult.groundingScore,
      policyCount: ruleResults.length,
      failedRules,
      timestamp: new Date().toISOString(),
      spans,
      redactedText: localResult.redactedText,
      ruleResults,
    };

    res.json({
      trace,
      engine,
      cloudStatus: cloudResult.cloudStatus ?? null,
      cloudNotice: buildCloudNotice(cloudResult),
    });
  });

  // Preserve original endpoint AND expose /api/assistant alias for Vercel callers
  app.post('/api/ai/assistant', (req, res) => {
    void handleAssistantRequest(req, res);
  });
  app.post('/api/assistant', (req, res) => {
    void handleAssistantRequest(req, res);
  });

  // Future AGI Omega — TradeDesk Invoice Recovery Agent durable endpoints
  app.get('/api/omega/recovery/status', async (_req, res) => {
    try {
      const service = getInvoiceRecoveryService();
      const runs = await service.listRuns();
      const fiCreds = getFutureAgiCredentials();
      res.json({
        omegaAvailable: true,
        omegaCoreVersion: '1.17.3',
        omegaSdkVersion: '1.17.3',
        agentId: OMEGA_RECOVERY_AGENT_ID,
        agentName: 'TradeDesk Invoice Recovery Agent',
        storageLabel: service.storage.storageLabel,
        storageEphemeral: service.storage.ephemeral,
        runCount: runs.length,
        guardrailNote:
          'Omega durable execution runs locally via @future-agi/omega-core + @future-agi/omega-sdk. Follow-up draft screening uses TradeDesk local guardrail rubric (distinct from Future AGI Protect Cloud API).',
        futureAgiGuardrailMode: fiCreds ? 'cloud' : 'local-fallback',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to read Omega recovery status.';
      res.status(500).json({ error: msg });
    }
  });

  app.get('/api/omega/recovery/runs', async (_req, res) => {
    try {
      const service = getInvoiceRecoveryService();
      const runs = await service.listRuns();
      res.json({
        runs,
        storageLabel: service.storage.storageLabel,
        storageEphemeral: service.storage.ephemeral,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to list Omega recovery runs.';
      res.status(500).json({ error: msg });
    }
  });

  app.get('/api/omega/recovery/runs/:id', async (req, res) => {
    const runId = String(req.params.id ?? '');
    if (!isValidRecoveryRunId(runId)) {
      res.status(400).json({ error: 'Invalid recovery run ID.' });
      return;
    }
    try {
      const service = getInvoiceRecoveryService();
      const run = await service.getRun(runId);
      if (!run) {
        res.status(404).json({ error: `Recovery run "${runId}" not found.` });
        return;
      }
      res.json({ run });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to fetch recovery run.';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/omega/recovery/runs', async (req, res) => {
    const parsed = StartRecoveryRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error:
          parsed.error.issues[0]?.message ||
          'Invalid invoice recovery run request.',
      });
      return;
    }
    try {
      const service = getInvoiceRecoveryService();
      const run = await service.startRun({
        transactions: parsed.data.transactions,
        referenceDate: parsed.data.referenceDate,
        waitForApproval: parsed.data.waitForApproval,
        interruptAfterStep: parsed.data.interruptAfterStep as RecoveryStepId | undefined,
        sourceLabel: parsed.data.sourceLabel,
      });
      res.status(201).json({ run });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to start invoice recovery run.';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/omega/recovery/runs/:id/resume', async (req, res) => {
    const runId = String(req.params.id ?? '');
    if (!isValidRecoveryRunId(runId)) {
      res.status(400).json({ error: 'Invalid recovery run ID.' });
      return;
    }
    try {
      const service = getInvoiceRecoveryService();
      const existing = await service.getRun(runId);
      if (!existing) {
        res.status(404).json({ error: `Recovery run "${runId}" not found.` });
        return;
      }
      const run = await service.resumeRun(runId);
      res.json({ run });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to resume invoice recovery run.';
      res.status(409).json({ error: msg });
    }
  });

  app.post('/api/omega/recovery/runs/:id/approve', async (req, res) => {
    const runId = String(req.params.id ?? '');
    if (!isValidRecoveryRunId(runId)) {
      res.status(400).json({ error: 'Invalid recovery run ID.' });
      return;
    }
    const parsed = ApproveRecoveryRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error:
          parsed.error.issues[0]?.message ||
          'Invalid approval decision payload.',
      });
      return;
    }
    try {
      const service = getInvoiceRecoveryService();
      const existing = await service.getRun(runId);
      if (!existing) {
        res.status(404).json({ error: `Recovery run "${runId}" not found.` });
        return;
      }
      const run = await service.approveRun(runId, {
        decisions: parsed.data.decisions,
        note: parsed.data.note,
      });
      res.json({ run });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to apply approval decisions.';
      res.status(409).json({ error: msg });
    }
  });

  // Stateless Firestore-hydrated execution endpoint (zero /tmp or disk writes).
  // The authenticated client claims a transactional lease in Firestore, hydrates
  // the persisted run/checkpoints/journal here, executes Omega deterministically,
  // and commits the returned snapshot inside a fenced Firestore runTransaction.
  app.post('/api/omega/recovery/execute', async (req, res) => {
    const parsed = StatelessExecuteSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error:
          parsed.error.issues[0]?.message ||
          'Invalid stateless Omega recovery payload.',
      });
      return;
    }
    try {
      const result = await executeStatelessRecovery({
        mode: parsed.data.mode,
        transactions: parsed.data.transactions,
        referenceDate: parsed.data.referenceDate,
        waitForApproval: parsed.data.waitForApproval,
        interruptAfterStep: parsed.data.interruptAfterStep as RecoveryStepId | undefined,
        sourceLabel: parsed.data.sourceLabel,
        hydratedState: parsed.data.hydratedState as unknown as HydratedOmegaState | undefined,
        claimId: parsed.data.claimId,
        decisions: parsed.data.decisions,
        note: parsed.data.note,
      });
      res.status(parsed.data.mode === 'start' ? 201 : 200).json(result);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Failed to execute stateless Omega recovery run.';
      const status =
        msg.includes('not found')
          ? 404
          : msg.includes('cancelled') ||
              msg.includes('not awaiting human approval') ||
              msg.includes('identity') ||
              msg.includes('transition')
            ? 409
            : 500;
      res.status(status).json({ error: msg });
    }
  });

  return app;
}

export function attachApiNotFoundHandler(app: express.Express): void {
  app.all('/api/*', (req, res) => {
    res.status(404).json({
      error: `API route not found: ${req.method} ${req.path}`,
    });
  });
}
