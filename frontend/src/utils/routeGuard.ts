export interface RouteGuardDecision {
  status: 'loading' | 'redirect' | 'allow';
  redirectTo?: string;
}

export interface RedirectLocationLike {
  pathname?: string;
  search?: string;
  hash?: string;
}

function isSafeInternalPath(value: string): boolean {
  if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) {
    return false;
  }
  return !/[\u0000-\u001f\u007f]/.test(value);
}

export function sanitizeRedirectTarget(rawTarget: unknown): string {
  if (typeof rawTarget === 'string') {
    return isSafeInternalPath(rawTarget) ? rawTarget : '/';
  }
  if (
    typeof rawTarget === 'object' &&
    rawTarget !== null &&
    'pathname' in rawTarget
  ) {
    const loc = rawTarget as RedirectLocationLike;
    const pathname = typeof loc.pathname === 'string' ? loc.pathname : '/';
    const search = typeof loc.search === 'string' ? loc.search : '';
    const hash = typeof loc.hash === 'string' ? loc.hash : '';
    const combined = `${pathname}${search}${hash}`;
    if (isSafeInternalPath(pathname) && isSafeInternalPath(combined)) {
      return combined;
    }
  }
  return '/';
}

export function evaluateProtectedRouteAccess(params: {
  loading: boolean;
  isAuthenticated: boolean;
  emailVerified?: boolean;
  currentPath?: string;
}): RouteGuardDecision {
  if (params.loading) {
    return { status: 'loading' };
  }
  if (!params.isAuthenticated) {
    return { status: 'redirect', redirectTo: '/login' };
  }
  if (params.emailVerified === false && params.currentPath !== '/verify-email') {
    return { status: 'redirect', redirectTo: '/verify-email' };
  }
  return { status: 'allow' };
}
