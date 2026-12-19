import { useCallback, useEffect, useRef, useState } from 'react';
import type { CapturedLocation, LocationSource } from '../types/inspection';

export type GeolocationStatus =
  | 'idle'
  | 'requesting'
  | 'captured'
  | 'denied'
  | 'unavailable'
  | 'timeout';

export const LOW_ACCURACY_THRESHOLD_M = 100;
export const DEFAULT_GEOLOCATION_TIMEOUT_MS = 8000;

export interface UseGeolocationResult {
  status: GeolocationStatus;
  location: CapturedLocation | null;
  errorMessage: string | null;
  isSupported: boolean;
  isRequesting: boolean;
  isLowAccuracy: boolean;
  captureLocation: (source?: LocationSource) => Promise<CapturedLocation | null>;
  retryLocation: () => Promise<CapturedLocation | null>;
  clearLocation: () => void;
  cancelPending: () => void;
}

function isGeolocationSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    'geolocation' in navigator &&
    typeof navigator.geolocation?.getCurrentPosition === 'function'
  );
}

function mapPositionError(error: GeolocationPositionError): {
  status: GeolocationStatus;
  message: string;
} {
  if (error.code === 1) {
    return {
      status: 'denied',
      message:
        'Location permission was denied. You can continue without location or allow access in browser settings.',
    };
  }
  if (error.code === 3) {
    return {
      status: 'timeout',
      message:
        'GPS lookup timed out before obtaining a fix. Retry or continue without location.',
    };
  }
  return {
    status: 'unavailable',
    message:
      'Current GPS coordinates are unavailable on this device. Retry or continue without location.',
  };
}

export function useGeolocation(): UseGeolocationResult {
  const [status, setStatus] = useState<GeolocationStatus>('idle');
  const [location, setLocation] = useState<CapturedLocation | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const requestIdRef = useRef(0);
  const lastSourceRef = useRef<LocationSource>('browser_geolocation');
  const inFlightRef = useRef<{
    id: number;
    promise: Promise<CapturedLocation | null>;
  } | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestIdRef.current += 1;
      inFlightRef.current = null;
    };
  }, []);

  const isSupported = isGeolocationSupported();

  const cancelPending = useCallback(() => {
    requestIdRef.current += 1;
    inFlightRef.current = null;
    if (!mountedRef.current) return;
    setStatus((prev) => (prev === 'requesting' ? 'idle' : prev));
    setErrorMessage(null);
  }, []);

  const clearLocation = useCallback(() => {
    requestIdRef.current += 1;
    inFlightRef.current = null;
    if (!mountedRef.current) return;
    setLocation(null);
    setStatus('idle');
    setErrorMessage(null);
  }, []);

  const captureLocation = useCallback(
    (source: LocationSource = 'browser_geolocation'): Promise<CapturedLocation | null> => {
      lastSourceRef.current = source;

      if (inFlightRef.current) {
        return inFlightRef.current.promise;
      }

      if (!isGeolocationSupported()) {
        if (mountedRef.current) {
          setLocation(null);
          setStatus('unavailable');
          setErrorMessage(
            'Browser geolocation is unsupported in this browser or non-secure context.'
          );
        }
        return Promise.resolve(null);
      }

      const activeRequestId = requestIdRef.current + 1;
      requestIdRef.current = activeRequestId;

      if (mountedRef.current) {
        setStatus('requesting');
        setErrorMessage(null);
      }

      const promise = new Promise<CapturedLocation | null>((resolve) => {
        navigator.geolocation.getCurrentPosition(
          (position) => {
            if (!mountedRef.current || requestIdRef.current !== activeRequestId) {
              resolve(null);
              return;
            }
            inFlightRef.current = null;

            const { latitude, longitude, accuracy } = position.coords;
            if (
              !Number.isFinite(latitude) ||
              !Number.isFinite(longitude) ||
              latitude < -90 ||
              latitude > 90 ||
              longitude < -180 ||
              longitude > 180
            ) {
              setLocation(null);
              setStatus('unavailable');
              setErrorMessage('Received invalid GPS coordinates from browser.');
              resolve(null);
              return;
            }

            const captured: CapturedLocation = {
              latitude,
              longitude,
              accuracyMeters:
                Number.isFinite(accuracy) && accuracy >= 0 ? accuracy : null,
              capturedAt: new Date(
                Number.isFinite(position.timestamp)
                  ? position.timestamp
                  : Date.now()
              ).toISOString(),
              source,
            };

            setLocation(captured);
            setStatus('captured');
            setErrorMessage(null);
            resolve(captured);
          },
          (error) => {
            if (!mountedRef.current || requestIdRef.current !== activeRequestId) {
              resolve(null);
              return;
            }
            inFlightRef.current = null;

            const mapped = mapPositionError(error);
            setLocation(null);
            setStatus(mapped.status);
            setErrorMessage(mapped.message);
            resolve(null);
          },
          {
            enableHighAccuracy: true,
            timeout: DEFAULT_GEOLOCATION_TIMEOUT_MS,
            maximumAge: 15000,
          }
        );
      });

      inFlightRef.current = { id: activeRequestId, promise };
      return promise;
    },
    []
  );

  const retryLocation = useCallback(() => {
    return captureLocation(lastSourceRef.current);
  }, [captureLocation]);

  const isLowAccuracy =
    status === 'captured' &&
    location !== null &&
    location.accuracyMeters !== null &&
    location.accuracyMeters > LOW_ACCURACY_THRESHOLD_M;

  return {
    status,
    location,
    errorMessage,
    isSupported,
    isRequesting: status === 'requesting',
    isLowAccuracy,
    captureLocation,
    retryLocation,
    clearLocation,
    cancelPending,
  };
}
