import type {
  DriveGpsHudLabel,
  DriveGpsSnapshot,
  DriveGpsStatus,
} from '../types/drive';

export const GPS_WEAK_ACCURACY_THRESHOLD_M = 50;
export const GPS_STALE_THRESHOLD_MS = 20_000;
export const GPS_EXPIRED_ON_TIMEOUT_MS = 60_000;

export type DriveGpsTone = 'neutral' | 'amber' | 'success' | 'danger';

export interface GeolocationProviderLike {
  watchPosition: (
    successCallback: PositionCallback,
    errorCallback?: PositionErrorCallback | null,
    options?: PositionOptions
  ) => number;
  clearWatch: (watchId: number) => void;
}

export interface DriveGpsControllerState {
  status: DriveGpsStatus;
  location: DriveGpsSnapshot | null;
  errorMessage: string | null;
  errorCode: number | null;
  updatesStopped: boolean;
}

export interface DriveGpsEvaluation {
  hudLabel: DriveGpsHudLabel;
  tone: DriveGpsTone;
  ageMs: number | null;
  ageSeconds: number | null;
  isStale: boolean;
  isWeakSignal: boolean;
  shouldShowCoordinates: boolean;
  usableLocation: DriveGpsSnapshot | null;
  statusDetail: string;
}

export interface DriveHazardLocationFields {
  latitude: number | null;
  longitude: number | null;
  location_accuracy_m: number | null;
  location_captured_at: string | null;
  location_source: 'browser_geolocation' | null;
}

export function isValidCoordinatePair(
  latitude: number | null | undefined,
  longitude: number | null | undefined
): boolean {
  return (
    typeof latitude === 'number' &&
    typeof longitude === 'number' &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    longitude >= -180 &&
    longitude <= 180
  );
}

export function formatCoordinate(
  value: number | null | undefined,
  decimals = 6
): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return '—';
  }
  return value.toFixed(decimals);
}

export function formatGpsAge(ageSeconds: number | null | undefined): string {
  if (typeof ageSeconds !== 'number' || !Number.isFinite(ageSeconds) || ageSeconds < 0) {
    return '—';
  }
  if (ageSeconds < 2) {
    return 'Just now';
  }
  if (ageSeconds < 60) {
    return `${Math.floor(ageSeconds)}s ago`;
  }
  const mins = Math.floor(ageSeconds / 60);
  const secs = Math.floor(ageSeconds % 60);
  return secs > 0 ? `${mins}m ${secs}s ago` : `${mins}m ago`;
}

/**
 * Build a direct Google Maps pin URL using the exact saved hazard coordinates.
 * Never adds directions, routing, or distance-to-hazard claims.
 */
export function buildGoogleMapsUrl(
  latitude: number | null | undefined,
  longitude: number | null | undefined
): string | null {
  if (!isValidCoordinatePair(latitude, longitude)) {
    return null;
  }
  const latStr = (latitude as number).toFixed(6);
  const lngStr = (longitude as number).toFixed(6);
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${latStr},${lngStr}`)}`;
}

/**
 * Compute live HUD state, staleness, and usability of GPS coordinates.
 */
