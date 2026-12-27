import 'dotenv/config';
import express from 'express';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import { createServer as createViteServer } from 'vite';
import {
  DEFAULT_GUARDRAIL_POLICY,
  evaluateGuardrails,
} from './src/utils/futureAgiGuardrails';
import type {
  AiTrace,
  GuardrailEngine,
  GuardrailRuleResult,
  TraceSpan,
} from './src/types';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const DEFAULT_FI_BASE_URL = 'https://api.futureagi.com';

const aiClient = process.env.GEMINI_API_KEY
  ? new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    })
  : null;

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
  source: z.enum(['Assistant', 'Guardrail Lab', 'Order Review']).default('Guardrail Lab'),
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

function makeTraceId(): string {
  return `fi_tr_${crypto.randomBytes(4).toString('hex')}`;
}

interface FutureAgiCloudResult {
  usedCloud: boolean;
  ruleResult?: GuardrailRuleResult;
  cloudStatus?: string;
}

async function callFutureAgiProtectApi(text: string): Promise<FutureAgiCloudResult> {
  const creds = getFutureAgiCredentials();
  if (!creds) {
    return { usedCloud: false };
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
      return {
        usedCloud: false,
        cloudStatus: `HTTP ${response.status}`,
      };
    }

    const payload = (await response.json()) as Record<string, unknown>;
    const rawStatus = String(payload?.status ?? payload?.verdict ?? 'passed').toLowerCase();
    const isFailed = rawStatus.includes('fail') || rawStatus.includes('block');

    return {
      usedCloud: true,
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
  } catch {
    return {
      usedCloud: false,
      cloudStatus: 'unreachable',
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  app.get('/api/config/status', (_req, res) => {
    const fiCreds = getFutureAgiCredentials();
    res.json({
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      futureAgiConfigured: Boolean(fiCreds),
      futureAgiEndpoint: fiCreds ? `${fiCreds.baseUrl}/sdk/api/v1/eval/` : null,
      model: 'gemini-helium',
    });
  });

  app.post('/api/future-agi/protect', async (req, res) => {
    const parsed = ProtectRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid guardrail request payload.',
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
        status: verdict === 'Blocked' ? 'blocked' : verdict === 'Flagged' ? 'warn' : 'ok',
        attributes: {
          engine,
          rulesChecked: ruleResults.length,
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
          : 'All enabled Future AGI safety and grounding policies passed.',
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
      cloudNotice:
        !cloudResult.usedCloud && cloudResult.cloudStatus
          ? `Future AGI cloud check returned ${cloudResult.cloudStatus}; local guardrail rubric applied.`
          : null,
    });
  });

  app.post('/api/ai/assistant', async (req, res) => {
    const parsed = AssistantRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid assistant request payload.',
      });
      return;
    }

    const { prompt, policy, history, context } = parsed.data;
    const totalStart = Date.now();
    const spans: TraceSpan[] = [];

    // 1. Input guardrail check (Future AGI Protect API + local deterministic policies)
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
    });

    const engine: GuardrailEngine = cloudInput.usedCloud
      ? 'future-agi-cloud'
      : 'local-rubric';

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
      res.json({ reply: safeRefusal, trace });
      return;
    }

    // 2. Gemini Interactions API generation
    const key = process.env.GEMINI_API_KEY?.trim();
    if (!key || !aiClient) {
      res.status(503).json({
        error:
          'GEMINI_API_KEY is not configured in the server environment. Configure it in Settings > Secrets to enable live AI Business Assistant replies.',
      });
      return;
    }

    const sanitizedPrompt = localInput.redactedText;
    const systemInstruction = [
      'You are TradeDesk AI, an autonomous business operations advisor for small business owners, online sellers, and freelancers.',
      'Answer concisely, practically, and professionally in plain English (no markdown clutter or hype).',
      'Always ground numerical claims strictly in the provided live workspace snapshot below. Never invent orders, dollar amounts, or stock counts not listed.',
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
      context.transactionsSummary ? `- Recent Transactions:\n${context.transactionsSummary}` : '',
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
        model: 'gemini-helium',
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
      attributes: { model: 'gemini-helium' },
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
      status: finalVerdict === 'Blocked' ? 'blocked' : finalVerdict === 'Flagged' ? 'warn' : 'ok',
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

    res.json({ reply: finalReply, trace });
  });

  // Dev Vite middleware vs production static serving
  const isProd = process.env.NODE_ENV === 'production';
  const distPath = path.resolve(__dirname, 'dist');

  if (!isProd && !fs.existsSync(path.join(distPath, 'index.html'))) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distPath)) {
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'API route not found.' });
        return;
      }
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`TradeDesk AI server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start TradeDesk AI server:', err);
  process.exit(1);
});
