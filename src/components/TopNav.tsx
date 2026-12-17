import { ChevronDown, LogOut, Moon, Plus, Sun, Users, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { apiClient } from '../api/client.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { useTheme } from '../context/ThemeContext.tsx';

interface TopNavProps {
  onNewOrder?: () => void;
}

interface AccountRow {
  id: number;
  name: string;
  email: string;
  role: 'admin' | 'rider';
  provider: 'google' | 'password';
  createdAt: string;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0]![0] ?? ''}${parts[1]![0] ?? ''}`.toUpperCase();
  }
  return name.slice(0, 2).toUpperCase();
}

export function TopNav({ onNewOrder }: TopNavProps) {
  const { user, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const location = useLocation();

  const [menuOpen, setMenuOpen] = useState(false);
  const [accountsOpen, setAccountsOpen] = useState(false);
  const [accounts, setAccounts] = useState<AccountRow[]>([]);
  const [loadingAccounts, setLoadingAccounts] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  if (!user) return null;

  const isAdmin = user.role === 'admin';

  const handleOpenAccounts = async () => {
    setMenuOpen(false);
    setAccountsOpen(true);
    setLoadingAccounts(true);
    try {
      const res = await apiClient.get<{ accounts: AccountRow[] }>('/auth/accounts');
      setAccounts(res.data.accounts);
    } catch {
      setAccounts([]);
    } finally {
      setLoadingAccounts(false);
    }
  };

  return (
    <>
      <header className="sticky top-0 z-30 bg-white/95 dark:bg-slate-950/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800">
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-8">
          {/* Zone 1: Single-element Brand Wordmark */}
          <Link
            to={isAdmin ? '/' : '/rider'}
            className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0"
          >
            DispatchOps
          </Link>

          {/* Zone 2: Clean Single-Line Nav Links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
            {isAdmin ? (
              <>
                <Link
                  to="/"
                  className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
                    location.pathname === '/'
                      ? 'border-emerald-600 text-slate-900 dark:text-slate-100'
                      : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  Dispatch
                </Link>
                <Link
                  to="/reports"
                  className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
                    location.pathname === '/reports'
                      ? 'border-emerald-600 text-slate-900 dark:text-slate-100'
                      : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  Reports
                </Link>
              </>
            ) : (
              <Link
                to="/rider"
                className="whitespace-nowrap shrink-0 py-1 border-b-2 border-emerald-600 text-slate-900 dark:text-slate-100"
              >
                My Deliveries
              </Link>
            )}
          </nav>

          {/* Zone 3: Primary Action + Account Menu */}
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            {isAdmin && onNewOrder && (
              <button
                type="button"
                onClick={onNewOrder}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                New Order
              </button>
            )}

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-900 transition-colors cursor-pointer"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            {/* Signed-in Account Trigger & Popover */}
            <div className="relative" ref={menuRef}>
              <button
                type="button"
                onClick={() => setMenuOpen((v) => !v)}
                className="min-h-[40px] px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900 inline-flex items-center gap-2 transition-colors cursor-pointer"
              >
                <span className="w-6 h-6 rounded-md bg-emerald-600 text-white text-[11px] font-bold inline-flex items-center justify-center shrink-0">
                  {getInitials(user.name)}
                </span>
                <span className="hidden sm:flex flex-col items-start text-left leading-tight">
                  <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 max-w-[120px] truncate">
                    {user.name}
                  </span>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400 capitalize">
                    {user.role}
                  </span>
                </span>
                <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
              </button>

              {menuOpen && (
                <div className="absolute right-0 mt-2 w-72 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-lg p-3 z-50">
                  <div className="pb-3 border-b border-slate-100 dark:border-slate-800">
                    <div className="flex items-center gap-2.5">
                      <span className="w-9 h-9 rounded-lg bg-emerald-600 text-white text-xs font-bold inline-flex items-center justify-center shrink-0">
                        {getInitials(user.name)}
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                          {user.name}
                        </div>
                        <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {user.email}
                        </div>
                      </div>
                    </div>

                    <div className="mt-2.5 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span>
                        Role:{' '}
                        <strong className="text-slate-800 dark:text-slate-200 capitalize">
                          {user.role}
                        </strong>
                        {user.riderId ? ` (#${user.riderId})` : ''}
                      </span>
                      <span>
                        {user.authProvider === 'firebase' ? 'Google Auth' : 'Password JWT'}
                      </span>
                    </div>
                  </div>

                  <div className="pt-2 space-y-1">
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => void handleOpenAccounts()}
                        className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 text-left text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-2 cursor-pointer"
                      >
                        <Users className="w-3.5 h-3.5 text-slate-500" />
                        Registered Accounts
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        void logout();
                      }}
                      className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/30 text-left text-xs font-medium text-red-700 dark:text-red-400 inline-flex items-center gap-2 cursor-pointer"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      Sign Out
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Registered Accounts Modal (Admin) */}
      {accountsOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
                  Registered Accounts
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  All signed-in Google accounts, registered team members, and fleet riders.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAccountsOpen(false)}
                aria-label="Close accounts modal"
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="max-h-[420px] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 p-2">
              {loadingAccounts ? (
                <div className="p-4 text-xs text-slate-500 dark:text-slate-400">
                  Loading accounts...
                </div>
              ) : (
                accounts.map((acc) => {
                  const isCurrent = acc.email === user.email;
                  return (
                    <div
                      key={acc.id}
                      className="px-3 py-2.5 flex items-center justify-between gap-3 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/50"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="w-8 h-8 rounded-lg bg-slate-900 dark:bg-slate-800 text-white text-[11px] font-bold inline-flex items-center justify-center shrink-0">
                          {getInitials(acc.name)}
                        </span>
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {acc.name}{' '}
                            {isCurrent && (
                              <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                                (You)
                              </span>
                            )}
                          </div>
                          <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {acc.email}
                          </div>
                        </div>
                      </div>
                      <div className="text-right shrink-0 text-[11px]">
                        <div className="font-semibold text-slate-800 dark:text-slate-200 capitalize">
                          {acc.role}
                        </div>
                        <div className="text-slate-400 dark:text-slate-500">
                          {acc.provider === 'google' ? 'Google' : 'Password'}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
