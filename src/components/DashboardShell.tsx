import React from 'react';
import { Home, LogOut, RefreshCw } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';

export interface NavItem {
  id: string;
  label: string;
  badge?: number;
}

interface DashboardShellProps {
  roleLabel: string;
  breadcrumb: string;
  navItems: NavItem[];
  activeTab: string;
  onTabChange: (id: string) => void;
  onBackHome: () => void;
  onRefresh?: () => void;
  refreshing?: boolean;
  children: React.ReactNode;
}

export function DashboardShell({
  roleLabel,
  breadcrumb,
  navItems,
  activeTab,
  onTabChange,
  onBackHome,
  onRefresh,
  refreshing,
  children,
}: DashboardShellProps) {
  const { user, logout } = useAuth();

  return (
    <div className="min-h-screen bg-[#F7F6F2] text-slate-900 flex flex-col lg:flex-row">
      {/* Sidebar */}
      <aside className="w-full lg:w-64 shrink-0 border-b lg:border-b-0 lg:border-r border-stone-200 bg-[#0B131E] text-slate-100 flex flex-col">
        <div className="px-5 py-5 border-b border-white/10 flex items-center justify-between lg:block">
          <div>
            <div className="font-display text-lg font-extrabold tracking-tight text-white">ReliefRoute</div>
            <div className="mt-1 font-mono text-[11px] uppercase tracking-wider text-teal-300">
              {roleLabel}
            </div>
          </div>
          <button
            onClick={onBackHome}
            className="lg:hidden rounded-lg border border-white/15 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/10 cursor-pointer"
          >
            Home
          </button>
        </div>

        <nav className="flex lg:flex-col gap-1 overflow-x-auto px-3 py-3.5 flex-1">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => onTabChange(item.id)}
                className={`flex items-center justify-between gap-2 rounded-lg px-3.5 py-2.5 text-left text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-teal-700 text-white shadow-sm'
                    : 'text-slate-300 hover:bg-white/5 hover:text-white'
                }`}
              >
                <span>{item.label}</span>
                {item.badge !== undefined && item.badge > 0 && (
                  <span
                    className={`font-mono text-xs tabular-nums ${
                      active ? 'text-teal-100' : 'text-teal-300'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="hidden lg:block border-t border-white/10 p-4 space-y-3">
          <div>
            <div className="text-xs font-semibold text-white truncate">{user?.fullName}</div>
            <div className="text-[11px] text-slate-400 truncate">{user?.email}</div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={onBackHome}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/15 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/10 cursor-pointer"
            >
              <Home className="h-3.5 w-3.5" /> Public Site
            </button>
            <button
              onClick={() => {
                logout();
                onBackHome();
              }}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/15 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/10 cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" /> Sign Out
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="border-b border-stone-200 bg-white/95 backdrop-blur px-6 py-4 flex items-center justify-between gap-4">
          <div className="text-sm font-medium text-slate-500 truncate">
            ReliefRoute <span className="mx-1.5 text-stone-400">/</span>{' '}
            <span className="text-slate-900 font-semibold">{breadcrumb}</span>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            {onRefresh && (
              <button
                onClick={onRefresh}
                disabled={refreshing}
                className="inline-flex items-center gap-1.5 rounded-lg border border-stone-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-stone-50 cursor-pointer"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            )}
            <button
              onClick={() => {
                logout();
                onBackHome();
              }}
              className="lg:hidden rounded-lg border border-stone-300 px-3 py-1.5 text-xs font-medium text-slate-700 cursor-pointer"
            >
              Sign Out
            </button>
          </div>
        </header>

        <main className="flex-1 p-6 max-w-7xl w-full mx-auto">{children}</main>
      </div>
    </div>
  );
}
