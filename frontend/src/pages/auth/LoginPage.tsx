import { type FormEvent, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AlertCircle, ArrowRight, Loader2, LogIn } from 'lucide-react';
import { AuthLayout } from '../../components/auth/AuthLayout';
import { PasswordInput } from '../../components/auth/PasswordInput';
import { sanitizeRedirectTarget } from '../../components/auth/ProtectedRoute';
import { useAuth } from '../../context/AuthContext';
import { mapFirebaseAuthError } from '../../utils/authErrors';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function LoginPage() {
  const { login, loginWithGoogle, googleEnabled, isConfigured } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const redirectTarget = sanitizeRedirectTarget(
    (location.state as { from?: unknown } | null)?.from
  );

  const emailRef = useRef<HTMLInputElement | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);

  const [emailTouched, setEmailTouched] = useState(false);
  const [passwordTouched, setPasswordTouched] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [googleSubmitting, setGoogleSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const emailError =
    emailTouched && !EMAIL_PATTERN.test(email.trim())
      ? 'Enter an email address in the format name@example.com.'
      : null;
  const passwordError =
    passwordTouched && password.length === 0
      ? 'Enter your account password.'
      : null;

  const busy = submitting || googleSubmitting;

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setEmailTouched(true);
    setPasswordTouched(true);
    setFormError(null);

    const trimmedEmail = email.trim();
    if (!EMAIL_PATTERN.test(trimmedEmail)) {
      emailRef.current?.focus();
      return;
    }
    if (!password) {
      return;
    }

    setSubmitting(true);
    try {
      await login(trimmedEmail, password, rememberMe);
      navigate(redirectTarget, { replace: true });
    } catch (err) {
      setFormError(mapFirebaseAuthError(err, 'login'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleLogin = async () => {
    if (!googleEnabled) return;
    setFormError(null);
    setGoogleSubmitting(true);
    try {
      await loginWithGoogle();
      navigate(redirectTarget, { replace: true });
    } catch (err) {
      setFormError(mapFirebaseAuthError(err, 'google'));
    } finally {
      setGoogleSubmitting(false);
    }
  };

  return (
    <AuthLayout
      title="Sign in to RoadGuard AI"
      subtitle="Access your road damage inspections, history, maps, and reports."
    >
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
          <label htmlFor="login-email" className="block text-sm font-medium text-[#e2e8f0]">
            Email Address
            <span className="ms-1 text-amber-400" aria-hidden="true">
              *
            </span>
          </label>
          <input
            ref={emailRef}
            id="login-email"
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
            enterKeyHint="next"
            required
            disabled={busy}
            placeholder="engineer@roadguard.ai"
            aria-invalid={emailError ? 'true' : 'false'}
            aria-describedby={emailError ? 'login-email-error' : undefined}
            className={`rg-auth-input w-full rounded-xl border bg-[#12151b] px-3.5 py-2.5 text-[#f8fafc] placeholder-[#64748b] transition-colors focus:border-amber-400 ${
              emailError ? 'rg-user-invalid border-red-500' : 'border-[#2b3240]'
            }`}
          />
          {emailError ? (
            <p id="login-email-error" className="text-xs font-medium text-red-400">
              Error: {emailError}
            </p>
          ) : null}
        </div>

        <PasswordInput
          id="login-password"
          name="password"
          label="Password"
          value={password}
          onChange={(event) => {
            setPassword(event.target.value);
            if (formError) setFormError(null);
          }}
          onBlur={() => setPasswordTouched(true)}
          autoComplete="current-password"
          enterKeyHint="done"
          required
          disabled={busy}
          invalid={Boolean(passwordError)}
          errorId="login-password-error"
          errorMessage={passwordError}
          placeholder="Enter your password"
        />

        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-xs">
          <label className="inline-flex cursor-pointer items-center gap-2 text-[#cbd5e1]">
            <input
              id="remember-session"
              name="remember"
              type="checkbox"
              checked={rememberMe}
              onChange={(event) => setRememberMe(event.target.checked)}
              disabled={busy}
              className="h-4 w-4 rounded border-[#3d4659] bg-[#12151b] text-amber-500"
            />
            <span>Keep me signed in</span>
          </label>

          <Link
            to="/forgot-password"
            className="font-medium text-amber-400 transition-colors hover:text-amber-300"
          >
            Forgot password?
          </Link>
        </div>

        <button
          type="submit"
          disabled={busy || !isConfigured}
          className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-semibold text-[#0f1115] transition-colors hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-55"
        >
          {submitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>Signing In…</span>
            </>
          ) : (
            <>
              <LogIn className="h-4 w-4" aria-hidden="true" />
              <span>Sign In</span>
            </>
          )}
        </button>
      </form>

      {googleEnabled ? (
        <div className="mt-5">
          <div className="relative my-4 flex items-center">
            <div className="flex-grow border-t border-[#2b3240]" />
            <span className="mx-3 shrink-0 text-[11px] font-medium uppercase tracking-wider text-[#64748b]">
              Or continue with
            </span>
            <div className="flex-grow border-t border-[#2b3240]" />
          </div>

          <button
            type="button"
            onClick={() => void handleGoogleLogin()}
            disabled={busy || !isConfigured}
            className="inline-flex min-h-11 w-full items-center justify-center gap-2.5 rounded-xl border border-[#3d4659] bg-[#1d222b] px-4 py-2.5 text-sm font-medium text-[#f8fafc] transition-colors hover:bg-[#232935] disabled:cursor-not-allowed disabled:opacity-55"
          >
            {googleSubmitting ? (
              <Loader2 className="h-4 w-4 animate-spin text-amber-400" aria-hidden="true" />
            ) : (
              <span
                aria-hidden="true"
                className="flex h-5 w-5 items-center justify-center rounded-full bg-white text-xs font-bold text-[#0f1115]"
              >
                G
              </span>
            )}
            <span>Sign in with Google</span>
          </button>
        </div>
      ) : null}

      <div className="mt-6 border-t border-[#2b3240] pt-5 text-center text-xs text-[#94a3b8]">
        Need an inspection operator account?{' '}
        <Link
          to="/register"
          state={{ from: redirectTarget }}
          className="inline-flex items-center gap-1 font-semibold text-amber-400 hover:text-amber-300"
        >
          <span>Create account</span>
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      </div>
    </AuthLayout>
  );
}
