import { useEffect, useState } from 'react';
import { Menu, Plus } from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Sidebar } from './components/Sidebar';
import { OverviewView } from './components/OverviewView';
import { OrdersView } from './components/OrdersView';
import { FinanceView } from './components/FinanceView';
import { AnalyticsView } from './components/AnalyticsView';
import { InventoryView } from './components/InventoryView';
import { AssistantView } from './components/AssistantView';
import { FutureAgiView } from './components/FutureAgiView';
import { InvoiceRecoveryView } from './components/InvoiceRecoveryView';
import { useWorkspaceStore } from './lib/workspaceStore';
import { getLowStockItems } from './utils/businessMetrics';
import type { AppTab } from './types';

const VIEW_TITLES: Record<AppTab, string> = {
  overview: 'Overview',
  orders: 'Smart Orders',
  finance: 'Finance & Payments',
  recovery: 'Invoice Recovery Agent',
  analytics: 'Analytics',
  inventory: 'Inventory',
  assistant: 'AI Assistant',
  'future-agi': 'Future AGI',
};

interface ConfigStatus {
  geminiConfigured: boolean;
  futureAgiConfigured: boolean;
  futureAgiEndpoint: string | null;
}

function TradeDeskShell() {
  const store = useWorkspaceStore();
  const [activeTab, setActiveTab] = useState<AppTab>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [orderModalOpen, setOrderModalOpen] = useState(false);
  const [txModalOpen, setTxModalOpen] = useState(false);
  const [skuModalOpen, setSkuModalOpen] = useState(false);

  const [config, setConfig] = useState<ConfigStatus>({
    geminiConfigured: false,
    futureAgiConfigured: false,
    futureAgiEndpoint: null,
  });

  useEffect(() => {
    let active = true;
    fetch('/api/config/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: ConfigStatus | null) => {
        if (active && data) {
          setConfig(data);
        }
      })
      .catch(() => {
        // Leave default status flags
      });
    return () => {
      active = false;
    };
  }, []);

  const lowStockCount = getLowStockItems(store.inventory).length;
  const flaggedCount = store.traces.filter(
    (t) => t.verdict === 'Flagged' || t.verdict === 'Blocked'
  ).length;

  function renderPrimaryAction() {
    if (activeTab === 'orders' || activeTab === 'overview') {
      return (
        <button
          type="button"
          onClick={() => {
            setActiveTab('orders');
            setOrderModalOpen(true);
          }}
          className="px-4 py-2 text-xs font-medium text-white bg-[#3B82F6] hover:bg-[#2563EB] rounded-md inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          New order
        </button>
      );
    }
    if (activeTab === 'finance') {
      return (
        <button
          type="button"
          onClick={() => setTxModalOpen(true)}
          className="px-4 py-2 text-xs font-medium text-white bg-[#3B82F6] hover:bg-[#2563EB] rounded-md inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          New entry
        </button>
      );
    }
    if (activeTab === 'inventory') {
      return (
        <button
          type="button"
          onClick={() => setSkuModalOpen(true)}
          className="px-4 py-2 text-xs font-medium text-white bg-[#3B82F6] hover:bg-[#2563EB] rounded-md inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          Add SKU
        </button>
      );
    }
    return (
      <button
        type="button"
        onClick={() => setActiveTab(activeTab === 'assistant' ? 'future-agi' : 'assistant')}
        className="px-4 py-2 text-xs font-medium text-white bg-[#3B82F6] hover:bg-[#2563EB] rounded-md transition-colors whitespace-nowrap shrink-0"
      >
        {activeTab === 'assistant' ? 'Guardrails' : 'Ask assistant'}
      </button>
    );
  }

  return (
    <div className="min-h-screen flex bg-[#0B0F17] text-[#F1F5F9]">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        user={store.user}
        onSignIn={() => void store.signInWithGoogle()}
        onSignOut={() => void store.signOutWorkspace()}
        lowStockCount={lowStockCount}
        flaggedCount={flaggedCount}
        futureAgiConfigured={config.futureAgiConfigured}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top bar — single row, clean breadcrumb & primary action */}
        <header className="h-16 bg-[#111827] border-b border-[#222E42] px-4 sm:px-6 flex items-center justify-between gap-6 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 -ml-2 text-[#94A3B8] hover:text-[#F1F5F9] rounded-md"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 min-w-0 text-sm">
              <span className="hidden sm:inline text-[#8193AC] whitespace-nowrap shrink-0">
                TradeDesk AI
              </span>
              <span className="hidden sm:inline text-[#334155]" aria-hidden="true">
                /
              </span>
              <h1 className="font-display font-semibold text-[#F1F5F9] truncate">
                {VIEW_TITLES[activeTab]}
              </h1>
            </div>
          </div>

          {renderPrimaryAction()}
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">
          {store.syncError && (
            <div
              role="alert"
              className="mb-4 px-4 py-3 text-xs font-medium text-[#FCA5A5] bg-[#450A0A]/50 border border-[#7F1D1D] rounded-md"
            >
              {store.syncError}
            </div>
          )}

          {store.loadingData ? (
            <div className="space-y-4">
              <div className="h-44 bg-[#111827] border border-[#222E42] rounded-xl animate-pulse" />
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                {[1, 2, 3, 4].map((n) => (
                  <div
                    key={n}
                    className="h-28 bg-[#111827] border border-[#222E42] rounded-lg animate-pulse"
                  />
                ))}
              </div>
              <div className="h-72 bg-[#111827] border border-[#222E42] rounded-lg animate-pulse" />
            </div>
          ) : (
            <>
              {activeTab === 'overview' && (
                <OverviewView
                  orders={store.orders}
                  transactions={store.transactions}
                  inventory={store.inventory}
                  traces={store.traces}
                  onNavigate={setActiveTab}
                  hasCloudUser={Boolean(store.user)}
                  onSeedCloud={() => void store.seedCloudSampleData()}
                  onOpenNewOrder={() => {
                    setActiveTab('orders');
                    setOrderModalOpen(true);
                  }}
                  onOpenFinanceEntry={() => {
                    setActiveTab('finance');
                    setTxModalOpen(true);
                  }}
                />
              )}

              {activeTab === 'orders' && (
                <OrdersView
                  orders={store.orders}
                  inventory={store.inventory}
                  onAddOrder={store.addOrder}
                  onUpdateStatus={store.updateOrderStatus}
                  onDeleteOrder={store.deleteOrder}
                  createOpen={orderModalOpen}
                  onSetCreateOpen={setOrderModalOpen}
                />
              )}

              {activeTab === 'finance' && (
                <FinanceView
                  transactions={store.transactions}
                  onAddTransaction={store.addTransaction}
                  onUpdateStatus={store.updateTransactionStatus}
                  onDeleteTransaction={store.deleteTransaction}
                  createOpen={txModalOpen}
                  onSetCreateOpen={setTxModalOpen}
                  onOpenRecovery={() => setActiveTab('recovery')}
                />
              )}

              {activeTab === 'recovery' && (
                <InvoiceRecoveryView
                  transactions={store.transactions}
                  hasCloudUser={Boolean(store.user)}
                  userId={store.user?.uid ?? null}
                  onSignIn={() => void store.signInWithGoogle()}
                />
              )}

              {activeTab === 'analytics' && (
                <AnalyticsView
                  orders={store.orders}
                  transactions={store.transactions}
                  inventory={store.inventory}
                  customers={store.customers}
                />
              )}

              {activeTab === 'inventory' && (
                <InventoryView
                  inventory={store.inventory}
                  onAddItem={store.addInventoryItem}
                  onAdjustStock={store.adjustInventoryStock}
                  createOpen={skuModalOpen}
                  onSetCreateOpen={setSkuModalOpen}
                />
              )}

              {activeTab === 'assistant' && (
                <AssistantView
                  orders={store.orders}
                  transactions={store.transactions}
                  inventory={store.inventory}
                  policy={store.policy}
                  onRecordTrace={store.recordTrace}
                  onNavigate={setActiveTab}
                  futureAgiConfigured={config.futureAgiConfigured}
                />
              )}

              {activeTab === 'future-agi' && (
                <FutureAgiView
                  traces={store.traces}
                  policy={store.policy}
                  onUpdatePolicy={store.updatePolicy}
                  onRecordTrace={store.recordTrace}
                  orders={store.orders}
                  transactions={store.transactions}
                  inventory={store.inventory}
                  futureAgiConfigured={config.futureAgiConfigured}
                  futureAgiEndpoint={config.futureAgiEndpoint}
                />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <TradeDeskShell />
    </ErrorBoundary>
  );
}
