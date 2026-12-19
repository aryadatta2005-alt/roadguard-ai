import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import {
  evaluateProtectedRouteAccess,
  sanitizeRedirectTarget,
} from '../../utils/routeGuard';
import { AuthLoadingScreen } from './AuthLoadingScreen';

export { evaluateProtectedRouteAccess, sanitizeRedirectTarget };

export function ProtectedRoute() {
  const { loading, isAuthenticated, emailVerified } = useAuth();
  const location = useLocation();

  const decision = evaluateProtectedRouteAccess({
    loading,
    isAuthenticated,
    emailVerified,
    currentPath: location.pathname,
  });

  if (decision.status === 'loading') {
    return <AuthLoadingScreen />;
  }

  if (decision.status === 'redirect') {
    return (
      <Navigate
        to={decision.redirectTo ?? '/login'}
        replace
        state={{ from: location }}
      />
    );
  }

  return <Outlet />;
}
