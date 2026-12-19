import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ProtectedRoute } from './components/auth/ProtectedRoute';
import { PublicOnlyRoute } from './components/auth/PublicOnlyRoute';
import { AppShell } from './components/layout/AppShell';
import { AuthProvider } from './context/AuthContext';
import { useHealthCheck } from './hooks/useHealthCheck';
import { ForgotPasswordPage } from './pages/auth/ForgotPasswordPage';
import { LoginPage } from './pages/auth/LoginPage';
import { RegisterPage } from './pages/auth/RegisterPage';
import { VerifyEmailPage } from './pages/auth/VerifyEmailPage';

const DashboardPage = lazy(() =>
  import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage }))
);
const DriveModePage = lazy(() =>
  import('./pages/DriveModePage').then((m) => ({ default: m.DriveModePage }))
);
const NewInspectionPage = lazy(() =>
  import('./pages/NewInspectionPage').then((m) => ({ default: m.NewInspectionPage }))
);
const AnalysisResultsPage = lazy(() =>
  import('./pages/AnalysisResultsPage').then((m) => ({ default: m.AnalysisResultsPage }))
);
const HistoryPage = lazy(() =>
  import('./pages/HistoryPage').then((m) => ({ default: m.HistoryPage }))
);
const InspectionDetailPage = lazy(() =>
  import('./pages/InspectionDetailPage').then((m) => ({
    default: m.InspectionDetailPage,
  }))
);
const DamageMapPage = lazy(() =>
  import('./pages/DamageMapPage').then((m) => ({ default: m.DamageMapPage }))
);
const ReportsPage = lazy(() =>
  import('./pages/ReportsPage').then((m) => ({ default: m.ReportsPage }))
);
const SettingsPage = lazy(() =>
  import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage }))
);

function RouteLoadingFallback() {
  return (
    <div
      className="flex min-h-[18rem] items-center justify-center rounded-xl border border-[#2b3240] bg-[#161a21]/80 p-6"
      role="status"
      aria-live="polite"
    >
      <div className="flex items-center gap-3 text-xs font-medium text-[#cbd5e1]">
        <span className="h-4 w-4 animate-spin rounded-full border-2 border-amber-400 border-t-transparent" />
        <span>Loading workspace module…</span>
      </div>
    </div>
  );
}

export function App() {
  const healthState = useHealthCheck();

  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route element={<PublicOnlyRoute />}>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          </Route>

          <Route element={<ProtectedRoute />}>
            <Route path="/verify-email" element={<VerifyEmailPage />} />
            <Route
              path="/*"
              element={
                <AppShell healthState={healthState}>
                  <Suspense fallback={<RouteLoadingFallback />}>
                    <Routes>
                      <Route
                        path="/"
                        element={<DashboardPage healthState={healthState} />}
                      />
                      <Route
                        path="/drive"
                        element={<DriveModePage healthState={healthState} />}
                      />
                      <Route
                        path="/inspect"
                        element={<NewInspectionPage healthState={healthState} />}
                      />
                      <Route path="/results" element={<AnalysisResultsPage />} />
                      <Route
                        path="/results/:inspectionId"
                        element={<AnalysisResultsPage />}
                      />
                      <Route path="/analysis" element={<Navigate to="/results" replace />} />
                      <Route path="/history" element={<HistoryPage />} />
                      <Route
                        path="/history/:inspectionId"
                        element={<InspectionDetailPage />}
                      />
                      <Route path="/map" element={<DamageMapPage />} />
                      <Route path="/reports" element={<ReportsPage />} />
                      <Route
                        path="/settings"
                        element={<SettingsPage healthState={healthState} />}
                      />
                      <Route path="*" element={<Navigate to="/" replace />} />
                    </Routes>
                  </Suspense>
                </AppShell>
              }
            />
          </Route>
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
