export type AuthErrorContext = 'login' | 'register' | 'reset' | 'google' | 'verify';

export interface PasswordValidationResult {
  valid: boolean;
  minLength: boolean;
  hasUppercase: boolean;
  hasLowercase: boolean;
  hasNumber: boolean;
  hasSpecial: boolean;
}

export const PASSWORD_PATTERN = '(?=.*\\d)(?=.*[a-z])(?=.*[A-Z])(?=.*[\\W_]).{8,}';

export function validatePasswordStrength(password: string): PasswordValidationResult {
  const minLength = password.length >= 8;
  const hasUppercase = /[A-Z]/.test(password);
  const hasLowercase = /[a-z]/.test(password);
  const hasNumber = /\d/.test(password);
  const hasSpecial = /[\W_]/.test(password);

  return {
    valid: minLength && hasUppercase && hasLowercase && hasNumber && hasSpecial,
    minLength,
    hasUppercase,
    hasLowercase,
    hasNumber,
    hasSpecial,
  };
}

export function mapFirebaseAuthError(
  error: unknown,
  context: AuthErrorContext = 'login'
): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code ?? '')
      : '';

  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      if (context === 'reset') {
        return 'If an account matches this email, a password reset link will arrive shortly.';
      }
      return 'Invalid email or password. Double-check your credentials and try again.';

    case 'auth/invalid-email':
      return 'Enter a valid email address in the format name@example.com.';

    case 'auth/user-disabled':
      return 'This account has been disabled. Contact support or your administrator.';

    case 'auth/email-already-in-use':
      return 'An account already exists with this email address. Sign in or reset your password.';

    case 'auth/weak-password':
      return 'Choose a stronger password (at least 8 characters including uppercase, lowercase, number, and symbol).';

    case 'auth/too-many-requests':
      return 'Too many attempts detected. Wait a few minutes before trying again.';

    case 'auth/network-request-failed':
      return 'Unable to reach Firebase authentication servers. Check your internet connection.';

    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'Google sign-in window was closed before completing authentication.';

    case 'auth/popup-blocked':
      return 'Pop-up was blocked by your browser. Allow pop-ups for this site and try again.';

    case 'auth/unauthorized-domain':
      return 'This domain is not authorized in Firebase Console -> Authentication -> Settings -> Authorized domains.';

    case 'auth/operation-not-allowed':
      return 'This sign-in provider is not enabled yet in Firebase Console -> Authentication -> Sign-in method.';

    case 'auth/requires-recent-login':
      return 'Please sign in again to complete this security action.';

    default:
      if (error instanceof Error && error.message && !code.startsWith('auth/')) {
        return error.message;
      }
      if (context === 'register') {
        return 'Unable to create account right now. Please try again.';
      }
      if (context === 'reset') {
        return 'Unable to send password reset email right now. Please try again.';
      }
      if (context === 'verify') {
        return 'Unable to send verification email right now. Please wait a moment and try again.';
      }
      return 'Authentication failed. Please check your details and try again.';
  }
}
