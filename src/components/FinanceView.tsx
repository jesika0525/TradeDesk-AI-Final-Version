import { useMemo, useState, type FormEvent } from 'react';
import { Trash2, X } from 'lucide-react';
import type { Transaction, TransactionStatus, TransactionType } from '../types';
import { calculateOverviewMetrics, formatCurrency } from '../utils/businessMetrics';

interface FinanceViewProps {
  transactions: Transaction[];
  onAddTransaction: (tx: Omit<Transaction, 'id' | 'reference'>) => Promise<Transaction>;
  onUpdateStatus: (id: string, status: TransactionStatus) => Promise<void>;
  onDeleteTransaction: (id: string) => Promise<void>;
  createOpen: boolean;
  onSetCreateOpen: (open: boolean) => void;
  onOpenRecovery?: () => void;
}

export function FinanceView({
  transactions,
  onAddTransaction,
  onUpdateStatus,
  onDeleteTransaction,
  createOpen,
  onSetCreateOpen,
  onOpenRecovery,
}: FinanceViewProps) {
  const [typeFilter, setTypeFilter] = useState<'All' | TransactionType>('All');
  const [statusFilter, setStatusFilter] = useState<'All' | TransactionStatus>('All');
  const [formError, setFormError] = useState('');

  const [txType, setTxType] = useState<TransactionType>('Income');
  const [category, setCategory] = useState('Online Store');
  const [counterparty, setCounterparty] = useState('');
  const [amount, setAmount] = useState('');
  const [status, setStatus] = useState<TransactionStatus>('Pending');
  const [dueDate, setDueDate] = useState('');
  const [notes, setNotes] = useState('');

  const metrics = calculateOverviewMetrics({
    orders: [],
    transactions,
    inventory: [],
  });

  const filtered = useMemo(() => {
    return transactions
      .filter((t) => (typeFilter === 'All' ? true : t.type === typeFilter))
      .filter((t) => (statusFilter === 'All' ? true : t.status === statusFilter))
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [transactions, typeFilter, statusFilter]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError('');
    const num = Number(amount);
    if (!counterparty.trim()) {
      setFormError('Client or vendor name is required.');
      return;
    }
    if (!Number.isFinite(num) || num <= 0) {
      setFormError('Amount must be greater than ₹0.');
      return;
    }
    await onAddTransaction({
      type: txType,
      category: category.trim() || (txType === 'Income' ? 'Services' : 'Operating'),
      counterparty: counterparty.trim(),
      amount: num,
      status,
      date: new Date().toISOString().slice(0, 10),
      dueDate: dueDate || undefined,
      notes: notes.trim() || undefined,
    });
    setCounterparty('');
    setAmount('');
    setDueDate('');
    setNotes('');
    onSetCreateOpen(false);
  }

  return (
    <div className="space-y-6">
      {/* Financial summary strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-[#111827] border border-[#222E42] rounded-lg p-5">
          <p className="text-xs font-medium text-[#8193AC]">Collected income</p>
          <p className="mt-2 font-display text-2xl font-semibold tracking-tight text-[#34D399] tabular-nums">
            {formatCurrency(metrics.paidRevenue)}
          </p>
        </div>
        <div className="bg-[#111827] border border-[#222E42] rounded-lg p-5">
          <p className="text-xs font-medium text-[#8193AC]">Outstanding invoices</p>
          <p className="mt-2 font-display text-2xl font-semibold tracking-tight text-[#FBBF24] tabular-nums">
            {formatCurrency(metrics.pendingInvoices + metrics.overdueInvoices)}
          </p>
          <p className="mt-1 text-xs text-[#8193AC] tabular-nums">
            {formatCurrency(metrics.overdueInvoices)} overdue
          </p>
        </div>
        <div className="bg-[#111827] border border-[#222E42] rounded-lg p-5">
          <p className="text-xs font-medium text-[#8193AC]">Total expenses</p>
          <p className="mt-2 font-display text-2xl font-semibold tracking-tight text-[#F1F5F9] tabular-nums">
            {formatCurrency(metrics.totalExpenses)}
          </p>
        </div>
        <div className="bg-[#111827] border border-[#222E42] rounded-lg p-5">
          <p className="text-xs font-medium text-[#8193AC]">Estimated GST / tax reserve (18%)</p>
          <p className="mt-2 font-display text-2xl font-semibold tracking-tight text-[#F1F5F9] tabular-nums">
            {formatCurrency(Math.round(metrics.estimatedTaxReserve))}
          </p>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-[#172033] border border-[#222E42] rounded-md">
          {(['All', 'Income', 'Expense'] as const).map((tp) => (
            <button
              key={tp}
              type="button"
              onClick={() => setTypeFilter(tp)}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                typeFilter === tp
                  ? 'bg-[#111827] text-[#F1F5F9] border border-[#334155]'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9] border border-transparent'
              }`}
            >
              {tp}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-[#172033] border border-[#222E42] rounded-md">
            {(['All', 'Paid', 'Pending', 'Overdue'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  statusFilter === st
                    ? 'bg-[#111827] text-[#F1F5F9] border border-[#334155]'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9] border border-transparent'
                }`}
              >
                {st}
              </button>
            ))}
          </div>
          {onOpenRecovery && (
            <button
              type="button"
              onClick={onOpenRecovery}
              className="px-3 py-2 text-xs font-medium text-[#60A5FA] bg-[#172554]/70 hover:bg-[#172554] border border-[#3B82F6]/30 rounded-md transition-colors whitespace-nowrap"
            >
              Omega Recovery Agent
            </button>
          )}
        </div>
      </div>

      {/* Ledger table */}
      <div className="bg-[#111827] border border-[#222E42] rounded-lg overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-10 text-center text-sm text-[#8193AC]">
            No invoices or expenses match the selected filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-[#172033] text-xs font-medium text-[#8193AC] border-b border-[#222E42]">
                <tr>
                  <th className="py-3 px-4">Reference</th>
                  <th className="py-3 px-4">Counterparty</th>
                  <th className="py-3 px-4">Type</th>
                  <th className="py-3 px-4">Category</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Amount</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#222E42]">
                {filtered.map((tx) => (
                  <tr key={tx.id} className="hover:bg-[#172033]/70 transition-colors">
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span className="font-mono text-xs font-medium text-[#F1F5F9]">
                        {tx.reference}
                      </span>
                      <span className="block text-[11px] font-mono text-[#8193AC]">{tx.date}</span>
                    </td>
                    <td className="py-3 px-4 font-medium text-[#F1F5F9] whitespace-nowrap">
                      {tx.counterparty}
                      {tx.dueDate && (
                        <span className="block text-xs font-normal text-[#8193AC]">
                          Due {tx.dueDate}
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-[#94A3B8] whitespace-nowrap">{tx.type}</td>
                    <td className="py-3 px-4 text-[#94A3B8] whitespace-nowrap">{tx.category}</td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span
                        className={`text-xs font-medium ${
                          tx.status === 'Paid'
                            ? 'text-[#34D399]'
                            : tx.status === 'Overdue'
                              ? 'text-[#F87171]'
                              : 'text-[#FBBF24]'
                        }`}
                      >
                        {tx.status}
                      </span>
                    </td>
                    <td
                      className={`py-3 px-4 text-right font-display font-medium tabular-nums whitespace-nowrap ${
                        tx.type === 'Income' ? 'text-[#34D399]' : 'text-[#F1F5F9]'
                      }`}
                    >
                      {tx.type === 'Income' ? '+' : '−'}
                      {formatCurrency(tx.amount)}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        {tx.status !== 'Paid' && (
                          <button
                            type="button"
                            onClick={() => void onUpdateStatus(tx.id, 'Paid')}
                            aria-label={`Mark ${tx.reference} as paid`}
                            className="px-2.5 py-1 text-xs font-medium text-[#34D399] hover:bg-[#064E3B]/40 rounded transition-colors"
                          >
                            Mark paid
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void onDeleteTransaction(tx.id)}
                          aria-label={`Delete ${tx.reference}`}
                          className="p-1.5 text-[#8193AC] hover:text-[#F87171] rounded transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add Transaction Modal */}
      {createOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-tx-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#020617]/75 backdrop-blur-[1px]"
        >
          <div className="w-full max-w-md bg-[#111827] border border-[#222E42] rounded-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-[#222E42] flex items-center justify-between">
              <h2 id="create-tx-title" className="text-base font-semibold text-[#F1F5F9]">
                Record invoice or expense
              </h2>
              <button
                type="button"
                onClick={() => onSetCreateOpen(false)}
                aria-label="Close modal"
                className="p-1 text-[#8193AC] hover:text-[#F1F5F9] rounded"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={(e) => void handleSubmit(e)} className="p-5 space-y-4">
              {formError && (
                <p role="alert" className="text-xs font-medium text-[#FCA5A5] bg-[#450A0A]/50 border border-[#7F1D1D] rounded-md px-3 py-2">
                  {formError}
                </p>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="tx-type" className="block text-xs font-medium text-[#94A3B8] mb-1">
                    Type
                  </label>
                  <select
                    id="tx-type"
                    value={txType}
                    onChange={(e) => {
                      const next = e.target.value as TransactionType;
                      setTxType(next);
                      setCategory(next === 'Income' ? 'Online Store' : 'Raw Materials');
                    }}
                    className="w-full px-3 py-2 text-sm text-[#F1F5F9] bg-[#0B0F17] border border-[#334155] rounded-md focus:outline-none focus:ring-2 focus:ring-[#3B82F6]"
                  >
                    <option value="Income">Invoice (Income)</option>
                    <option value="Expense">Expense</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="tx-status" className="block text-xs font-medium text-[#94A3B8] mb-1">
                    Status
                  </label>
                  <select
                    id="tx-status"
                    value={status}
                    onChange={(e) => setStatus(e.target.value as TransactionStatus)}
                    className="w-full px-3 py-2 text-sm text-[#F1F5F9] bg-[#0B0F17] border border-[#334155] rounded-md focus:outline-none focus:ring-2 focus:ring-[#3B82F6]"
                  >
                    <option value="Pending">Pending</option>
                    <option value="Paid">Paid</option>
                    <option value="Overdue">Overdue</option>
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="tx-counterparty" className="block text-xs font-medium text-[#94A3B8] mb-1">
                  {txType === 'Income' ? 'Client / Customer' : 'Vendor / Supplier'}
                </label>
                <input
                  id="tx-counterparty"
                  type="text"
                  required
                  value={counterparty}
                  onChange={(e) => setCounterparty(e.target.value)}
                  placeholder="e.g., Kora Boutique Stay"
                  className="w-full px-3 py-2 text-sm text-[#F1F5F9] placeholder-[#64748B] bg-[#0B0F17] border border-[#334155] rounded-md focus:outline-none focus:ring-2 focus:ring-[#3B82F6]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="tx-amount" className="block text-xs font-medium text-[#94A3B8] mb-1">
                    Amount (INR)
                  </label>
                  <input
                    id="tx-amount"
                    type="number"
                    min={1}
                    step="0.01"
                    required
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder="0.00"
                    className="w-full px-3 py-2 text-sm font-mono text-[#F1F5F9] placeholder-[#64748B] bg-[#0B0F17] border border-[#334155] rounded-md focus:outline-none focus:ring-2 focus:ring-[#3B82F6]"
                  />
                </div>
                <div>
                  <label htmlFor="tx-category" className="block text-xs font-medium text-[#94A3B8] mb-1">
                    Category
                  </label>
                  <input
                    id="tx-category"
                    type="text"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full px-3 py-2 text-sm text-[#F1F5F9] bg-[#0B0F17] border border-[#334155] rounded-md focus:outline-none focus:ring-2 focus:ring-[#3B82F6]"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="tx-due" className="block text-xs font-medium text-[#94A3B8] mb-1">
                  Due date (optional)
                </label>
                <input
                  id="tx-due"
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm text-[#F1F5F9] bg-[#0B0F17] border border-[#334155] rounded-md focus:outline-none focus:ring-2 focus:ring-[#3B82F6]"
                />
              </div>

              <div>
                <label htmlFor="tx-notes" className="block text-xs font-medium text-[#94A3B8] mb-1">
                  Notes (optional)
                </label>
                <input
                  id="tx-notes"
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Invoice reference or UPI / payment note"
                  className="w-full px-3 py-2 text-sm text-[#F1F5F9] placeholder-[#64748B] bg-[#0B0F17] border border-[#334155] rounded-md focus:outline-none focus:ring-2 focus:ring-[#3B82F6]"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => onSetCreateOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-[#CBD5E1] bg-[#172033] hover:bg-[#1E293B] border border-[#334155] rounded-md"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-medium text-white bg-[#3B82F6] hover:bg-[#2563EB] rounded-md"
                >
                  Save entry
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
