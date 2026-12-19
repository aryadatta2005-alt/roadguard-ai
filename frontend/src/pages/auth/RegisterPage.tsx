import { type FormEvent, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Loader2,
  MailCheck,
  UserPlus,
} from 'lucide-react';
import { AuthLayout } from '../../components/auth/AuthLayout';
import { PasswordInput } from '../../components/auth/PasswordInput';
import { useAuth } from '../../context/AuthContext';
import {
  mapFirebaseAuthError,
  PASSWORD_PATTERN,
  validatePasswordStrength,
} from '../../utils/authErrors';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function RegisterPage() {
  const { register, resendVerificationEmail, refreshUser, isConfigured } = useAuth();
  const navigate = useNavigate();

  const nameRef = useRef<HTMLInputElement | null>(null);
  const emailRef = useRef<HTMLInputElement | null>(null);

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [acceptedTerms, setAcceptedTerms] = useState(false);

  const [nameTouched, setNameTouched] = useState(false);
  const [emailTouched, setEmailTouched] = useState(false);
  const [passwordTouched, setPasswordTouched] = useState(false);
  const [confirmTouched, setConfirmTouched] = useState(false);
  const [termsTouched, setTermsTouched] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [verificationSent, setVerificationSent] = useState(false);
  const [resendMessage, setResendMessage] = useState<string | null>(null);
  const [resending, setResending] = useState(false);

  const passwordStrength = validatePasswordStrength(password);

  const nameError =
    nameTouched && fullName.trim().length < 2
      ? 'Enter your full name (at least 2 characters).'
      : null;
  const emailError =
    emailTouched && !EMAIL_PATTERN.test(email.trim())
      ? 'Enter a valid email address in the format name@example.com.'
      : null;
  const passwordError =
    passwordTouched && !passwordStrength.valid
      ? 'Password does not meet all complexity requirements listed above.'
      : null;
  const confirmError =
    confirmTouched && confirmPassword !== password
      ? 'Passwords do not match.'
      : null;
  const termsError =
    termsTouched && !acceptedTerms
      ? 'Confirm the terms and privacy notice to create an account.'
      : null;

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setNameTouched(true);
    setEmailTouched(true);
    setPasswordTouched(true);
    setConfirmTouched(true);
    setTermsTouched(true);
    setFormError(null);

    if (fullName.trim().length < 2) {
      nameRef.current?.focus();
      return;
    }
    if (!EMAIL_PATTERN.test(email.trim())) {
      emailRef.current?.focus();
      return;
    }
    if (!passwordStrength.valid || confirmPassword !== password || !acceptedTerms) {
      return;
    }

    setSubmitting(true);
    try {
      await register(fullName, email, password);
      setVerificationSent(true);
    } catch (err) {
      setFormError(mapFirebaseAuthError(err, 'register'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendVerification = async () => {
    setResendMessage(null);
    setFormError(null);
    setResending(true);
    try {
      await resendVerificationEmail();
      setResendMessage('A new verification link has been sent to your inbox.');
    } catch (err) {
      setFormError(mapFirebaseAuthError(err, 'verify'));
    } finally {
      setResending(false);
    }
  };

  const handleContinueAfterVerify = async () => {
    setFormError(null);
    setResendMessage(null);
    try {
      const verified = await refreshUser();
      if (verified) {
        navigate('/', { replace: true });
      } else {
        setResendMessage(
          'Email is still marked unverified. Click the link in your inbox, then continue.'
        );
      }
    } catch (err) {
      setFormError(mapFirebaseAuthError(err, 'verify'));
    }
  };

  if (verificationSent) {
    return (
      <AuthLayout
        title="Verify your email address"
        subtitle="Account created. Complete email verification to confirm ownership."
      >
        <div className="space-y-4">
          <div className="flex items-start gap-3 rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-4 text-xs leading-relaxed text-emerald-100">
            <MailCheck
              className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400"
              aria-hidden="true"
            />
            <div>
              <p className="font-semibold text-emerald-200">
                Verification email dispatched
              </p>
              <p className="mt-1 text-emerald-100/85">
                We sent a confirmation link to{' '}
                <strong className="font-mono text-white">{email.trim()}</strong>.
                Open the link in your inbox, then continue to RoadGuard AI.
              </p>
            </div>
          </div>

          {formError ? (
            <div
              role="alert"
              className="rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-200"
            >
              {formError}
            </div>
          ) : null}

          {resendMessage ? (
            <div
              role="status"
              className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-100"
            >
              {resendMessage}
            </div>
          ) : null}

          <div className="space-y-2.5 pt-1">
            <button
              type="button"
              onClick={() => void handleContinueAfterVerify()}
              className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-semibold text-[#0f1115] transition-colors hover:bg-amber-400"
            >
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              <span>I Have Verified — Enter Workspace</span>
            </button>

            <button
              type="button"
              onClick={() => void handleResendVerification()}
              disabled={resending}
              className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-[#3d4659] bg-[#1d222b] px-4 py-2.5 text-xs font-medium text-[#f8fafc] transition-colors hover:bg-[#232935] disabled:opacity-55"
            >
              {resending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" aria-hidden="true" />
              ) : null}
              <span>Resend Verification Email</span>
            </button>
          </div>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title="Create operator account"
      subtitle="Register with Firebase Authentication to isolate and protect your inspections."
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
          <label htmlFor="register-name" className="block text-sm font-medium text-[#e2e8f0]">
            Full Name
            <span className="ms-1 text-amber-400" aria-hidden="true">
              *
            </span>
          </label>
          <input
            ref={nameRef}
            id="register-name"
            name="fullName"
            type="text"
            value={fullName}
            onChange={(event) => setFullName(event.target.value)}
            onBlur={() => setNameTouched(true)}
            autoComplete="name"
            enterKeyHint="next"
            required
            disabled={submitting}
            placeholder="Alex Rivera"
            aria-invalid={nameError ? 'true' : 'false'}
            aria-describedby={nameError ? 'register-name-error' : undefined}
            className={`rg-auth-input w-full rounded-xl border bg-[#12151b] px-3.5 py-2.5 text-[#f8fafc] placeholder-[#64748b] transition-colors focus:border-amber-400 ${
              nameError ? 'rg-user-invalid border-red-500' : 'border-[#2b3240]'
            }`}
          />
          {nameError ? (
            <p id="register-name-error" className="text-xs font-medium text-red-400">
              Error: {nameError}
            </p>
          ) : null}
        </div>

        <div className="space-y-1.5">
          <label htmlFor="register-email" className="block text-sm font-medium text-[#e2e8f0]">
            Email Address
            <span className="ms-1 text-amber-400" aria-hidden="true">
              *
            </span>
          </label>
          <input
            ref={emailRef}
            id="register-email"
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
            disabled={submitting}
            placeholder="engineer@roadguard.ai"
            aria-invalid={emailError ? 'true' : 'false'}
            aria-describedby={emailError ? 'register-email-error' : undefined}
            className={`rg-auth-input w-full rounded-xl border bg-[#12151b] px-3.5 py-2.5 text-[#f8fafc] placeholder-[#64748b] transition-colors focus:border-amber-400 ${
              emailError ? 'rg-user-invalid border-red-500' : 'border-[#2b3240]'
            }`}
          />
          {emailError ? (
            <p id="register-email-error" className="text-xs font-medium text-red-400">
              Error: {emailError}
            </p>
          ) : null}
        </div>

        <PasswordInput
          id="register-password"
          name="newPassword"
          label="Password"
          value={password}
          onChange={(event) => {
            setPassword(event.target.value);
            if (formError) setFormError(null);
          }}
          onBlur={() => setPasswordTouched(true)}
          autoComplete="new-password"
          enterKeyHint="next"
          minLength={8}
          pattern={PASSWORD_PATTERN}
          required
          disabled={submitting}
          invalid={Boolean(passwordError)}
          describedBy="register-password-rules"
          errorId="register-password-error"
          errorMessage={passwordError}
          placeholder="Create a strong password"
          aboveInputSlot={
            <ul
              id="register-password-rules"
              className="grid grid-cols-2 gap-x-3 gap-y-1 rounded-lg border border-[#2b3240] bg-[#12151b]/70 px-3 py-2 text-[11px]"
            >
              {[
                ['8+ characters', passwordStrength.minLength],
                ['1 uppercase letter', passwordStrength.hasUppercase],
                ['1 lowercase letter', passwordStrength.hasLowercase],
                ['1 number', passwordStrength.hasNumber],
                ['1 special character', passwordStrength.hasSpecial],
              ].map(([ruleLabel, met]) => (
                <li
                  key={String(ruleLabel)}
                  className={`flex items-center gap-1.5 ${
                    met ? 'text-emerald-300' : 'text-[#94a3b8]'
                  }`}
                >
                  <Check
                    className={`h-3 w-3 shrink-0 ${
                      met ? 'text-emerald-400' : 'text-[#475569]'
                    }`}
                    aria-hidden="true"
                  />
                  <span>{ruleLabel}</span>
                </li>
              ))}
            </ul>
          }
        />

        <PasswordInput
          id="register-confirm-password"
          name="confirmPassword"
          label="Confirm Password"
          value={confirmPassword}
          onChange={(event) => setConfirmPassword(event.target.value)}
          onBlur={() => setConfirmTouched(true)}
          autoComplete="new-password"
          enterKeyHint="done"
          required
          disabled={submitting}
          invalid={Boolean(confirmError)}
          errorId="register-confirm-error"
          errorMessage={confirmError}
          placeholder="Re-enter your password"
        />

        <div className="space-y-1 pt-0.5">
          <label className="flex cursor-pointer items-start gap-2.5 text-xs leading-relaxed text-[#cbd5e1]">
            <input
              id="register-terms"
              name="acceptedTerms"
              type="checkbox"
              checked={acceptedTerms}
              onChange={(event) => {
                setAcceptedTerms(event.target.checked);
                setTermsTouched(true);
              }}
              required
              disabled={submitting}
              aria-invalid={termsError ? 'true' : 'false'}
              aria-describedby={termsError ? 'register-terms-error' : undefined}
              className="mt-0.5 h-4 w-4 shrink-0 rounded border-[#3d4659] bg-[#12151b] text-amber-500"
            />
            <span>
              I acknowledge that uploaded road inspection images and optional GPS
              coordinates are stored under my account UID solely for road damage
              assessment.
            </span>
          </label>
          {termsError ? (
            <p id="register-terms-error" className="text-xs font-medium text-red-400">
              Error: {termsError}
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
              <span>Creating Account…</span>
            </>
          ) : (
            <>
              <UserPlus className="h-4 w-4" aria-hidden="true" />
              <span>Create Account</span>
            </>
          )}
        </button>
      </form>

      <div className="mt-6 border-t border-[#2b3240] pt-5 text-center text-xs text-[#94a3b8]">
        Already registered?{' '}
        <Link to="/login" className="font-semibold text-amber-400 hover:text-amber-300">
          Sign in
        </Link>
      </div>
    </AuthLayout>
  );
}
