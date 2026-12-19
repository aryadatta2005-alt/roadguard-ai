import {
  Activity,
  AlertTriangle,
  Clock,
  ExternalLink,
  MapPin,
  ShieldAlert,
} from 'lucide-react';
import type { CameraStatus } from '../../hooks/useCamera';
import type {
  DriveAiStatus,
  DriveGpsSnapshot,
  DriveGpsStatus,
  DriveHazardEventResponse,
  DriveSessionStats,
  DynamicRiskLevel,
} from '../../types/drive';
import {
  buildGoogleMapsUrl,
  type DriveGpsEvaluation,
  formatCoordinate,
  formatGpsAge,
} from '../../utils/driveGps';
import { formatTimestamp } from '../../utils/formatters';
import { Badge } from '../ui/Badge';
import { Card, CardHeader } from '../ui/Card';

const DYNAMIC_RISK_TONE: Record<DynamicRiskLevel, 'success' | 'amber' | 'danger'> = {
  LOW: 'success',
  MODERATE: 'amber',
  HIGH: 'danger',
};

interface DriveSessionDashboardProps {
  sessionDurationSec: number;
  stats: DriveSessionStats;
  cameraStatus: CameraStatus;
  aiStatus: DriveAiStatus;
  gpsStatus: DriveGpsStatus;
  gpsLocation: DriveGpsSnapshot | null;
  gpsEvaluation: DriveGpsEvaluation;
  sessionEvents: DriveHazardEventResponse[];
  isDemo?: boolean;
}

