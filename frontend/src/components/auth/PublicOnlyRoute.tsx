import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { AuthLoadingScreen } from './AuthLoadingScreen';
import { sanitizeRedirectTarget } from './ProtectedRoute';

export function PublicOnlyRoute() {
  const { loading, isAuthenticated } = useAuth();
  const location = useLocation();

  if (loading) {
    return <AuthLoadingScreen />;
  }

  if (isAuthenticated) {
    const state = location.state as { from?: unknown } | null;
    const destination = sanitizeRedirectTarget(state?.from);
    return <Navigate to={destination} replace />;
  }

  return <Outlet />;
}
