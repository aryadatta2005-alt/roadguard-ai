import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertCircle, CheckCircle2, Loader2, MailCheck, RefreshCw } from 'lucide-react';
import { AuthLayout } from '../../components/auth/AuthLayout';
import { useAuth } from '../../context/AuthContext';
import { mapFirebaseAuthError } from '../../utils/authErrors';

export function VerifyEmailPage() {
  const { user, emailVerified, resendVerificationEmail, refreshUser, logout } = useAuth();
  const navigate = useNavigate();

  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [resending, setResending] = useState(false);
  const [checking, setChecking] = useState(false);

  const handleResend = async () => {
    setErrorMessage(null);
    setStatusMessage(null);
    setResending(true);
    try {
      await resendVerificationEmail();
      setStatusMessage('Verification link resent to your email address.');
    } catch (err) {
      setErrorMessage(mapFirebaseAuthError(err, 'verify'));
    } finally {
      setResending(false);
    }
  };

  const handleRefreshStatus = async () => {
    setErrorMessage(null);
    setStatusMessage(null);
    setChecking(true);
    try {
      const verified = await refreshUser();
      if (verified) {
        navigate('/', { replace: true });
      } else {
        setStatusMessage(
          'Email is not verified yet. Open the confirmation link in your email first.'
        );
      }
    } catch (err) {
      setErrorMessage(mapFirebaseAuthError(err, 'verify'));
    } finally {
      setChecking(false);
    }
  };

  return (
    <AuthLayout
      title="Email verification"
      subtitle="Confirm your email ownership to secure account recovery and notifications."
    >
      <div className="space-y-4">
        <div className="flex items-start gap-3 rounded-xl border border-[#2b3240] bg-[#12151b] p-4 text-xs leading-relaxed text-[#cbd5e1]">
          <MailCheck
            className="mt-0.5 h-5 w-5 shrink-0 text-amber-400"
            aria-hidden="true"
          />
          <div>
            <p className="font-semibold text-[#f8fafc]">
              Signed in as {user?.email ?? 'Unknown account'}
            </p>
            <p className="mt-1 text-[#94a3b8]">
              Status:{' '}
              <span
                className={
                  emailVerified ? 'font-medium text-emerald-300' : 'font-medium text-amber-300'
                }
              >
                {emailVerified ? 'Verified' : 'Pending verification'}
              </span>
            </p>
          </div>
        </div>

        {errorMessage ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-200"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
        ) : null}

        {statusMessage ? (
          <div
            role="status"
            className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-100"
          >
            {statusMessage}
          </div>
        ) : null}

        {emailVerified ? (
          <Link
            to="/"
            className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-semibold text-[#0f1115] transition-colors hover:bg-amber-400"
          >
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            <span>Continue to Dashboard</span>
          </Link>
        ) : (
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={() => void handleRefreshStatus()}
              disabled={checking}
              className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-semibold text-[#0f1115] transition-colors hover:bg-amber-400 disabled:opacity-55"
            >
              {checking ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
              )}
              <span>I Have Verified My Email</span>
            </button>

            <button
              type="button"
              onClick={() => void handleResend()}
              disabled={resending}
              className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-[#3d4659] bg-[#1d222b] px-4 py-2.5 text-xs font-medium text-[#f8fafc] transition-colors hover:bg-[#232935] disabled:opacity-55"
            >
              {resending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" aria-hidden="true" />
              ) : null}
              <span>Resend Verification Email</span>
            </button>
          </div>
        )}

        <div className="flex items-center justify-between border-t border-[#2b3240] pt-4 text-xs text-[#94a3b8]">
          {emailVerified ? (
            <Link to="/" className="hover:text-[#f8fafc]">
              Back to Dashboard
            </Link>
          ) : (
            <span>Verification required before workspace access</span>
          )}
          <button
            type="button"
            onClick={() => void logout()}
            className="font-medium text-red-300 hover:text-red-200"
          >
            Sign Out
          </button>
        </div>
      </div>
    </AuthLayout>
  );
}
