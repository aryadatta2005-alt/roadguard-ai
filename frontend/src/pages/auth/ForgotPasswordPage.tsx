import { type FormEvent, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, ArrowLeft, CheckCircle2, KeyRound, Loader2 } from 'lucide-react';
import { AuthLayout } from '../../components/auth/AuthLayout';
import { useAuth } from '../../context/AuthContext';
import { mapFirebaseAuthError } from '../../utils/authErrors';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function ForgotPasswordPage() {
  const { sendPasswordReset, isConfigured } = useAuth();
  const emailRef = useRef<HTMLInputElement | null>(null);

  const [email, setEmail] = useState('');
  const [emailTouched, setEmailTouched] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const emailError =
    emailTouched && !EMAIL_PATTERN.test(email.trim())
      ? 'Enter a valid email address in the format name@example.com.'
      : null;

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setEmailTouched(true);
    setFormError(null);

    const trimmedEmail = email.trim();
    if (!EMAIL_PATTERN.test(trimmedEmail)) {
      emailRef.current?.focus();
      return;
    }

    setSubmitting(true);
    try {
      await sendPasswordReset(trimmedEmail);
      setSent(true);
    } catch (err) {
      setFormError(mapFirebaseAuthError(err, 'reset'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthLayout
      title="Reset your password"
      subtitle="Enter your registered email address to receive a Firebase password reset link."
    >
      {sent ? (
        <div className="space-y-4">
          <div
            role="status"
            className="flex items-start gap-3 rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-4 text-xs leading-relaxed text-emerald-100"
          >
            <CheckCircle2
              className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400"
              aria-hidden="true"
            />
            <div>
              <p className="font-semibold text-emerald-200">
                Reset instructions sent
              </p>
              <p className="mt-1 text-emerald-100/85">
                If an account exists for{' '}
                <strong className="font-mono text-white">{email.trim()}</strong>,
                check your inbox and spam folder for the reset link.
              </p>
            </div>
          </div>

          <Link
            to="/login"
            className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-semibold text-[#0f1115] transition-colors hover:bg-amber-400"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Return to Sign In</span>
          </Link>
        </div>
      ) : (
        <>
          {formError ? (
            <div
              role="alert"
              className="mb-5 flex items-start gap-2.5 rounded-xl border border-red-500/40 bg-red-500/10 p-3.5 text-xs leading-relaxed text-red-200"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" aria-hidden="true" />
              <span>{formError}</span>
            </div>
          ) : null}

          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            <div className="space-y-1.5">
              <label htmlFor="reset-email" className="block text-sm font-medium text-[#e2e8f0]">
                Account Email
                <span className="ms-1 text-amber-400" aria-hidden="true">
                  *
                </span>
              </label>
              <input
                ref={emailRef}
                id="reset-email"
                name="email"
                type="email"
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                  if (formError) setFormError(null);
                }}
                onBlur={() => setEmailTouched(true)}
                autoComplete="username"
                spellCheck={false}
                autoCapitalize="none"
                autoCorrect="off"
                enterKeyHint="done"
                required
                disabled={submitting}
                placeholder="engineer@roadguard.ai"
                aria-invalid={emailError ? 'true' : 'false'}
                aria-describedby={emailError ? 'reset-email-error' : undefined}
                className={`rg-auth-input w-full rounded-xl border bg-[#12151b] px-3.5 py-2.5 text-[#f8fafc] placeholder-[#64748b] transition-colors focus:border-amber-400 ${
                  emailError ? 'rg-user-invalid border-red-500' : 'border-[#2b3240]'
                }`}
              />
              {emailError ? (
                <p id="reset-email-error" className="text-xs font-medium text-red-400">
                  Error: {emailError}
                </p>
              ) : null}
            </div>

            <button
              type="submit"
              disabled={submitting || !isConfigured}
              className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-semibold text-[#0f1115] transition-colors hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-55"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Sending Reset Email…</span>
                </>
              ) : (
                <>
                  <KeyRound className="h-4 w-4" aria-hidden="true" />
                  <span>Send Reset Link</span>
                </>
              )}
            </button>
          </form>

          <div className="mt-6 border-t border-[#2b3240] pt-5 text-center text-xs text-[#94a3b8]">
            Remembered your password?{' '}
            <Link
              to="/login"
              className="font-semibold text-amber-400 hover:text-amber-300"
            >
              Back to Sign In
            </Link>
          </div>
        </>
      )}
    </AuthLayout>
  );
}
