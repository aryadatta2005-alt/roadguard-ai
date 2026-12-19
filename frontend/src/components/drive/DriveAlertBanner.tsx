import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Radio,
  ShieldAlert,
  WifiOff,
} from 'lucide-react';
import type { DriveAiStatus } from '../../types/drive';
import type { ActiveDriverAlert } from '../../utils/driveStability';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';

interface DriveAlertBannerProps {
  driveActive: boolean;
  aiStatus: DriveAiStatus;
  aiError: string | null;
  alert: ActiveDriverAlert;
  onRetryAi?: () => void;
  isDemo?: boolean;
}

function formatHazardType(primaryClass: ActiveDriverAlert['primaryClass']): string {
  if (!primaryClass) return 'Road Hazard';
  return primaryClass
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function DriveAlertBanner({
  driveActive,
  aiStatus,
  aiError,
  alert,
  onRetryAi,
  isDemo = false,
}: DriveAlertBannerProps) {
  if (!driveActive) {
    return (
      <div
        role="status"
        className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#2b3240] bg-[#161a21] px-5 py-4"
      >
        <div className="flex items-center gap-3.5">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#3d4659] bg-[#1d222b] text-[#94a3b8]">
            <Radio className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <div className="text-lg font-bold tracking-wide text-[#f8fafc]">
              DRIVE MODE STANDBY
            </div>
            <p className="text-sm text-[#94a3b8]">
              Mount your phone securely and press Start Drive Mode, or launch Demo Feed to preview live YOLO hazard detection without a camera.
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (aiStatus === 'unavailable' || aiStatus === 'unconfigured') {
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border-2 border-red-500/80 bg-red-950/80 px-5 py-4 text-red-50"
      >
        <div className="flex items-start gap-3.5">
          <WifiOff className="mt-0.5 h-7 w-7 shrink-0 text-red-400" aria-hidden="true" />
          <div>
            <div className="text-xl font-extrabold tracking-wide text-red-100">
              {aiStatus === 'unconfigured'
                ? 'AI MODEL NOT CONFIGURED'
                : 'AI SCANNING UNAVAILABLE'}
            </div>
            <p className="mt-1 text-sm text-red-200">
              {aiError ??
                'Live detection backend is unreachable. Drive attentively — hazards are not being scanned.'}
            </p>
          </div>
        </div>
        {onRetryAi ? (
          <Button variant="secondary" onClick={onRetryAi} className="min-h-11 shrink-0">
            Retry AI
          </Button>
        ) : null}
      </div>
    );
  }

  if (aiStatus === 'connecting' || aiStatus === 'idle') {
    return (
      <div
        role="status"
        className="flex items-center gap-3.5 rounded-2xl border border-amber-500/45 bg-amber-950/40 px-5 py-4 text-amber-100"
      >
        <Loader2 className="h-6 w-6 shrink-0 animate-spin text-amber-400" aria-hidden="true" />
        <div>
          <div className="text-lg font-bold tracking-wide text-amber-200">
            CONNECTING AI SCANNER…
          </div>
          <p className="text-sm text-amber-100/85">
            Sending initial camera frame to the RoadGuard YOLOv8 inference service.
          </p>
        </div>
      </div>
    );
  }

  if (alert.level === 'critical' || alert.level === 'warning' || alert.level === 'low') {
    const isHigh = alert.level === 'critical';
    const isModerate = alert.level === 'warning';

    const containerClasses = isHigh
      ? 'border-2 border-red-500 bg-red-950/90 text-red-50 shadow-lg shadow-red-950/50'
      : isModerate
        ? 'border-2 border-amber-500 bg-amber-950/85 text-amber-50 shadow-lg shadow-amber-950/40'
        : 'border border-amber-500/45 bg-[#1b1a16] text-amber-50';

    const iconWrapClasses = isHigh
      ? 'bg-red-500/25 text-red-300'
      : isModerate
        ? 'bg-amber-500/20 text-amber-300'
        : 'bg-amber-500/15 text-amber-300';

    const Icon = isHigh ? AlertOctagon : isModerate ? AlertTriangle : ShieldAlert;
    const riskBadgeTone = isHigh ? 'danger' : isModerate ? 'amber' : 'neutral';

    return (
      <div
        role="status"
        aria-live={isHigh ? 'assertive' : 'polite'}
        className={`flex flex-wrap items-center justify-between gap-4 rounded-2xl px-5 py-4 ${containerClasses}`}
      >
        <div className="flex items-start gap-4">
          <div
            className={`mt-0.5 flex h-12 w-12 shrink-0 items-center justify-center rounded-xl ${iconWrapClasses}`}
          >
            <Icon className="h-7 w-7" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-2xl font-black tracking-wide text-white sm:text-3xl">
                {alert.headline}
              </span>
              {isDemo ? <Badge tone="info">DEMO FEED</Badge> : null}
              {alert.riskLevel ? (
                <Badge tone={riskBadgeTone} className="font-mono text-xs font-bold">
                  {alert.riskLevel} RISK
                </Badge>
              ) : null}
              {alert.trackingState ? (
                <Badge
                  tone={alert.trackingState === 'LOST' ? 'amber' : 'neutral'}
                  className="font-mono text-[11px] font-semibold"
                >
                  {alert.primaryTrackId ? `${alert.primaryTrackId} · ` : ''}
                  {alert.trackingState === 'LOST' ? 'REACQUIRING' : alert.trackingState}
                </Badge>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-medium text-[#e2e8f0]">
              <span>
                Hazard:{' '}
                <strong className="text-white">
                  {formatHazardType(alert.primaryClass)}
                </strong>
              </span>
              {alert.confidence !== null ? (
                <span className="font-mono">
                  Confidence:{' '}
                  <strong className="text-white">
                    {Math.round(alert.confidence * 100)}%
                  </strong>
                </span>
              ) : null}
              <span className="text-[#cbd5e1]">{alert.detail}</span>
            </div>

            {alert.explanation ? (
              <p className="text-xs leading-relaxed text-[#cbd5e1]">
                {alert.explanation}
              </p>
            ) : null}
          </div>
        </div>

        {alert.riskScore !== null ? (
          <div className="shrink-0 rounded-xl border border-white/15 bg-[#0f1115]/70 px-4 py-2.5 text-right">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[#94a3b8]">
              Risk Score
            </div>
            <div className="font-mono text-2xl font-black tabular-nums text-white">
              {alert.riskScore.toFixed(0)}
              <span className="text-xs font-medium text-[#94a3b8]">/100</span>
            </div>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex items-center gap-4 rounded-2xl border border-emerald-500/45 bg-[#121a17] px-5 py-4 text-emerald-50"
    >
      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
        <CheckCircle2 className="h-6 w-6" aria-hidden="true" />
      </div>
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xl font-bold tracking-wide text-emerald-200">
            {alert.headline}
          </span>
          {isDemo ? <Badge tone="info">DEMO FEED</Badge> : null}
          {alert.trackingState === 'TRACKING' ? (
            <Badge tone="amber" className="font-mono text-[10px] font-semibold">
              {alert.primaryTrackId ? `${alert.primaryTrackId} · ` : ''}
              TRACKING
            </Badge>
          ) : null}
        </div>
        <p className="text-sm text-[#cbd5e1]">{alert.detail}</p>
      </div>
    </div>
  );
}
