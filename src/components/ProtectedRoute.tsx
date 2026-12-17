import type { ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.tsx';
import type { UserRole } from '../types/domain.ts';

interface ProtectedRouteProps {
  allowedRoles: UserRole[];
  children: ReactNode;
}

export function ProtectedRoute({ allowedRoles, children }: ProtectedRouteProps) {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 text-sm text-slate-500 dark:text-slate-400">
        Verifying session...
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  if (!allowedRoles.includes(user.role)) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-6">
        <div className="max-w-sm w-full rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 text-center space-y-3">
          <p className="font-mono text-xs font-semibold text-red-600 dark:text-red-400">
            403 Forbidden
          </p>
          <h1 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
            Access Restricted
          </h1>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Your role ({user.role}) does not have permission to access this console.
          </p>
          <Navigate to={user.role === 'rider' ? '/rider' : '/'} replace />
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