function formatDuration(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function DriveSessionDashboard({
  sessionDurationSec,
  stats,
  cameraStatus,
  aiStatus,
  gpsStatus,
  gpsLocation,
  gpsEvaluation,
  sessionEvents,
  isDemo = false,
}: DriveSessionDashboardProps) {
  return (
    <div className="space-y-4">
      {/* Live counters and telemetry */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="p-4">
          <div className="flex items-center justify-between text-xs text-[#94a3b8]">
            <span>Session Duration</span>
            <Clock className="h-4 w-4 text-amber-400" aria-hidden="true" />
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-[#f8fafc]">
            {formatDuration(sessionDurationSec)}
          </div>
          <div className="mt-1 text-[11px] text-[#94a3b8]">
            {stats.framesAnalyzed} frames scanned ({stats.framesSkippedOverlap} skipped)
          </div>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between text-xs text-[#94a3b8]">
            <span>Unique Confirmed Hazards</span>
            <ShieldAlert className="h-4 w-4 text-red-400" aria-hidden="true" />
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-[#f8fafc]">
            {stats.uniqueHazardEvents}
          </div>
          <div className="mt-1 text-[11px] text-[#94a3b8]">
            {stats.confirmedDetections} confirmed · {stats.currentVisibleDetections} visible now
          </div>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between text-xs text-[#94a3b8]">
            <span>Hazard Breakdown</span>
            <AlertTriangle className="h-4 w-4 text-amber-400" aria-hidden="true" />
          </div>
          <div className="mt-2 flex flex-wrap gap-2 text-xs">
            <Badge tone={stats.potholesDetected > 0 ? 'danger' : 'neutral'}>
              Potholes: {stats.potholesDetected}
            </Badge>
            <Badge tone={stats.cracksDetected > 0 ? 'amber' : 'neutral'}>
              Cracks: {stats.cracksDetected}
            </Badge>
            <Badge tone={stats.otherDamageDetected > 0 ? 'amber' : 'neutral'}>
              Alligator: {stats.otherDamageDetected}
            </Badge>
          </div>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between text-xs text-[#94a3b8]">
            <span>Inference Performance</span>
            <Activity className="h-4 w-4 text-emerald-400" aria-hidden="true" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-3">
            <span className="font-mono text-2xl font-bold tabular-nums text-[#f8fafc]">
              {stats.detectionFps.toFixed(1)}{' '}
              <span className="text-xs font-medium text-[#94a3b8]">FPS</span>
            </span>
            <span className="font-mono text-sm font-semibold tabular-nums text-amber-300">
              {stats.avgInferenceLatencyMs} ms
            </span>
          </div>
          <div className="mt-1 text-[11px] text-[#94a3b8]">
            Sampling every {stats.targetIntervalMs} ms · Feed: {isDemo ? 'demo video' : cameraStatus} · AI: {aiStatus}
          </div>
        </Card>
      </div>

      {/* GPS + Recent confirmed events log */}
      <Card>
        <CardHeader
          title={
            isDemo
              ? 'Confirmed Demo Hazard Events (Preview Log)'
              : 'Confirmed Hazard Events (Session Log)'
          }
          subtitle={
            isDemo
              ? 'Real YOLOv8 detections from the demo video — kept local only and never saved to Damage Map or Reports'
              : 'Deduplicated unique hazards persisted only when temporally confirmed across frames'
          }
          action={
            <div className="flex items-center gap-2 text-xs">
              <MapPin
                className={`h-3.5 w-3.5 ${
                  isDemo
                    ? 'text-sky-400'
                    : gpsEvaluation.tone === 'success'
                      ? 'text-emerald-400'
                      : gpsEvaluation.tone === 'danger'
                        ? 'text-red-400'
                        : 'text-amber-400'
                }`}
                aria-hidden="true"
              />
              <span className="font-mono text-[#cbd5e1]">
                {isDemo
                  ? 'Demo Feed (GPS skipped)'
                  : gpsEvaluation.shouldShowCoordinates && gpsLocation
                  ? `${formatCoordinate(gpsLocation.latitude, 5)}, ${formatCoordinate(
                      gpsLocation.longitude,
                      5
                    )}${
                      gpsLocation.accuracyMeters !== null
                        ? ` (±${Math.round(gpsLocation.accuracyMeters)} m)`
                        : ''
                    } · ${
                      gpsEvaluation.isStale
                        ? `stale (${formatGpsAge(gpsEvaluation.ageSeconds)})`
                        : formatGpsAge(gpsEvaluation.ageSeconds)
                    }`
                  : gpsStatus === 'denied' || gpsStatus === 'unavailable'
                    ? 'GPS UNAVAILABLE'
                    : gpsEvaluation.hudLabel}
              </span>
            </div>
          }
        />

        {sessionEvents.length === 0 ? (
          <p className="text-xs text-[#94a3b8]">
            No confirmed unique road hazards logged in this session yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#2b3240] text-[11px] uppercase tracking-wider text-[#94a3b8]">
                <tr>
                  <th scope="col" className="py-2 pe-3">Event ID</th>
                  <th scope="col" className="py-2 pe-3">Primary Hazard</th>
                  <th scope="col" className="py-2 pe-3">Risk Level</th>
                  <th scope="col" className="py-2 pe-3">Confidence</th>
                  <th scope="col" className="py-2 pe-3">Reason</th>
                  <th scope="col" className="py-2 pe-3">Location &amp; Accuracy</th>
                  <th scope="col" className="py-2 pe-3">Map</th>
                  <th scope="col" className="py-2">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#2b3240]/60">
                {sessionEvents.map((ev) => {
                  const tone = DYNAMIC_RISK_TONE[ev.risk_level] ?? 'neutral';
                  const mapsUrl = buildGoogleMapsUrl(ev.latitude, ev.longitude);
                  return (
                    <tr key={ev.event_id}>
                      <td className="py-2.5 pe-3 font-mono text-amber-300">{ev.event_id}</td>
                      <td className="py-2.5 pe-3 font-medium text-[#f8fafc]">
                        {ev.primary_class.replace('_', ' ')}
                      </td>
                      <td className="py-2.5 pe-3">
                        <Badge tone={tone}>
                          {ev.risk_level} ({ev.risk_score.toFixed(0)})
                        </Badge>
                      </td>
                      <td className="py-2.5 pe-3 font-mono tabular-nums text-[#cbd5e1]">
                        {(ev.peak_confidence * 100).toFixed(0)}%
                      </td>
                      <td className="max-w-[16rem] truncate py-2.5 pe-3 text-[#cbd5e1]" title={ev.risk_explanation ?? ''}>
                        {ev.risk_explanation ?? `Confirmed (${ev.consecutive_frames} frames)`}
                      </td>
                      <td className="py-2.5 pe-3 font-mono text-[#cbd5e1]">
                        {ev.latitude !== null && ev.longitude !== null ? (
                          <div className="space-y-0.5">
                            <div>
                              {formatCoordinate(ev.latitude, 6)}, {formatCoordinate(ev.longitude, 6)}
                            </div>
                            <div className="text-[11px] text-[#94a3b8]">
                              {ev.location_accuracy_m !== null
                                ? `±${Math.round(ev.location_accuracy_m)} m`
                                : 'Accuracy n/a'}
                            </div>
                          </div>
                        ) : (
                          <span className="text-[#94a3b8]">Unavailable (no GPS)</span>
                        )}
                      </td>
                      <td className="py-2.5 pe-3">
                        {mapsUrl ? (
                          <a
                            href={mapsUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-[11px] font-semibold text-amber-300 transition-colors hover:bg-amber-500/20"
                          >
                            <span>View on Map</span>
                            <ExternalLink className="h-3 w-3" aria-hidden="true" />
                          </a>
                        ) : (
                          <span className="text-[#64748b]">—</span>
                        )}
                      </td>
                      <td className="py-2.5 text-[#94a3b8]">
                        {formatTimestamp(ev.detected_at)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
