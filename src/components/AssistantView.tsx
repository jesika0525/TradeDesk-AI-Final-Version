import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ChevronDown, ChevronUp, Send } from 'lucide-react';
import type {
  AiTrace,
  AppTab,
  AssistantMessage,
  GuardrailPolicy,
  InventoryItem,
  Order,
  Transaction,
} from '../types';
import { calculateOverviewMetrics, getLowStockItems } from '../utils/businessMetrics';

interface AssistantViewProps {
  orders: Order[];
  transactions: Transaction[];
  inventory: InventoryItem[];
  policy: GuardrailPolicy;
  onRecordTrace: (trace: AiTrace) => Promise<void>;
  onNavigate: (tab: AppTab) => void;
  futureAgiConfigured: boolean;
}

const QUICK_PROMPTS = [
  'What needs my attention today across orders, invoices, and stock?',
  'Draft a polite overdue invoice reminder for Solstice Interiors BLR.',
  'Which low-stock SKUs should I reorder first based on margin?',
  'Summarize my profit margin and estimated GST tax reserve in ₹.',
];

export function AssistantView({
  orders,
  transactions,
  inventory,
  policy,
  onRecordTrace,
  onNavigate,
  futureAgiConfigured,
}: AssistantViewProps) {
  const [messages, setMessages] = useState<AssistantMessage[]>([
    {
      id: 'welcome-1',
      role: 'assistant',
      content:
        'Ask anything about your orders, ₹ cashflow, overdue invoices, or inventory. Every prompt and reply is checked by Future AGI guardrails for PII safety, tone compliance, and grounding against your live numbers.',
      timestamp: new Date().toISOString(),
    },
  ]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [expandedTraceId, setExpandedTraceId] = useState<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [messages.length, sending]);

  async function sendPrompt(text: string) {
    const trimmed = text.trim();
    if (!trimmed || sending) return;

    const userMsg: AssistantMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: trimmed,
      timestamp: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setSending(true);

    const metrics = calculateOverviewMetrics({ orders, transactions, inventory });
    const lowStock = getLowStockItems(inventory);
    const knownNumbers = [
      ...orders.map((o) => o.totalAmount),
      ...transactions.map((t) => t.amount),
      ...inventory.flatMap((i) => [i.unitCost, i.unitPrice]),
    ];

    try {
      const response = await fetch('/api/ai/assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: trimmed,
          policy,
          history: messages
            .filter((m) => !m.error)
            .slice(-6)
            .map((m) => ({ role: m.role, content: m.content })),
          context: {
            paidRevenue: metrics.paidRevenue,
            pendingInvoices: metrics.pendingInvoices,
            overdueInvoices: metrics.overdueInvoices,
            totalExpenses: metrics.totalExpenses,
            netProfit: metrics.netProfit,
            estimatedTaxReserve: metrics.estimatedTaxReserve,
            activeOrdersCount: metrics.activeOrdersCount,
            ordersSummary: orders
              .slice(0, 8)
              .map(
                (o) =>
                  `${o.orderNumber} (${o.customerName}, ${o.channel}, ₹${o.totalAmount}, ${o.status}/${o.paymentStatus})`
              )
              .join('\n'),
            inventorySummary: inventory
              .slice(0, 8)
              .map(
                (i) =>
                  `${i.sku} ${i.name}: ${i.stock} in stock (min ${i.reorderPoint}), cost ₹${i.unitCost}, price ₹${i.unitPrice}`
              )
              .concat(
                lowStock.length > 0
                  ? [`Low stock count: ${lowStock.length}`]
                  : []
              )
              .join('\n'),
            transactionsSummary: transactions
              .slice(0, 8)
              .map(
                (t) =>
                  `${t.reference} ${t.type} ${t.counterparty}: ₹${t.amount} (${t.status}, ${t.date})`
              )
              .join('\n'),
            knownNumbers,
          },
        }),
      });

      const data = (await response.json()) as {
        reply?: string;
        trace?: AiTrace;
        cloudNotice?: string | null;
        error?: string;
      };

      if (!response.ok) {
        setMessages((prev) => [
          ...prev,
          {
            id: `e-${Date.now()}`,
            role: 'assistant',
            content: data.error || 'Could not generate a response right now.',
            error: data.error || 'Request failed',
            timestamp: new Date().toISOString(),
          },
        ]);
        return;
      }

      if (data.trace) {
        await onRecordTrace(data.trace);
      }

      const content = data.cloudNotice
        ? `${data.reply || 'No response text returned.'}\n\nNote: ${data.cloudNotice}`
        : data.reply || 'No response text returned.';

      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content,
          trace: data.trace,
          timestamp: new Date().toISOString(),
        },
      ]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          content: 'Network error contacting the TradeDesk AI assistant endpoint.',
          error: 'Network error',
          timestamp: new Date().toISOString(),
        },
      ]);
    } finally {
      setSending(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void sendPrompt(input);
  }

  return (
    <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
      <section className="xl:col-span-2 bg-[#111827] border border-[#222E42] rounded-lg flex flex-col min-h-[560px]">
        <div className="px-5 py-3.5 border-b border-[#222E42] flex items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-[#F1F5F9]">Operations assistant</h2>
            <p className="text-xs text-[#8193AC]">
              Grounded on live workspace records (INR) ·{' '}
              {futureAgiConfigured
                ? 'Future AGI cloud Protect active'
                : 'Future AGI local rubric active'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('future-agi')}
            className="text-xs font-medium text-[#60A5FA] hover:text-[#93C5FD] whitespace-nowrap"
          >
            Guardrail settings
          </button>
        </div>

        {/* Message stream */}
        <div className="flex-1 p-4 sm:p-5 space-y-4 overflow-y-auto min-h-[360px] max-h-[540px]">
          {messages.map((msg) => {
            const isUser = msg.role === 'user';
            const trace = msg.trace;
            const expanded = trace && expandedTraceId === trace.id;
            const maxSpanMs =
              trace?.spans && trace.spans.length > 0
                ? Math.max(1, ...trace.spans.map((s) => s.durationMs))
                : 1;

            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[85%] rounded-lg px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                    isUser
                      ? 'bg-[#2563EB] text-white'
                      : msg.error
                        ? 'bg-[#450A0A]/50 text-[#FCA5A5] border border-[#7F1D1D]'
                        : 'bg-[#172033] text-[#F1F5F9] border border-[#222E42]'
                  }`}
                >
                  {msg.content}
                </div>

                {trace && (
                  <div className="mt-1.5 max-w-[85%] w-full">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedTraceId(expanded ? null : trace.id)
                      }
                      className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#8193AC] hover:text-[#F1F5F9] text-left"
                    >
                      <span
                        className={`font-medium ${
                          trace.verdict === 'Passed'
                            ? 'text-[#34D399]'
                            : trace.verdict === 'Blocked'
                              ? 'text-[#F87171]'
                              : 'text-[#FBBF24]'
                        }`}
                      >
                        Future AGI ({trace.engine === 'future-agi-cloud' ? 'Cloud' : 'Local rubric'}): {trace.verdict}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {trace.groundingScore}% grounded
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{trace.latencyMs} ms</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">{trace.traceId}</span>
                      {expanded ? (
                        <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                    </button>

                    {expanded && (
                      <div className="mt-2 p-3 bg-[#0B0F17] border border-[#222E42] rounded-md text-xs space-y-3">
                        {trace.spans && trace.spans.length > 0 && (
                          <div className="space-y-2">
                            <p className="font-medium text-[#F1F5F9]">Trace spans</p>
                            {trace.spans.map((sp) => {
                              const pct = Math.max(6, Math.round((sp.durationMs / maxSpanMs) * 100));
                              const barColor =
                                sp.status === 'blocked'
                                  ? 'bg-[#F87171]'
                                  : sp.status === 'warn'
                                    ? 'bg-[#FBBF24]'
                                    : 'bg-[#3B82F6]';
                              return (
                                <div key={sp.name} className="space-y-1">
                                  <div className="flex items-center justify-between text-[#94A3B8] font-mono">
                                    <span>{sp.name}</span>
                                    <span className="tabular-nums">
                                      {sp.durationMs} ms · {sp.status}
                                    </span>
                                  </div>
                                  <div className="h-1.5 w-full rounded-full bg-[#1E293B] overflow-hidden">
                                    <div
                                      className={`h-full rounded-full ${barColor}`}
                                      style={{ width: `${pct}%` }}
                                    />
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                        {trace.ruleResults && trace.ruleResults.length > 0 && (
                          <div className="pt-2 border-t border-[#222E42] space-y-1">
                            <p className="font-medium text-[#F1F5F9]">Guardrail checks</p>
                            {trace.ruleResults.map((r) => (
                              <div key={r.rule} className="flex items-start justify-between gap-3">
                                <span className="text-[#94A3B8]">{r.rule}</span>
                                <span
                                  className={`font-medium shrink-0 ${
                                    r.passed ? 'text-[#34D399]' : 'text-[#F87171]'
                                  }`}
                                >
                                  {r.passed ? 'Pass' : 'Flagged'}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          {sending && (
            <div className="text-xs text-[#8193AC] px-1">
              Running Future AGI guardrails and drafting response...
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>

        {/* Composer */}
        <form onSubmit={handleSubmit} className="p-4 border-t border-[#222E42] flex items-center gap-2">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about your business..."
            aria-label="Message TradeDesk AI assistant"
            className="flex-1 px-3 py-2.5 text-sm text-[#F1F5F9] placeholder-[#64748B] bg-[#0B0F17] border border-[#334155] rounded-md focus:outline-none focus:ring-2 focus:ring-[#3B82F6]"
          />
          <button
            type="submit"
            disabled={sending || !input.trim()}
            className="px-4 py-2.5 text-sm font-medium text-white bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-50 rounded-md inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Send className="w-4 h-4" aria-hidden="true" />
            Send
          </button>
        </form>
      </section>

      {/* Side rail: suggested prompts + active protection summary */}
      <aside className="space-y-4">
        <div className="bg-[#111827] border border-[#222E42] rounded-lg p-5">
          <h3 className="text-sm font-semibold text-[#F1F5F9]">Quick prompts</h3>
          <div className="mt-3 space-y-2">
            {QUICK_PROMPTS.map((q) => (
              <button
                key={q}
                type="button"
                disabled={sending}
                onClick={() => void sendPrompt(q)}
                className="w-full text-left px-3 py-2.5 text-xs text-[#94A3B8] hover:text-[#F1F5F9] bg-[#0B0F17]/60 hover:bg-[#172033] border border-[#222E42] rounded-md transition-colors disabled:opacity-50"
              >
                {q}
              </button>
            ))}
          </div>
        </div>

        <div className="bg-[#111827] border border-[#222E42] rounded-lg p-5">
          <h3 className="text-sm font-semibold text-[#F1F5F9]">Active protections</h3>
          <ul className="mt-3 space-y-2 text-xs text-[#94A3B8]">
            <li className="flex items-center justify-between">
              <span>PII masking</span>
              <span className={policy.piiMasking ? 'text-[#34D399] font-medium' : 'text-[#8193AC]'}>
                {policy.piiMasking ? 'On' : 'Off'}
              </span>
            </li>
            <li className="flex items-center justify-between">
              <span>Prompt injection shield</span>
              <span className={policy.promptInjectionShield ? 'text-[#34D399] font-medium' : 'text-[#8193AC]'}>
                {policy.promptInjectionShield ? 'On' : 'Off'}
              </span>
            </li>
            <li className="flex items-center justify-between">
              <span>Tone & toxicity filter</span>
              <span className={policy.toxicityFilter ? 'text-[#34D399] font-medium' : 'text-[#8193AC]'}>
                {policy.toxicityFilter ? 'On' : 'Off'}
              </span>
            </li>
            <li className="flex items-center justify-between">
              <span>Financial promise guard</span>
              <span className={policy.financialPromiseGuard ? 'text-[#34D399] font-medium' : 'text-[#8193AC]'}>
                {policy.financialPromiseGuard ? 'On' : 'Off'}
              </span>
            </li>
            <li className="flex items-center justify-between">
              <span>Grounding threshold</span>
              <span className="font-mono text-[#F1F5F9] tabular-nums">
                {policy.groundingThreshold}%
              </span>
            </li>
          </ul>
        </div>
      </aside>
    </div>
  );
}
