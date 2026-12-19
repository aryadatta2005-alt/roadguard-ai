import { NavLink } from 'react-router-dom';
import { LogOut, ShieldAlert, ShieldCheck, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import type { HealthResponse } from '../../types/health';
import { StatusDot } from '../ui/StatusDot';
import { NAV_ITEMS } from './navItems';

interface SidebarNavProps {
  health: HealthResponse | null;
  healthLoading: boolean;
  healthError: string | null;
  onNavigate?: () => void;
  showCloseButton?: boolean;
  onClose?: () => void;
}

export function SidebarNav({
  health,
  healthLoading,
  healthError,
  onNavigate,
  showCloseButton = false,
  onClose,
}: SidebarNavProps) {
  const { user, logout } = useAuth();
  const apiTone = healthLoading
    ? 'neutral'
    : healthError
      ? 'danger'
      : health?.status === 'ok'
        ? 'success'
        : 'warning';

  const apiLabel = healthLoading
    ? 'Checking API...'
    : healthError
      ? 'API Offline'
      : 'API Connected';

  return (
    <div className="flex h-full flex-col justify-between p-4">
      <div>
        <div className="mb-6 flex items-center justify-between gap-2 px-1">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-amber-500/40 bg-amber-500/15 text-amber-400">
              <ShieldAlert className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <div className="text-sm font-bold tracking-tight text-[#f8fafc]">
                RoadGuard AI
              </div>
              <div className="text-[11px] font-medium text-[#94a3b8]">
                Infrastructure CV
              </div>
            </div>
          </div>

          {showCloseButton && onClose ? (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close navigation menu"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[#2b3240] bg-[#1d222b] text-[#cbd5e1] hover:bg-[#232935]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : null}
        </div>

        <nav aria-label="Primary">
          <ul className="space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              return (
                <li key={item.path}>
                  <NavLink
                    to={item.path}
                    end={item.path === '/'}
                    onClick={onNavigate}
                    className={({ isActive }) =>
                      `flex min-h-10 items-center justify-between gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                        isActive
                          ? 'border border-amber-500/40 bg-amber-500/12 text-[#f8fafc]'
                          : 'border border-transparent text-[#cbd5e1] hover:bg-[#1d222b] hover:text-[#f8fafc]'
                      }`
                    }
                  >
                    {({ isActive }) => (
                      <>
                        <span className="flex items-center gap-2.5">
                          <Icon
                            className={`h-4 w-4 shrink-0 ${
                              isActive ? 'text-amber-400' : 'text-[#94a3b8]'
                            }`}
                            aria-hidden="true"
                          />
                          <span>{item.label}</span>
                        </span>
                        {item.phaseBadge ? (
                          <span className="rounded border border-[#2b3240] bg-[#14171d] px-1.5 py-0.5 text-[10px] font-medium text-[#94a3b8]">
                            {item.phaseBadge}
                          </span>
                        ) : null}
                      </>
                    )}
                  </NavLink>
                </li>
              );
            })}
          </ul>
        </nav>
      </div>

      <div className="mt-6 space-y-3">
        <div className="rounded-lg border border-[#2b3240] bg-[#12151b] p-3">
          <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#94a3b8]">
            Runtime Status
          </div>
          <div className="space-y-1.5">
            <StatusDot tone={apiTone} label={apiLabel} />
            <StatusDot
              tone={health?.model.configured ? 'success' : 'warning'}
              label={
                health?.model.configured
                  ? 'Model Configured'
                  : 'Model Not Configured'
              }
            />
          </div>
        </div>

        {user ? (
          <div className="rounded-lg border border-[#2b3240] bg-[#12151b] p-3">
            <div className="flex items-center gap-2 text-xs font-medium text-[#f8fafc]">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
              <span className="truncate" title={user.email ?? user.uid}>
                {user.displayName || user.email || 'Operator'}
              </span>
            </div>
            {user.displayName && user.email ? (
              <div className="mt-0.5 truncate text-[11px] text-[#94a3b8]" title={user.email}>
                {user.email}
              </div>
            ) : null}
            <button
              type="button"
              onClick={() => {
                onNavigate?.();
                void logout();
              }}
              className="mt-2.5 inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#3d4659] bg-[#1d222b] px-2.5 py-1.5 text-xs font-medium text-[#cbd5e1] transition-colors hover:border-red-500/40 hover:bg-red-500/10 hover:text-red-200"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Sign Out</span>
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
