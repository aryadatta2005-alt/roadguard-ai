import { useState } from 'react';
import {
  AlertCircle,
  ChevronDown,
  ChevronUp,
  LocateFixed,
  MapPin,
  Radio,
} from 'lucide-react';
import type { DriveGpsSnapshot, DriveGpsStatus } from '../../types/drive';
import {
  type DriveGpsEvaluation,
  formatCoordinate,
  formatGpsAge,
  GPS_WEAK_ACCURACY_THRESHOLD_M,
} from '../../utils/driveGps';
import { formatTimestamp } from '../../utils/formatters';
import { Badge } from '../ui/Badge';
import { Card } from '../ui/Card';

interface DriveGpsHudCardProps {
  status: DriveGpsStatus;
  location: DriveGpsSnapshot | null;
  evaluation: DriveGpsEvaluation;
}

export function DriveGpsHudCard({
  status,
  location,
  evaluation,
}: DriveGpsHudCardProps) {
  const [expanded, setExpanded] = useState(false);

  const isError = status === 'denied' || status === 'unavailable';
  const showCoords = evaluation.shouldShowCoordinates && location !== null;

  const containerBorder =
    evaluation.tone === 'success'
      ? 'border-emerald-500/35'
      : evaluation.tone === 'amber'
        ? 'border-amber-500/40'
        : evaluation.tone === 'danger'
          ? 'border-red-500/40 bg-[#1a1517]'
          : 'border-[#2b3240]';

  const accuracyText =
    showCoords && location.accuracyMeters !== null
      ? `±${Math.round(location.accuracyMeters)} m`
      : '—';

  const accuracyNote =
    showCoords && location.accuracyMeters !== null
      ? location.accuracyMeters > GPS_WEAK_ACCURACY_THRESHOLD_M
        ? 'Weak'
        : 'Good'
      : null;

  return (
    <Card className={`px-4 py-3 ${containerBorder}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* Left: Status Indicator + Permission / Error State */}
        <div className="flex min-w-0 items-center gap-3">
          <div
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${
              evaluation.tone === 'success'
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-400'
                : evaluation.tone === 'amber'
                  ? 'border-amber-500/40 bg-amber-500/15 text-amber-400'
                  : evaluation.tone === 'danger'
                    ? 'border-red-500/40 bg-red-500/15 text-red-400'
                    : 'border-[#2b3240] bg-[#12151b] text-[#94a3b8]'
            }`}
          >
            {isError ? (
              <AlertCircle className="h-4 w-4" aria-hidden="true" />
            ) : evaluation.tone === 'success' ? (
              <LocateFixed className="h-4 w-4" aria-hidden="true" />
            ) : (
              <MapPin className="h-4 w-4" aria-hidden="true" />
            )}
          </div>

          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={evaluation.tone} className="font-mono text-[11px] font-semibold">
                <Radio className="h-3 w-3" aria-hidden="true" />
                {evaluation.hudLabel}
              </Badge>
              {evaluation.isStale && showCoords ? (
                <Badge tone="amber" className="font-mono text-[10px]">
                  STALE FIX
                </Badge>
              ) : null}
            </div>
            <p
              className={`truncate text-xs ${
                isError ? 'text-red-300' : 'text-[#94a3b8]'
              }`}
              title={evaluation.statusDetail}
            >
              {evaluation.statusDetail}
            </p>
          </div>
        </div>

        {/* Right: Compact Live GPS Readout + Expandable Details Toggle */}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <div className="grid grid-cols-2 gap-x-5 gap-y-1 sm:flex sm:items-center sm:gap-5">
            <div>
              <div className="text-[10px] font-medium uppercase tracking-wider text-[#94a3b8]">
                Latitude
              </div>
              <div className="font-mono text-xs font-semibold tabular-nums text-[#f8fafc]">
                {showCoords ? formatCoordinate(location.latitude) : '—'}
              </div>
            </div>

            <div>
              <div className="text-[10px] font-medium uppercase tracking-wider text-[#94a3b8]">
                Longitude
              </div>
              <div className="font-mono text-xs font-semibold tabular-nums text-[#f8fafc]">
                {showCoords ? formatCoordinate(location.longitude) : '—'}
              </div>
            </div>

            <div>
              <div className="text-[10px] font-medium uppercase tracking-wider text-[#94a3b8]">
                Accuracy
              </div>
              <div className="font-mono text-xs font-semibold tabular-nums text-[#f8fafc]">
                {accuracyText}
                {accuracyNote ? (
                  <span
                    className={`ml-1.5 text-[10px] font-medium ${
                      accuracyNote === 'Weak' ? 'text-amber-300' : 'text-emerald-300'
                    }`}
                  >
                    ({accuracyNote})
                  </span>
                ) : null}
              </div>
            </div>

            <div>
              <div className="text-[10px] font-medium uppercase tracking-wider text-[#94a3b8]">
                Last Update
              </div>
              <div className="font-mono text-xs font-medium tabular-nums text-[#cbd5e1]">
                {showCoords
                  ? `${formatGpsAge(evaluation.ageSeconds)}`
                  : '—'}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            aria-expanded={expanded}
            className="inline-flex items-center gap-1 rounded-lg border border-[#2b3240] bg-[#12151b] px-2.5 py-1.5 text-[11px] font-medium text-[#cbd5e1] transition-colors hover:bg-[#1d222b]"
          >
            <span>Details</span>
            {expanded ? (
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {expanded ? (
        <div className="mt-3 grid gap-2 border-t border-[#2b3240] pt-3 text-[11px] text-[#94a3b8] sm:grid-cols-3">
          <div>
            <span className="font-medium text-[#cbd5e1]">Captured Time:</span>{' '}
            <span className="font-mono">
              {showCoords ? formatTimestamp(location.capturedAt) : '—'}
            </span>
          </div>
          <div>
            <span className="font-medium text-[#cbd5e1]">Location Source:</span>{' '}
            <span className="font-mono">
              {showCoords ? location.source : '—'}
            </span>
          </div>
          <div>
            <span className="font-medium text-[#cbd5e1]">Privacy:</span>{' '}
            <span>Attached only when unique hazards are confirmed; no background tracking.</span>
          </div>
        </div>
      ) : null}
    </Card>
  );
}