export function evaluateGpsState(params: {
  status: DriveGpsStatus;
  location: DriveGpsSnapshot | null;
  errorMessage?: string | null;
  errorCode?: number | null;
  updatesStopped?: boolean;
  nowMs?: number;
}): DriveGpsEvaluation {
  const {
    status,
    location,
    errorMessage = null,
    errorCode = null,
    updatesStopped = false,
    nowMs = Date.now(),
  } = params;

  if (status === 'idle') {
    return {
      hudLabel: 'GPS OFF',
      tone: 'neutral',
      ageMs: null,
      ageSeconds: null,
      isStale: false,
      isWeakSignal: false,
      shouldShowCoordinates: false,
      usableLocation: null,
      statusDetail: 'GPS tracking starts only when you activate Drive Mode.',
    };
  }

  if (status === 'requesting') {
    return {
      hudLabel: 'GPS ACQUIRING',
      tone: 'amber',
      ageMs: null,
      ageSeconds: null,
      isStale: false,
      isWeakSignal: false,
      shouldShowCoordinates: false,
      usableLocation: null,
      statusDetail:
        errorMessage || 'Acquiring device GPS coordinates…',
    };
  }

  if (status === 'denied' || status === 'unavailable' || !location) {
    return {
      hudLabel: 'GPS UNAVAILABLE',
      tone: 'danger',
      ageMs: null,
      ageSeconds: null,
      isStale: false,
      isWeakSignal: false,
      shouldShowCoordinates: false,
      usableLocation: null,
      statusDetail:
        errorMessage ||
        (errorCode === 1
          ? 'Location permission denied. Confirmed hazards save without GPS.'
          : 'GPS position unavailable. Confirmed hazards save without GPS.'),
    };
  }

  if (!isValidCoordinatePair(location.latitude, location.longitude)) {
    return {
      hudLabel: 'GPS UNAVAILABLE',
      tone: 'danger',
      ageMs: null,
      ageSeconds: null,
      isStale: false,
      isWeakSignal: false,
      shouldShowCoordinates: false,
      usableLocation: null,
      statusDetail: 'Invalid device coordinates ignored.',
    };
  }

  const receivedAt = Number.isFinite(location.receivedAtMs)
    ? location.receivedAtMs
    : Date.parse(location.capturedAt);
  const ageMs = Number.isFinite(receivedAt) ? Math.max(0, nowMs - receivedAt) : 0;
  const ageSeconds = Math.floor(ageMs / 1000);

  // If updates explicitly timed out for too long, expire coordinates so stale GPS is never tagged
  if (updatesStopped && ageMs >= GPS_EXPIRED_ON_TIMEOUT_MS) {
    return {
      hudLabel: 'GPS UNAVAILABLE',
      tone: 'danger',
      ageMs,
      ageSeconds,
      isStale: true,
      isWeakSignal: true,
      shouldShowCoordinates: false,
      usableLocation: null,
      statusDetail: `GPS updates stopped (${formatGpsAge(ageSeconds)}). Last fix expired; awaiting signal.`,
    };
  }

  const weakAccuracy =
    location.accuracyMeters !== null &&
    location.accuracyMeters > GPS_WEAK_ACCURACY_THRESHOLD_M;
  const isStale = updatesStopped || ageMs >= GPS_STALE_THRESHOLD_MS;

  if (weakAccuracy || isStale || status === 'weak') {
    const reasons: string[] = [];
    if (weakAccuracy && location.accuracyMeters !== null) {
      reasons.push(`low accuracy (±${Math.round(location.accuracyMeters)} m)`);
    }
    if (updatesStopped) {
      reasons.push(`updates paused/timed out (${formatGpsAge(ageSeconds)})`);
    } else if (isStale) {
      reasons.push(`no recent update (${formatGpsAge(ageSeconds)})`);
    }

    return {
      hudLabel: 'GPS SIGNAL WEAK',
      tone: 'amber',
      ageMs,
      ageSeconds,
      isStale,
      isWeakSignal: true,
      shouldShowCoordinates: true,
      // Do not attach stale/timed-out coordinates as live GPS on new hazard events
      usableLocation: isStale ? null : location,
      statusDetail:
        errorMessage ||
        `Weak GPS signal: ${reasons.join(' · ') || 'reduced precision'}.`,
    };
  }

  return {
    hudLabel: 'GPS ACTIVE',
    tone: 'success',
    ageMs,
    ageSeconds,
    isStale: false,
    isWeakSignal: false,
    shouldShowCoordinates: true,
    usableLocation: location,
    statusDetail:
      location.accuracyMeters !== null
        ? `Live browser GPS lock (±${Math.round(location.accuracyMeters)} m).`
        : 'Live browser GPS lock active.',
  };
}

/**
 * Prepare hazard event location fields using the latest valid GPS reading only.
 * Returns null fields if GPS is unavailable, stale, or missing — never fabricates coordinates.
 */
export function buildHazardEventLocationFields(
  location: DriveGpsSnapshot | null,
  options?: {
    status?: DriveGpsStatus;
    updatesStopped?: boolean;
    nowMs?: number;
  }
): DriveHazardLocationFields {
  if (!location || !isValidCoordinatePair(location.latitude, location.longitude)) {
    return {
      latitude: null,
      longitude: null,
      location_accuracy_m: null,
      location_captured_at: null,
      location_source: null,
    };
  }

  const evaluation = evaluateGpsState({
    status: options?.status ?? 'active',
    location,
    updatesStopped: options?.updatesStopped ?? false,
    nowMs: options?.nowMs ?? Date.now(),
  });

  if (!evaluation.usableLocation) {
    return {
      latitude: null,
      longitude: null,
      location_accuracy_m: null,
      location_captured_at: null,
      location_source: null,
    };
  }

  const valid = evaluation.usableLocation;
  return {
    latitude: valid.latitude,
    longitude: valid.longitude,
    location_accuracy_m: valid.accuracyMeters,
    location_captured_at: valid.capturedAt,
    location_source: valid.source ?? 'browser_geolocation',
  };
}

/**
 * Pure geolocation watch lifecycle controller (single watcher, no duplicates, clean stop/unmount).
 */
export class DriveGeolocationController {
  private readonly provider: GeolocationProviderLike | null;
  private readonly onChange?: (state: DriveGpsControllerState) => void;
  private readonly nowFn: () => number;
  private watchId: number | null = null;
  private active = false;
  private state: DriveGpsControllerState = {
    status: 'idle',
    location: null,
    errorMessage: null,
    errorCode: null,
    updatesStopped: false,
  };

