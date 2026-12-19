import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  MapPin,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { GeolocationStatus } from '../../hooks/useGeolocation';
import type { CapturedLocation } from '../../types/inspection';

interface LocationStatusBadgeProps {
  status: GeolocationStatus;
  location: CapturedLocation | null;
  errorMessage: string | null;
  isLowAccuracy: boolean;
  imageSource: 'upload' | 'camera';
  disabled?: boolean;
  onCaptureCurrentLocation?: () => void;
  onRetry?: () => void;
  onClear?: () => void;
  onCancelPending?: () => void;
}

function formatAccuracy(accuracyMeters: number | null): string {
  if (accuracyMeters === null || !Number.isFinite(accuracyMeters)) {
    return 'Accuracy unavailable';
  }
  if (accuracyMeters < 10) {
    return `±${accuracyMeters.toFixed(1)} m`;
  }
  return `±${Math.round(accuracyMeters)} m`;
}

export function LocationStatusBadge({
  status,
  location,
  errorMessage,
  isLowAccuracy,
  imageSource,
  disabled = false,
  onCaptureCurrentLocation,
  onRetry,
  onClear,
  onCancelPending,
}: LocationStatusBadgeProps) {
  if (status === 'requesting') {
    return (
      <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-3 text-xs text-amber-100">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-amber-400" />
            <div className="space-y-1">
              <p className="font-medium text-amber-200">
                Requesting browser GPS location…
              </p>
              <p className="text-slate-300">
                Location is optional and requested only to plot this inspection on
                the Damage Map.
              </p>
            </div>
          </div>
          {onCancelPending && (
            <button
              type="button"
              onClick={onCancelPending}
              disabled={disabled}
              className="shrink-0 rounded-lg border border-slate-700 bg-slate-900/80 px-2.5 py-1 text-xs font-medium text-slate-200 transition hover:bg-slate-800 disabled:opacity-50"
            >
              Skip Location
            </button>
          )}
        </div>
      </div>
    );
  }

  if (status === 'captured' && location) {
    return (
      <div className="space-y-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-3 text-xs">
        <div className="flex flex-wrap items-start justify-between gap-2.5">
          <div className="flex items-start gap-2.5">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-emerald-200">
                  GPS Location Attached
                </span>
                <span className="rounded-md bg-slate-900/80 px-2 py-0.5 font-mono text-[11px] text-slate-200">
                  {location.latitude.toFixed(5)}, {location.longitude.toFixed(5)}
                </span>
                <span
                  className={`rounded-md px-2 py-0.5 font-mono text-[11px] ${
                    isLowAccuracy
                      ? 'bg-amber-500/20 text-amber-200'
                      : 'bg-emerald-500/20 text-emerald-200'
                  }`}
                >
                  {formatAccuracy(location.accuracyMeters)}
                </span>
              </div>
              <p className="text-[11px] text-slate-300">
                Captured via{' '}
                {location.source === 'upload_geolocation'
                  ? 'manual upload location check'
                  : 'camera capture GPS'}
                . Saved only with this inspection.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                disabled={disabled}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900/70 px-2 py-1 text-[11px] font-medium text-slate-200 transition hover:bg-slate-800 disabled:opacity-50"
                title="Refresh GPS coordinates"
              >
                <RefreshCw className="h-3 w-3" />
                Refresh
              </button>
            )}
            {onClear && (
              <button
                type="button"
                onClick={onClear}
                disabled={disabled}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900/70 px-2 py-1 text-[11px] font-medium text-slate-300 transition hover:border-red-500/40 hover:bg-red-500/10 hover:text-red-200 disabled:opacity-50"
                title="Remove attached location"
              >
                <X className="h-3 w-3" />
                Remove
              </button>
            )}
          </div>
        </div>

        {isLowAccuracy && location.accuracyMeters !== null && (
          <div className="flex items-start gap-2 rounded-lg border border-amber-500/35 bg-amber-500/15 px-2.5 py-2 text-[11px] text-amber-200">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
            <span>
              Low GPS accuracy (±{Math.round(location.accuracyMeters)} m). Pin
              placement on the Damage Map may be approximate — you can refresh GPS
              or remove location.
            </span>
          </div>
        )}
      </div>
    );
  }

  if (status === 'denied' || status === 'timeout' || status === 'unavailable') {
    const title =
      status === 'denied'
        ? 'Location permission denied'
        : status === 'timeout'
          ? 'GPS signal timed out'
          : 'GPS location unavailable';

    return (
      <div className="rounded-xl border border-amber-500/30 bg-slate-900/70 px-3.5 py-3 text-xs">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <div className="space-y-1">
              <p className="font-medium text-amber-200">{title}</p>
              <p className="text-slate-300">
                {errorMessage ??
                  'Location could not be captured. You can proceed with image analysis without GPS.'}
              </p>
            </div>
          </div>

          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              disabled={disabled}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-200 transition hover:bg-amber-500/20 disabled:opacity-50"
            >
              <RefreshCw className="h-3 w-3" />
              Retry GPS
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/60 px-3.5 py-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
          <div className="space-y-0.5">
            <div className="flex items-center gap-1.5 font-medium text-slate-200">
              <span>
                {imageSource === 'upload'
                  ? 'Optional GPS Location'
                  : 'No GPS Location Attached'}
              </span>
              <ShieldCheck className="h-3.5 w-3.5 text-slate-400" />
            </div>
            <p className="text-[11px] text-slate-400">
              {imageSource === 'upload'
                ? 'Uploaded files never capture location automatically. Only attach current GPS if inspecting at this spot now.'
                : 'Location is optional. Attach your current device GPS if you want this inspection plotted on the Damage Map.'}
            </p>
          </div>
        </div>

        {onCaptureCurrentLocation && (
          <button
            type="button"
            onClick={onCaptureCurrentLocation}
            disabled={disabled}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-[11px] font-medium text-slate-100 transition hover:border-amber-500/40 hover:bg-slate-700 disabled:opacity-50"
          >
            <MapPin className="h-3.5 w-3.5 text-amber-400" />
            {imageSource === 'upload'
              ? 'Capture current location for this inspection'
              : 'Attach Current Location'}
          </button>
        )}
      </div>
    </div>
  );
}
