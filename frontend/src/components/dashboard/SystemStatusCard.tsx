import { AlertTriangle, CheckCircle2, Cpu, Database, HardDrive } from 'lucide-react';
import type { UseHealthCheckResult } from '../../hooks/useHealthCheck';
import { API_BASE_URL } from '../../services/apiClient';
import { formatTimestamp } from '../../utils/formatters';
import { Badge } from '../ui/Badge';
import { Card, CardHeader } from '../ui/Card';

interface SystemStatusCardProps {
  healthState: UseHealthCheckResult;
}

export function SystemStatusCard({ healthState }: SystemStatusCardProps) {
  const { health, loading, error, lastCheckedAt } = healthState;

  return (
    <Card>
      <CardHeader
        title="Live Backend & Model Status"
        subtitle={`Connected endpoint: ${API_BASE_URL}/health`}
        action={
          error ? (
            <Badge tone="danger">Disconnected</Badge>
          ) : loading ? (
            <Badge tone="neutral">Checking</Badge>
          ) : (
            <Badge tone="success">Live Telemetry</Badge>
          )
        }
      />

      {error ? (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-lg border border-red-500/40 bg-red-500/10 p-3.5 text-xs text-red-200"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" aria-hidden="true" />
          <div>
            <p className="font-semibold">Failed to reach FastAPI backend</p>
            <p className="mt-1 text-red-200/85">{error}</p>
          </div>
        </div>
      ) : null}

      {health ? (
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-lg border border-[#2b3240] bg-[#12151b] p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-medium text-[#cbd5e1]">
                <Cpu className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                AI Detection Model
              </span>
              <Badge tone={health.model.configured ? 'success' : 'amber'}>
                {health.model.configured ? 'Configured' : 'Not Configured'}
              </Badge>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-[#94a3b8]">
              {health.model.message}
            </p>
          </div>

          <div className="rounded-lg border border-[#2b3240] bg-[#12151b] p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-medium text-[#cbd5e1]">
                <Database className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                Database ({health.database.dialect})
              </span>
              <Badge tone={health.database.status === 'ready' ? 'success' : 'danger'}>
                {health.database.status === 'ready' ? 'Ready' : 'Error'}
              </Badge>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-[#94a3b8]">
              {health.database.message}
            </p>
          </div>

          <div className="rounded-lg border border-[#2b3240] bg-[#12151b] p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-medium text-[#cbd5e1]">
                <HardDrive className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                Local Storage
              </span>
              <Badge
                tone={
                  health.storage.upload_dir_exists && health.storage.models_dir_exists
                    ? 'success'
                    : 'amber'
                }
              >
                {health.storage.upload_dir_exists ? 'Directories OK' : 'Pending'}
              </Badge>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-[#94a3b8]">
              Uploads &amp; model directories verified.
              {lastCheckedAt ? ` Checked ${formatTimestamp(lastCheckedAt)}.` : ''}
            </p>
          </div>
        </div>
      ) : !error ? (
        <div className="flex items-center gap-2 text-xs text-[#94a3b8]">
          <CheckCircle2 className="h-4 w-4 text-[#94a3b8]" aria-hidden="true" />
          <span>Waiting for backend health payload...</span>
        </div>
      ) : null}
    </Card>
  );
}