  constructor(options?: {
    provider?: GeolocationProviderLike | null;
    onChange?: (state: DriveGpsControllerState) => void;
    nowFn?: () => number;
  }) {
    this.provider =
      options?.provider !== undefined
        ? options.provider
        : typeof navigator !== 'undefined' &&
            'geolocation' in navigator &&
            typeof navigator.geolocation?.watchPosition === 'function'
          ? navigator.geolocation
          : null;
    this.onChange = options?.onChange;
    this.nowFn = options?.nowFn ?? (() => Date.now());
  }

  getState(): DriveGpsControllerState {
    return { ...this.state };
  }

  getLatestUsableLocation(): DriveGpsSnapshot | null {
    const evalState = evaluateGpsState({
      status: this.state.status,
      location: this.state.location,
      errorMessage: this.state.errorMessage,
      errorCode: this.state.errorCode,
      updatesStopped: this.state.updatesStopped,
      nowMs: this.nowFn(),
    });
    return evalState.usableLocation;
  }

  hasActiveWatcher(): boolean {
    return this.watchId !== null;
  }

  start(): void {
    // Never create duplicate geolocation watchers
    if (this.watchId !== null || this.active) {
      return;
    }

    if (!this.provider) {
      this.setState({
        status: 'unavailable',
        location: null,
        errorMessage: 'Browser geolocation is unavailable in this environment.',
        errorCode: null,
        updatesStopped: true,
      });
      return;
    }

    this.active = true;
    this.setState({
      status: 'requesting',
      location: null,
      errorMessage: null,
      errorCode: null,
      updatesStopped: false,
    });

    this.watchId = this.provider.watchPosition(
      (position) => {
        if (!this.active) return;
        const { latitude, longitude, accuracy } = position.coords;
        if (!isValidCoordinatePair(latitude, longitude)) {
          return;
        }

        const nowMs = this.nowFn();
        const accuracyMeters =
          typeof accuracy === 'number' && Number.isFinite(accuracy) && accuracy >= 0
            ? accuracy
            : null;

        const snapshot: DriveGpsSnapshot = {
          latitude,
          longitude,
          accuracyMeters,
          capturedAt: new Date(
            typeof position.timestamp === 'number' && Number.isFinite(position.timestamp)
              ? position.timestamp
              : nowMs
          ).toISOString(),
          receivedAtMs: nowMs,
          source: 'browser_geolocation',
        };

        const nextStatus: DriveGpsStatus =
          accuracyMeters !== null && accuracyMeters > GPS_WEAK_ACCURACY_THRESHOLD_M
            ? 'weak'
            : 'active';

        this.setState({
          status: nextStatus,
          location: snapshot,
          errorMessage: null,
          errorCode: null,
          updatesStopped: false,
        });
      },
      (error) => {
        if (!this.active) return;

        if (error.code === 1) {
          this.clearWatcher();
          this.active = false;
          this.setState({
            status: 'denied',
            location: null,
            errorMessage:
              'GPS permission denied. Drive Mode scanning continues without coordinates.',
            errorCode: 1,
            updatesStopped: true,
          });
          return;
        }

        if (error.code === 2) {
          // POSITION_UNAVAILABLE: never present stale coordinates as live
          this.setState({
            status: 'unavailable',
            location: null,
            errorMessage:
              'GPS position unavailable. Confirmed hazards save without location.',
            errorCode: 2,
            updatesStopped: true,
          });
          return;
        }

        // TIMEOUT (code 3): preserve prior fix only as stale/weak until expiration cutoff
        const currentLoc = this.state.location;
        if (currentLoc) {
          const evalAfterTimeout = evaluateGpsState({
            status: 'weak',
            location: currentLoc,
            errorCode: 3,
            updatesStopped: true,
            nowMs: this.nowFn(),
          });
          if (evalAfterTimeout.hudLabel === 'GPS UNAVAILABLE') {
            this.setState({
              status: 'unavailable',
              location: null,
              errorMessage: evalAfterTimeout.statusDetail,
              errorCode: 3,
              updatesStopped: true,
            });
          } else {
            this.setState({
              status: 'weak',
              location: currentLoc,
              errorMessage: 'GPS update timed out — last reading is stale while waiting.',
              errorCode: 3,
              updatesStopped: true,
            });
          }
          return;
        }

        this.setState({
          status: 'unavailable',
          location: null,
          errorMessage: 'Timed out acquiring GPS signal. Drive scanning continues.',
          errorCode: 3,
          updatesStopped: true,
        });
      },
      {
        enableHighAccuracy: true,
        timeout: 10000,
        maximumAge: 5000,
      }
    );
  }

  stop(): void {
    this.active = false;
    this.clearWatcher();
    this.setState({
      status: 'idle',
      location: null,
      errorMessage: null,
      errorCode: null,
      updatesStopped: false,
    });
  }

  private clearWatcher(): void {
    if (this.watchId !== null && this.provider) {
      this.provider.clearWatch(this.watchId);
      this.watchId = null;
    } else {
      this.watchId = null;
    }
  }

  private setState(next: DriveGpsControllerState): void {
    this.state = next;
    this.onChange?.(next);
  }
}
