import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from 'react';
import { LogOut, MailWarning, Menu, RefreshCw, UserCheck } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import type { UseHealthCheckResult } from '../../hooks/useHealthCheck';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { NAV_ITEMS } from './navItems';
import { SidebarNav } from './SidebarNav';

interface AppShellProps {
  healthState: UseHealthCheckResult;
  children: ReactNode;
}

export function AppShell({ healthState, children }: AppShellProps) {
  const { pathname } = useLocation();
  const drawerId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const isHistoryDetail = pathname.startsWith('/history/');
  const isResultsDetail = pathname.startsWith('/results/');
  const currentNav = isHistoryDetail
    ? {
        ...(NAV_ITEMS.find((item) => item.path === '/history') ?? NAV_ITEMS[0]),
        pageTitle: 'Inspection Detail',
      }
    : isResultsDetail
      ? (NAV_ITEMS.find((item) => item.path === '/results') ?? NAV_ITEMS[0])
      : (NAV_ITEMS.find((item) => item.path === pathname) ?? NAV_ITEMS[0]);

  useEffect(() => {
    document.title = `${currentNav.pageTitle} | RoadGuard AI`;
  }, [currentNav.pageTitle]);

  const openDrawer = useCallback(async () => {
    const dialog = dialogRef.current;
    const scroller = scrollerRef.current;
    if (!dialog || !scroller) return;

    if (!dialog.open) {
      dialog.showModal();
    }
    if (!CSS.supports('scroll-initial-target', 'nearest')) {
      scroller.scrollTo({ left: scroller.offsetWidth, behavior: 'instant' });
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      );
    }
    setDrawerOpen(true);
    scroller.scrollTo({ left: 0, behavior: 'auto' });
  }, []);

  const closeDrawer = useCallback(() => {
    const dialog = dialogRef.current;
    const scroller = scrollerRef.current;
    if (!dialog || !scroller || !dialog.open) return;
    scroller.scrollTo({ left: scroller.offsetWidth, behavior: 'auto' });
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    const sheet = sheetRef.current;
    if (!dialog || !sheet) return;

    const visibleThreshold = 1 / Math.max(window.innerWidth, 1);
    const observer = new IntersectionObserver(
      (entries) => {
        const latest = entries.at(-1);
        if (!latest) return;
        if (latest.intersectionRatio < visibleThreshold && dialog.open) {
          dialog.close();
          setDrawerOpen(false);
        } else if (latest.intersectionRatio === 1) {
          setDrawerOpen(true);
        }
      },
      { root: dialog, threshold: [visibleThreshold, 1] }
    );

    observer.observe(sheet);
    return () => observer.disconnect();
  }, []);

  const { health, loading, error, refresh } = healthState;
  const { user, emailVerified, logout } = useAuth();

  return (
    <div className="min-h-[100dvh] bg-[#0f1115] text-[#f8fafc] lg:grid lg:grid-cols-[16.5rem_1fr]">
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>

      {/* Desktop persistent sidebar */}
      <aside className="hidden border-r border-[#2b3240] bg-[#161a21] lg:sticky lg:top-0 lg:block lg:h-[100dvh] lg:overflow-y-auto">
        <SidebarNav
          health={health}
          healthLoading={loading}
          healthError={error}
        />
      </aside>

      {/* Mobile swipeable modal navigation drawer */}
      <dialog
        ref={dialogRef}
        id={drawerId}
        aria-label="Navigation menu"
        className="rg-drawer lg:hidden"
        onClick={(event) => {
          if (sheetRef.current && !sheetRef.current.contains(event.target as Node)) {
            closeDrawer();
          }
        }}
        onCancel={(event) => {
          if (event.cancelable) {
            event.preventDefault();
            closeDrawer();
          }
        }}
      >
        <div ref={scrollerRef} className="rg-drawer-scroller">
          <div ref={sheetRef} className="rg-drawer-sheet">
            <SidebarNav
              health={health}
              healthLoading={loading}
              healthError={error}
              showCloseButton
              onClose={closeDrawer}
              onNavigate={closeDrawer}
            />
          </div>
        </div>
      </dialog>

      {/* Main workspace */}
      <div className="flex min-w-0 flex-col">
        <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 border-b border-[#2b3240] bg-[#14171d]/95 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={openDrawer}
              aria-label="Open navigation menu"
              aria-expanded={drawerOpen}
              aria-controls={drawerId}
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[#3d4659] bg-[#1d222b] text-[#f8fafc] hover:bg-[#232935] lg:hidden"
            >
              <Menu className="h-4 w-4" aria-hidden="true" />
            </button>
            <div>
              <h1
                id="main-content"
                tabIndex={-1}
                className="text-base font-semibold tracking-tight text-[#f8fafc] sm:text-lg"
              >
                {currentNav.pageTitle}
              </h1>
              <p className="text-xs text-[#94a3b8]">
                Road Inspection &amp; Live Hazard Intelligence
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {loading ? (
              <Badge tone="neutral">Checking Backend...</Badge>
            ) : error ? (
              <Badge tone="danger">Backend Unreachable</Badge>
            ) : (
              <Badge tone="success">API Online (v{health?.version})</Badge>
            )}

            <Badge tone={health?.model.configured ? 'success' : 'amber'}>
              {health?.model.configured
                ? 'YOLO Model Ready'
                : 'Model Not Configured'}
            </Badge>

            <Button
              variant="secondary"
              onClick={refresh}
              disabled={loading}
              aria-label="Refresh backend health check"
              className="text-xs"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span className="hidden sm:inline">Refresh Status</span>
            </Button>

            {user ? (
              <div className="flex items-center gap-2 border-s border-[#2b3240] ps-2.5">
                <div
                  className="hidden items-center gap-1.5 rounded-lg border border-[#2b3240] bg-[#12151b] px-2.5 py-1.5 text-xs text-[#cbd5e1] md:flex"
                  title={user.email ?? user.uid}
                >
                  <UserCheck className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                  <span className="max-w-[11rem] truncate font-medium">
                    {user.email ?? user.displayName ?? 'Operator'}
                  </span>
                </div>
                <Button
                  variant="ghost"
                  onClick={() => void logout()}
                  aria-label="Sign out"
                  className="text-xs text-[#cbd5e1] hover:text-red-200"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">Sign Out</span>
                </Button>
              </div>
            ) : null}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6">
          <div className="mx-auto max-w-7xl space-y-5">
            {user && !emailVerified ? (
              <div
                role="status"
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-100"
              >
                <div className="flex items-center gap-2">
                  <MailWarning className="h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
                  <span>
                    Email address <strong className="font-mono">{user.email}</strong> is not
                    verified yet.
                  </span>
                </div>
                <Link
                  to="/verify-email"
                  className="font-semibold text-amber-300 underline hover:text-amber-200"
                >
                  Verify Email
                </Link>
              </div>
            ) : null}
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
