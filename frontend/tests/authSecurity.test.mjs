import assert from 'node:assert/strict';
import test from 'node:test';
import {
  mapFirebaseAuthError,
  validatePasswordStrength,
} from '../src/utils/authErrors.ts';
import {
  evaluateProtectedRouteAccess,
  sanitizeRedirectTarget,
} from '../src/utils/routeGuard.ts';
import {
  apiGet,
  ApiError,
  configureApiAuth,
} from '../src/services/apiClient.ts';

test('evaluateProtectedRouteAccess blocks flicker during loading and redirects unauthenticated callers', () => {
  assert.deepEqual(
    evaluateProtectedRouteAccess({ loading: true, isAuthenticated: false }),
    { status: 'loading' }
  );
  assert.deepEqual(
    evaluateProtectedRouteAccess({ loading: false, isAuthenticated: false }),
    { status: 'redirect', redirectTo: '/login' }
  );
  assert.deepEqual(
    evaluateProtectedRouteAccess({ loading: false, isAuthenticated: true }),
    { status: 'allow' }
  );
  assert.deepEqual(
    evaluateProtectedRouteAccess({
      loading: false,
      isAuthenticated: true,
      emailVerified: false,
      currentPath: '/history',
    }),
    { status: 'redirect', redirectTo: '/verify-email' }
  );
  assert.deepEqual(
    evaluateProtectedRouteAccess({
      loading: false,
      isAuthenticated: true,
      emailVerified: false,
      currentPath: '/verify-email',
    }),
    { status: 'allow' }
  );
  assert.deepEqual(
    evaluateProtectedRouteAccess({
      loading: false,
      isAuthenticated: true,
      emailVerified: true,
      currentPath: '/history',
    }),
    { status: 'allow' }
  );
});

test('sanitizeRedirectTarget preserves protected paths with query/hash and blocks open redirects', () => {
  assert.equal(
    sanitizeRedirectTarget({ pathname: '/history/INSP-123', search: '?tab=map', hash: '#top' }),
    '/history/INSP-123?tab=map#top'
  );
  assert.equal(sanitizeRedirectTarget('/reports'), '/reports');
  assert.equal(sanitizeRedirectTarget('//evil.example/steal'), '/');
  assert.equal(sanitizeRedirectTarget('https://evil.example'), '/');
  assert.equal(sanitizeRedirectTarget(null), '/');
});

test('validatePasswordStrength enforces complexity rules', () => {
  assert.equal(validatePasswordStrength('short').valid, false);
  assert.equal(validatePasswordStrength('alllowercase1!').valid, false);
  assert.equal(validatePasswordStrength('ALLUPPERCASE1!').valid, false);
  assert.equal(validatePasswordStrength('NoNumbersHere!').valid, false);
  assert.equal(validatePasswordStrength('NoSymbol1234').valid, false);
  assert.equal(validatePasswordStrength('StrongRoad#2026').valid, true);
});

test('mapFirebaseAuthError returns friendly non-enumerating errors', () => {
  assert.equal(
    mapFirebaseAuthError({ code: 'auth/wrong-password' }, 'login'),
    'Invalid email or password. Double-check your credentials and try again.'
  );
  assert.equal(
    mapFirebaseAuthError({ code: 'auth/user-not-found' }, 'login'),
    'Invalid email or password. Double-check your credentials and try again.'
  );
  assert.match(
    mapFirebaseAuthError({ code: 'auth/email-already-in-use' }, 'register'),
    /already exists/i
  );
});

test('apiClient attaches Bearer token, retries once on 401 after refresh, and invokes unauthorized callback', async () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = globalThis.window;
  globalThis.window = { location: { origin: 'http://localhost:5173' } };

  try {
    const seenAuthHeaders = [];
    let currentToken = 'expired-token-1';
    let unauthorizedCalled = 0;

    configureApiAuth({
      getToken: async (forceRefresh) => {
        if (forceRefresh) {
          currentToken = 'fresh-token-2';
        }
        return currentToken;
      },
      onUnauthorized: () => {
        unauthorizedCalled += 1;
      },
    });

    globalThis.fetch = async (_url, init) => {
      seenAuthHeaders.push(init?.headers?.Authorization ?? null);
      if (init?.headers?.Authorization === 'Bearer expired-token-1') {
        return new Response(JSON.stringify({ detail: 'Token expired' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ items: [], total: 0 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const data = await apiGet('/inspections');
    assert.deepEqual(data, { items: [], total: 0 });
    assert.deepEqual(seenAuthHeaders, [
      'Bearer expired-token-1',
      'Bearer fresh-token-2',
    ]);
    assert.equal(unauthorizedCalled, 0);

    // If refreshed token still fails with 401, trigger session expiration sign-out handler.
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ detail: 'Session revoked' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });

    await assert.rejects(() => apiGet('/inspections'), (err) => err instanceof ApiError && err.status === 401);
    assert.equal(unauthorizedCalled, 1);
  } finally {
    configureApiAuth({ getToken: null, onUnauthorized: null });
    globalThis.fetch = originalFetch;
    globalThis.window = originalWindow;
  }
});
