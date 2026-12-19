import { Loader2, ShieldAlert } from 'lucide-react';

export function AuthLoadingScreen() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex min-h-[100dvh] flex-col items-center justify-center gap-4 bg-[#0f1115] px-4 text-[#f8fafc]"
    >
      <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-amber-500/40 bg-amber-500/15 text-amber-400">
        <ShieldAlert className="h-6 w-6" aria-hidden="true" />
      </div>
      <div className="flex items-center gap-2.5 text-sm font-medium text-[#cbd5e1]">
        <Loader2 className="h-4 w-4 animate-spin text-amber-400" aria-hidden="true" />
        <span>Verifying RoadGuard AI session…</span>
      </div>
    </div>
  );
}
