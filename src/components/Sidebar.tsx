import {
  BarChart3,
  Bot,
  Box,
  LayoutDashboard,
  LogIn,
  LogOut,
  ReceiptText,
  RotateCcw,
  ShieldCheck,
  ShoppingBag,
  X,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import { useState } from 'react';
import type { AppTab } from '../types';

interface SidebarProps {
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  user: User | null;
  onSignIn: () => void;
  onSignOut: () => void;
  lowStockCount: number;
  flaggedCount: number;
  futureAgiConfigured: boolean;
}

const NAV_ITEMS: Array<{
  id: AppTab;
  label: string;
  icon: typeof LayoutDashboard;
}> = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'orders', label: 'Orders', icon: ShoppingBag },
  { id: 'finance', label: 'Finance', icon: ReceiptText },
  { id: 'recovery', label: 'Invoice Recovery', icon: RotateCcw },
  { id: 'analytics', label: 'Analytics', icon: BarChart3 },
  { id: 'inventory', label: 'Inventory', icon: Box },
  { id: 'assistant', label: 'AI Assistant', icon: Bot },
  { id: 'future-agi', label: 'Future AGI', icon: ShieldCheck },
];

const OWNER_AVATAR_URL = '/src/assets/images/avatar_owner_1798352714507.jpg';

export function Sidebar({
  activeTab,
  onSelectTab,
  mobileOpen,
  onCloseMobile,
  user,
  onSignIn,
  onSignOut,
  lowStockCount,
  flaggedCount,
  futureAgiConfigured,
}: SidebarProps) {
  const [imgFailed, setImgFailed] = useState(false);

  const navContent = (
    <div className="flex flex-col h-full bg-[#111827] border-r border-[#222E42]">
      {/* Brand mark */}
      <div className="h-16 px-5 flex items-center justify-between border-b border-[#222E42] shrink-0">
        <button
          type="button"
          onClick={() => {
            onSelectTab('overview');
            onCloseMobile();
          }}
          className="flex items-center gap-2.5 font-display text-lg font-bold tracking-tight text-[#F1F5F9] whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] rounded"
        >
          <span
            aria-hidden="true"
            className="w-6 h-6 rounded-md bg-[#172554] border border-[#3B82F6]/40 flex items-center justify-center shrink-0"
          >
            <span className="w-2 h-2 rounded-[2px] bg-[#60A5FA]" />
          </span>
          TradeDesk AI
        </button>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation menu"
          className="lg:hidden p-1.5 text-[#94A3B8] hover:text-[#F1F5F9] rounded-md"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Primary navigation */}
      <nav aria-label="Main navigation" className="flex-1 px-3 py-4 overflow-y-auto space-y-1">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          const countHint =
            item.id === 'inventory' && lowStockCount > 0
              ? lowStockCount
              : item.id === 'future-agi' && flaggedCount > 0
                ? flaggedCount
                : null;

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectTab(item.id);
                onCloseMobile();
              }}
              aria-current={isActive ? 'page' : undefined}
              className={`w-full flex items-center justify-between px-3 py-2.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] ${
                isActive
                  ? 'bg-[#172554] text-[#60A5FA]'
                  : 'text-[#94A3B8] hover:bg-[#172033] hover:text-[#F1F5F9]'
              }`}
            >
              <span className="flex items-center gap-3 min-w-0">
                <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{item.label}</span>
              </span>
              {countHint !== null && (
                <span
                  className={`font-mono text-xs tabular-nums ${
                    item.id === 'future-agi' ? 'text-[#FBBF24]' : 'text-[#F87171]'
                  }`}
                >
                  {countHint}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Bottom account & storage footer */}
      <div className="p-4 border-t border-[#222E42] shrink-0 space-y-3">
        <div className="flex items-center gap-3 min-w-0">
          {user?.photoURL && !imgFailed ? (
            <img
              src={user.photoURL}
              alt={user.displayName || 'Workspace owner'}
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="w-9 h-9 rounded-full object-cover shrink-0 border border-[#334155]"
            />
          ) : !user && !imgFailed ? (
            <img
              src={OWNER_AVATAR_URL}
              alt="Atelier North workspace owner"
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="w-9 h-9 rounded-full object-cover shrink-0 border border-[#334155]"
            />
          ) : (
            <div className="w-9 h-9 rounded-full bg-[#172554] text-[#60A5FA] border border-[#3B82F6]/30 text-xs font-semibold flex items-center justify-center shrink-0">
              {(user?.displayName || 'AN')
                .split(' ')
                .map((n) => n[0])
                .join('')
                .slice(0, 2)
                .toUpperCase()}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-[#F1F5F9] truncate">
              {user ? user.displayName || 'Workspace Owner' : 'Atelier North'}
            </p>
            <p className="text-xs text-[#8193AC] truncate">
              {user
                ? 'Cloud sync active'
                : futureAgiConfigured
                  ? 'Demo · Future AGI live'
                  : 'Demo · Local rubric'}
            </p>
          </div>
        </div>

        {user ? (
          <button
            type="button"
            onClick={onSignOut}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-[#CBD5E1] bg-[#172033] hover:bg-[#1E293B] border border-[#334155] rounded-md transition-colors whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            Sign out
          </button>
        ) : (
          <button
            type="button"
            onClick={onSignIn}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-[#F1F5F9] bg-[#172033] hover:bg-[#1E293B] border border-[#334155] rounded-md transition-colors whitespace-nowrap"
          >
            <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
            Sign in with Google
          </button>
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop persistent sidebar */}
      <aside className="hidden lg:block w-60 shrink-0 h-screen sticky top-0">
        {navContent}
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-[#020617]/70 backdrop-blur-[1px]"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative w-72 max-w-[85vw] h-full z-10">
            {navContent}
          </aside>
        </div>
      )}
    </>
  );
}
