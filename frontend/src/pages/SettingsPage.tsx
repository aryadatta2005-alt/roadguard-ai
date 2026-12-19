import { CheckCircle2, LogOut, MailWarning, RefreshCw, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card, CardHeader } from '../components/ui/Card';
import { useAuth } from '../context/AuthContext';
import type { UseHealthCheckResult } from '../hooks/useHealthCheck';
import { API_BASE_URL } from '../services/apiClient';
import { formatTimestamp } from '../utils/formatters';

interface SettingsPageProps {
  healthState: UseHealthCheckResult;
}

export function SettingsPage({ healthState }: SettingsPageProps) {
  const { health, loading, error, lastCheckedAt, refresh } = healthState;
  const { user, emailVerified, logout } = useAuth();

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader
          title="Authenticated Operator Session"
          subtitle="Firebase Authentication identity and per-user data isolation scope"
          action={
            <Button variant="secondary" onClick={() => void logout()} className="text-xs">
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              Sign Out
            </Button>
          }
        />

        <dl className="grid gap-4 sm:grid-cols-3">
          <div className="rounded-lg border border-[#2b3240] bg-[#12151b] p-4">
            <dt className="text-xs font-medium text-[#94a3b8]">Signed-In Email</dt>
            <dd className="mt-1 truncate text-sm font-semibold text-[#f8fafc]" title={user?.email ?? ''}>
              {user?.email ?? 'Unavailable'}
            </dd>
            {user?.displayName ? (
              <dd className="mt-0.5 text-xs text-[#94a3b8]">{user.displayName}</dd>
            ) : null}
          </div>

          <div className="rounded-lg border border-[#2b3240] bg-[#12151b] p-4">
            <dt className="text-xs font-medium text-[#94a3b8]">Email Verification</dt>
            <dd className="mt-1.5 flex items-center gap-2">
              {emailVerified ? (
                <Badge tone="success">
                  <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                  <span>Verified</span>
                </Badge>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="amber">
                    <MailWarning className="h-3 w-3" aria-hidden="true" />
                    <span>Unverified</span>
                  </Badge>
                  <Link
                    to="/verify-email"
                    className="text-xs font-medium text-amber-400 underline hover:text-amber-300"
                  >
                    Verify now
                  </Link>
                </div>
              )}
            </dd>
          </div>

          <div className="rounded-lg border border-[#2b3240] bg-[#12151b] p-4">
            <dt className="flex items-center gap-1.5 text-xs font-medium text-[#94a3b8]">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
              <span>Firebase Ownership UID</span>
            </dt>
            <dd className="mt-1 truncate font-mono text-xs text-[#cbd5e1]" title={user?.uid ?? ''}>
              {user?.uid ?? 'Unavailable'}
            </dd>
          </div>
        </dl>
      </Card>

      <Card>
        <CardHeader
          title="Backend & System Diagnostics"
          subtitle={`Target API base URL: ${API_BASE_URL}`}
          action={
            <Button variant="secondary" onClick={refresh} disabled={loading}>
              <RefreshCw
                className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              Re-check Health
            </Button>
          }
        />

        {error ? (
          <div
            role="alert"
            className="rounded-lg border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-200"
          >
            Backend connection error: {error}
          </div>
        ) : health ? (
          <dl className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-lg border border-[#2b3240] bg-[#12151b] p-4">
              <dt className="text-xs font-medium text-[#94a3b8]">API Service</dt>
              <dd className="mt-1 flex items-center justify-between text-sm font-semibold text-[#f8fafc]">
                <span>
                  {health.service} ({health.environment})
                </span>
                <Badge tone={health.status === 'ok' ? 'success' : 'amber'}>
                  {health.status.toUpperCase()}
                </Badge>
              </dd>
            </div>

            <div className="rounded-lg border border-[#2b3240] bg-[#12151b] p-4">
              <dt className="text-xs font-medium text-[#94a3b8]">Last Verified</dt>
              <dd className="mt-1 text-sm font-semibold text-[#f8fafc]">
                {lastCheckedAt ? formatTimestamp(lastCheckedAt) : formatTimestamp(health.timestamp)}
              </dd>
            </div>

            <div className="rounded-lg border border-[#2b3240] bg-[#12151b] p-4">
              <dt className="text-xs font-medium text-[#94a3b8]">YOLO Model Weights Path</dt>
              <dd className="mt-1 break-all font-mono text-xs text-[#cbd5e1]">
                {health.model.weights_path}
              </dd>
              <div className="mt-2">
                <Badge tone={health.model.configured ? 'success' : 'amber'}>
                  {health.model.configured ? 'Weights Present' : 'Model Not Configured'}
                </Badge>
              </div>
            </div>

            <div className="rounded-lg border border-[#2b3240] bg-[#12151b] p-4">
              <dt className="text-xs font-medium text-[#94a3b8]">
                Database &amp; Storage Paths
              </dt>
              <dd className="mt-1 space-y-1 text-xs text-[#cbd5e1]">
                <div>
                  Dialect: <span className="font-mono">{health.database.dialect}</span> (
                  {health.database.status})
                </div>
                <div className="break-all font-mono text-[#94a3b8]">
                  Uploads: {health.storage.upload_dir}
                </div>
                <div className="break-all font-mono text-[#94a3b8]">
                  Models: {health.storage.models_dir}
                </div>
              </dd>
            </div>
          </dl>
        ) : (
          <p className="text-sm text-[#94a3b8]">Checking backend configuration...</p>
        )}
      </Card>

      <Card>
        <CardHeader
          title="Supported Defect Taxonomy"
          subtitle="Configured target road defect classes for YOLOv8 detection"
        />
        <div className="flex flex-wrap gap-2">
          {(
            health?.model.supported_classes ?? [
              'longitudinal_crack',
              'transverse_crack',
              'alligator_crack',
              'pothole',
            ]
          ).map((cls) => (
            <Badge key={cls} tone="neutral" className="font-mono">
              {cls}
            </Badge>
          ))}
        </div>
      </Card>
    </div>
  );
}
