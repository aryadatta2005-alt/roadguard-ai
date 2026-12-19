import type { ReactNode } from 'react';
import { AlertTriangle, ShieldAlert } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';

interface AuthLayoutProps {
  title: string;
  subtitle: string;
  children: ReactNode;
}

export function AuthLayout({ title, subtitle, children }: AuthLayoutProps) {
  const { isConfigured, sessionExpiredNotice, clearSessionExpiredNotice } = useAuth();

  return (
    <div className="relative flex min-h-[100dvh] flex-col justify-between overflow-hidden bg-[#0f1115] px-4 py-8 text-[#f8fafc] sm:px-6">
      {/* Subtle highway asphalt & amber lane-marking inspired background */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 overflow-hidden"
      >
        <div
          className="absolute inset-0 opacity-30"
          style={{
            backgroundImage:
              'radial-gradient(circle at 50% 0%, rgba(245, 158, 11, 0.14), transparent 55%)',
          }}
        />
        <svg
          className="absolute inset-x-0 bottom-0 h-56 w-full opacity-[0.07]"
          viewBox="0 0 1200 220"
          preserveAspectRatio="none"
        >
          <path d="M120 220 L520 0 L680 0 L1080 220 Z" fill="#1e293b" />
          <line
            x1="600"
            y1="8"
            x2="600"
            y2="215"
            stroke="#f59e0b"
            strokeWidth="8"
            strokeDasharray="24 18"
          />
        </svg>
      </div>

      <header className="relative z-10 mx-auto flex w-full max-w-md items-center justify-center gap-3 pt-2">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-amber-500/45 bg-amber-500/15 text-amber-400 shadow-lg shadow-black/30">
          <ShieldAlert className="h-6 w-6" aria-hidden="true" />
        </div>
        <div>
          <div className="text-lg font-bold tracking-tight text-[#f8fafc]">
            RoadGuard AI
          </div>
          <div className="text-xs font-medium text-[#94a3b8]">
            Road Surface Intelligence Platform
          </div>
        </div>
      </header>

      <main className="relative z-10 mx-auto my-8 w-full max-w-md">
        <section className="rounded-2xl border border-[#2b3240] bg-[#161a21]/95 p-6 shadow-2xl shadow-black/50 backdrop-blur-sm sm:p-8">
          <div className="mb-6">
            <h1 className="text-xl font-semibold tracking-tight text-[#f8fafc] sm:text-2xl">
              {title}
            </h1>
            <p className="mt-1.5 text-sm text-[#94a3b8]">{subtitle}</p>
          </div>

          {!isConfigured ? (
            <div
              role="alert"
              className="mb-5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs leading-relaxed text-amber-100"
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0 text-amber-400"
                  aria-hidden="true"
                />
                <div>
                  <p className="font-semibold text-amber-200">
                    Firebase Web Configuration Required
                  </p>
                  <p className="mt-1 text-amber-100/85">
                    Add your <code className="font-mono">VITE_FIREBASE_*</code> keys
                    in <code className="font-mono">frontend/.env</code> (see{' '}
                    <code className="font-mono">frontend/.env.example</code>) and
                    restart Vite.
                  </p>
                </div>
              </div>
            </div>
          ) : null}

          {sessionExpiredNotice ? (
            <div
              role="alert"
              className="mb-5 flex items-start justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs text-amber-100"
            >
              <span>{sessionExpiredNotice}</span>
              <button
                type="button"
                onClick={clearSessionExpiredNotice}
                className="shrink-0 font-medium text-amber-300 underline hover:text-amber-200"
              >
                Dismiss
              </button>
            </div>
          ) : null}

          {children}
        </section>
      </main>

      <footer className="relative z-10 mx-auto w-full max-w-md text-center text-xs text-[#64748b]">
        Protected infrastructure workspace · Token-verified FastAPI backend
      </footer>
    </div>
  );
}
