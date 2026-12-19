import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Calendar,
  Camera,
  ChevronRight,
  ExternalLink,
  MapPin,
  Radar,
  X,
} from 'lucide-react';
import { getInspectionDetail } from '../../services/inspectionService';
import type { DynamicRiskLevel } from '../../types/drive';
import type { InspectionDetailResponse } from '../../types/inspection';
import { buildGoogleMapsUrl } from '../../utils/driveGps';
import { formatTimestamp } from '../../utils/formatters';
import {
  DAMAGE_CLASS_LABELS,
  formatCoordinates,
  getDamageClassSummary,
  type UnifiedGeoMarkerItem,
} from '../../utils/geoUtils';
import { BACKEND_SEVERITY_META } from '../../utils/severityMeta';
import { InspectionThumbnail } from '../history/InspectionThumbnail';
import { Badge, type BadgeTone } from '../ui/Badge';
import { Card, CardHeader } from '../ui/Card';

interface MapMarkerDetailCardProps {
  marker: UnifiedGeoMarkerItem;
  onClose: () => void;
}

const DRIVE_RISK_TONE: Record<DynamicRiskLevel, BadgeTone> = {
  LOW: 'success',
  MODERATE: 'amber',
  HIGH: 'danger',
};

function DriveMarkerDetailContent({
  marker,
  onClose,
}: {
  marker: Extract<UnifiedGeoMarkerItem, { kind: 'drive' }>;
  onClose: () => void;
}) {
  const ev = marker.driveEvent;
  const tone = DRIVE_RISK_TONE[ev.risk_level] ?? 'amber';
  const borderClass =
    ev.risk_level === 'HIGH'
      ? 'border-red-500/45'
      : ev.risk_level === 'MODERATE'
        ? 'border-amber-500/45'
        : 'border-emerald-500/35';

  const accuracyMeters = ev.location_accuracy_m ?? null;
  const isLowAccuracy =
    accuracyMeters !== null &&
    Number.isFinite(accuracyMeters) &&
    accuracyMeters > 100;
  const mapsUrl = buildGoogleMapsUrl(ev.latitude, ev.longitude);
  const hazardLabel =
    DAMAGE_CLASS_LABELS[ev.primary_class] ?? ev.primary_class.replace(/_/g, ' ');

  return (
    <Card className={borderClass}>
      <CardHeader
        title="Drive Mode Hazard"
        subtitle={`${ev.event_id} · ${ev.session_id}`}
        action={
          <button
            type="button"
            onClick={onClose}
            aria-label="Close marker details"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#3d4659] bg-[#1d222b] text-[#cbd5e1] hover:bg-[#232935] hover:text-[#f8fafc]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        }
      />

      <div className="space-y-4">
        <div className="flex items-start gap-3">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-amber-500/40 bg-amber-500/15 text-amber-300">
            <Radar className="h-6 w-6" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1 space-y-1.5">
            <h3 className="text-sm font-semibold text-[#f8fafc]">{hazardLabel}</h3>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="amber">
                <Radar className="h-3 w-3" aria-hidden="true" />
                <span>Drive Mode</span>
              </Badge>
              <Badge tone={tone}>
                <span>
                  {ev.risk_level} RISK · {ev.risk_score.toFixed(1)}/100
                </span>
              </Badge>
            </div>
            <p className="flex items-center gap-1.5 text-xs text-[#94a3b8]">
              <Calendar className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <time dateTime={ev.detected_at}>{formatTimestamp(ev.detected_at)}</time>
            </p>
          </div>
        </div>

        <dl className="grid gap-2.5 rounded-lg border border-[#2b3240] bg-[#12151b] p-3.5 text-xs">
          <div>
            <dt className="text-[#94a3b8]">Coordinates</dt>
            <dd className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-[#f8fafc]">
              <span className="inline-flex items-center gap-1.5">
                <MapPin className="h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
                <span>{formatCoordinates(ev.latitude, ev.longitude)}</span>
              </span>
              {accuracyMeters !== null && Number.isFinite(accuracyMeters) ? (
                <span
                  className={`rounded px-1.5 py-0.5 text-[11px] ${
                    isLowAccuracy
                      ? 'bg-amber-500/20 text-amber-200'
                      : 'bg-emerald-500/15 text-emerald-300'
                  }`}
                >
                  ±{accuracyMeters < 10 ? accuracyMeters.toFixed(1) : Math.round(accuracyMeters)} m
                </span>
              ) : null}
            </dd>
            {ev.location_source || ev.location_captured_at ? (
              <dd className="mt-0.5 text-[11px] text-[#94a3b8]">
                {ev.location_source === 'browser_geolocation'
                  ? 'Live browser GPS'
                  : ev.location_source ?? 'GPS'}
                {ev.location_captured_at
                  ? ` · ${formatTimestamp(ev.location_captured_at)}`
                  : ''}
              </dd>
            ) : null}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <dt className="text-[#94a3b8]">Peak Confidence</dt>
              <dd className="mt-0.5 font-mono font-medium text-[#f8fafc]">
                {(ev.peak_confidence * 100).toFixed(1)}%
              </dd>
            </div>
            <div>
              <dt className="text-[#94a3b8]">Persistence</dt>
              <dd className="mt-0.5 font-mono font-medium text-[#cbd5e1]">
                {ev.consecutive_frames} frames
              </dd>
            </div>
          </div>

          {ev.risk_explanation ? (
            <div>
              <dt className="text-[#94a3b8]">Prototype Risk Reason</dt>
              <dd className="mt-0.5 leading-relaxed text-[#cbd5e1]">
                {ev.risk_explanation}
              </dd>
            </div>
          ) : null}
        </dl>

        <div className="flex flex-col gap-2 sm:flex-row">
          {mapsUrl ? (
            <a
              href={mapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-lg border border-amber-400/60 bg-[#f59e0b] px-4 py-2 text-xs font-semibold text-[#0f1115] transition-colors hover:bg-[#fbbf24]"
            >
              <span>View on Google Maps</span>
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          ) : null}
          <Link
            to="/drive"
            className="inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#3d4659] bg-[#1d222b] px-4 py-2 text-xs font-semibold text-[#f8fafc] transition-colors hover:bg-[#232935]"
          >
            <span>Open Drive Mode</span>
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </div>
      </div>
    </Card>
  );
}

export function MapMarkerDetailCard({ marker, onClose }: MapMarkerDetailCardProps) {
  if (marker.kind === 'drive') {
    return <DriveMarkerDetailContent marker={marker} onClose={onClose} />;
  }

  return <InspectionMarkerDetailContent item={marker.inspection} onClose={onClose} />;
}

function InspectionMarkerDetailContent({
  item,
  onClose,
}: {
  item: Extract<UnifiedGeoMarkerItem, { kind: 'inspection' }>['inspection'];
  onClose: () => void;
}) {
  const [detail, setDetail] = useState<InspectionDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setDetailLoading(true);
    setDetail(null);

    getInspectionDetail(item.inspection_id, controller.signal)
      .then((res) => setDetail(res))
      .catch(() => {
        // Keep base marker metadata visible if detail confidence lookup fails
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setDetailLoading(false);
        }
      });

    return () => controller.abort();
  }, [item.inspection_id]);

  const meta = BACKEND_SEVERITY_META[item.severity_level] ?? BACKEND_SEVERITY_META.LOW;
  const SeverityIcon = meta.Icon;

  const peakConfidence =
    detail && detail.detections.length > 0
      ? Math.max(...detail.detections.map((d) => d.confidence))
      : null;

  const confidenceDisplay = detailLoading
    ? 'Loading...'
    : peakConfidence !== null
      ? `${(peakConfidence * 100).toFixed(1)}% (peak)`
      : detail && detail.total_detections === 0
        ? 'No detections'
        : 'Unavailable';

  const statusDisplay =
    item.status ??
    (item.is_heuristic
      ? 'Persisted · Heuristic Assessment'
      : 'Persisted');

  const accuracyMeters =
    detail?.location_accuracy_m ?? item.location_accuracy_m ?? null;
  const locationCapturedAt =
    detail?.location_captured_at ?? item.location_captured_at ?? null;
  const locationSource =
    detail?.location_source ?? item.location_source ?? null;
  const isLowAccuracy =
    accuracyMeters !== null &&
    Number.isFinite(accuracyMeters) &&
    accuracyMeters > 100;
  const mapsUrl = buildGoogleMapsUrl(item.latitude, item.longitude);

  return (
    <Card className={meta.cardBorderClass}>
      <CardHeader
        title="Photo Inspection Location"
        subtitle={item.inspection_id}
        action={
          <button
            type="button"
            onClick={onClose}
            aria-label="Close marker details"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#3d4659] bg-[#1d222b] text-[#cbd5e1] hover:bg-[#232935] hover:text-[#f8fafc]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        }
      />

      <div className="space-y-4">
        <div className="flex items-start gap-3">
          <InspectionThumbnail
            src={item.original_image_url}
            alt={`Road inspection frame ${item.original_filename}`}
            className="h-16 w-24"
          />
          <div className="min-w-0 flex-1 space-y-1.5">
            <h3
              className="truncate text-sm font-semibold text-[#f8fafc]"
              title={item.original_filename}
            >
              {item.original_filename}
            </h3>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="neutral">
                <Camera className="h-3 w-3" aria-hidden="true" />
                <span>Photo Inspection</span>
              </Badge>
              <Badge tone={meta.badgeTone}>
                <SeverityIcon className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>
                  {item.severity_level} · {item.risk_score.toFixed(1)}/100
                </span>
              </Badge>
            </div>
            <p className="flex items-center gap-1.5 text-xs text-[#94a3b8]">
              <Calendar className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <time dateTime={item.analyzed_at}>{formatTimestamp(item.analyzed_at)}</time>
            </p>
          </div>
        </div>

        <dl className="grid gap-2.5 rounded-lg border border-[#2b3240] bg-[#12151b] p-3.5 text-xs">
          <div>
            <dt className="text-[#94a3b8]">Coordinates</dt>
            <dd className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-[#f8fafc]">
              <span className="inline-flex items-center gap-1.5">
                <MapPin className="h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
                <span>{formatCoordinates(item.latitude, item.longitude)}</span>
              </span>
              {accuracyMeters !== null && Number.isFinite(accuracyMeters) ? (
                <span
                  className={`rounded px-1.5 py-0.5 text-[11px] ${
                    isLowAccuracy
                      ? 'bg-amber-500/20 text-amber-200'
                      : 'bg-emerald-500/15 text-emerald-300'
                  }`}
                >
                  ±{accuracyMeters < 10 ? accuracyMeters.toFixed(1) : Math.round(accuracyMeters)} m
                </span>
              ) : null}
            </dd>
            {isLowAccuracy && accuracyMeters !== null ? (
              <dd className="mt-1 flex items-center gap-1.5 text-[11px] text-amber-300">
                <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>Low GPS accuracy (±{Math.round(accuracyMeters)} m)</span>
              </dd>
            ) : null}
            {locationSource || locationCapturedAt ? (
              <dd className="mt-0.5 text-[11px] text-[#94a3b8]">
                {locationSource === 'upload_geolocation'
                  ? 'Manual upload GPS'
                  : locationSource === 'browser_geolocation'
                    ? 'Camera capture GPS'
                    : locationSource ?? 'GPS'}
                {locationCapturedAt ? ` · ${formatTimestamp(locationCapturedAt)}` : ''}
              </dd>
            ) : null}
            {item.location_label ? (
              <dd className="mt-0.5 text-[#cbd5e1]">{item.location_label}</dd>
            ) : null}
          </div>
          <div>
            <dt className="text-[#94a3b8]">Damage Types ({item.total_detections} total)</dt>
            <dd className="mt-0.5 font-medium text-[#f8fafc]">
              {getDamageClassSummary(item.class_counts)}
            </dd>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <dt className="text-[#94a3b8]">Confidence Score</dt>
              <dd className="mt-0.5 font-mono font-medium text-[#f8fafc]">
                {confidenceDisplay}
              </dd>
            </div>
            <div>
              <dt className="text-[#94a3b8]">Status</dt>
              <dd className="mt-0.5 font-medium text-[#cbd5e1]">{statusDisplay}</dd>
            </div>
          </div>
        </dl>

        <div className="flex flex-col gap-2 sm:flex-row">
          <Link
            to={`/history/${encodeURIComponent(item.inspection_id)}`}
            className="inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-lg border border-amber-400/60 bg-[#f59e0b] px-4 py-2 text-xs font-semibold text-[#0f1115] transition-colors hover:bg-[#fbbf24]"
          >
            <span>Open Inspection</span>
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </Link>
          {mapsUrl ? (
            <a
              href={mapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#3d4659] bg-[#1d222b] px-4 py-2 text-xs font-semibold text-[#f8fafc] transition-colors hover:bg-[#232935]"
            >
              <span>Google Maps</span>
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          ) : null}
        </div>
      </div>
    </Card>
  );
}
