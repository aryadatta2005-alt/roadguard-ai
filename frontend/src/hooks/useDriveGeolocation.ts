import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DriveGpsSnapshot, DriveGpsStatus } from '../types/drive';
import {
  type DriveGpsControllerState,
  type DriveGpsEvaluation,
  DriveGeolocationController,
  evaluateGpsState,
} from '../utils/driveGps';

export interface UseDriveGeolocationResult {
  status: DriveGpsStatus;
  location: DriveGpsSnapshot | null;
  errorMessage: string | null;
  updatesStopped: boolean;
  evaluation: DriveGpsEvaluation;
  latestLocationRef: React.MutableRefObject<DriveGpsSnapshot | null>;
  startWatching: () => void;
  stopWatching: () => void;
}

const INITIAL_STATE: DriveGpsControllerState = {
  status: 'idle',
  location: null,
  errorMessage: null,
  errorCode: null,
  updatesStopped: false,
};

export function useDriveGeolocation(): UseDriveGeolocationResult {
  const [gpsState, setGpsState] = useState<DriveGpsControllerState>(INITIAL_STATE);
  const [tickNowMs, setTickNowMs] = useState<number>(() => Date.now());
  const latestLocationRef = useRef<DriveGpsSnapshot | null>(null);
  const controllerRef = useRef<DriveGeolocationController | null>(null);

  if (controllerRef.current === null) {
    controllerRef.current = new DriveGeolocationController({
      onChange: (next) => {
        latestLocationRef.current = evaluateGpsState({
          status: next.status,
          location: next.location,
          errorMessage: next.errorMessage,
          errorCode: next.errorCode,
          updatesStopped: next.updatesStopped,
          nowMs: Date.now(),
        }).usableLocation;
        setTickNowMs(Date.now());
        setGpsState(next);
      },
    });
  }

  // Tick once per second only while GPS watch is actively monitoring
  useEffect(() => {
    const isWatching =
      gpsState.status === 'requesting' ||
      gpsState.status === 'active' ||
      gpsState.status === 'weak';
    if (!isWatching) {
      return;
    }

    const timer = window.setInterval(() => {
      const now = Date.now();
      setTickNowMs(now);
      if (controllerRef.current) {
        latestLocationRef.current = controllerRef.current.getLatestUsableLocation();
      }
    }, 1000);

    return () => window.clearInterval(timer);
  }, [gpsState.status]);

  const startWatching = useCallback(() => {
    controllerRef.current?.start();
  }, []);

  const stopWatching = useCallback(() => {
    controllerRef.current?.stop();
    latestLocationRef.current = null;
  }, []);

  useEffect(() => {
    return () => {
      controllerRef.current?.stop();
      latestLocationRef.current = null;
    };
  }, []);

  const evaluation = useMemo(
    () =>
      evaluateGpsState({
        status: gpsState.status,
        location: gpsState.location,
        errorMessage: gpsState.errorMessage,
        errorCode: gpsState.errorCode,
        updatesStopped: gpsState.updatesStopped,
        nowMs: tickNowMs,
      }),
    [gpsState, tickNowMs]
  );

  return {
    status: gpsState.status,
    location: evaluation.shouldShowCoordinates ? gpsState.location : null,
    errorMessage: gpsState.errorMessage,
    updatesStopped: gpsState.updatesStopped,
    evaluation,
    latestLocationRef,
    startWatching,
    stopWatching,
  };
}
