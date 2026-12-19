import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '../services/apiClient';
import { createDriveHazardEvent, detectDriveFrame } from '../services/driveService';
import type {
  DriveAiStatus,
  DriveGpsSnapshot,
  DriveHazardEventResponse,
  DriveSessionStats,
} from '../types/drive';
import type { BackendDamageClassName } from '../types/inspection';
import { buildHazardEventLocationFields } from '../utils/driveGps';
import {
  computeRenderedVideoRect,
  mapDetectionBoxToCanvas,
} from '../utils/driveOverlayGeometry';
import {
  type ActiveDriverAlert,
  HazardStabilityTracker,
  type TrackedHazard,
} from '../utils/driveStability';
import { DriverVoiceAlertController } from '../utils/voiceAlerts';

export const DRIVE_BASE_INTERVAL_MS = 350; // ~2.85 req/sec
export const DRIVE_MAX_FRAME_WIDTH = 640;
export const DRIVE_JPEG_QUALITY = 0.72;
export const DRIVE_ERROR_RETRY_MS = 2500;

interface OverlaySnapshot {
  tracks: TrackedHazard[];
  sourceWidth: number;
  sourceHeight: number;
}

const INITIAL_STATS: DriveSessionStats = {
  framesAnalyzed: 0,
  framesSkippedOverlap: 0,
  currentVisibleDetections: 0,
  confirmedDetections: 0,
  uniqueHazardEvents: 0,
  potholesDetected: 0,
  cracksDetected: 0,
  otherDamageDetected: 0,
  detectionFps: 0,
  avgInferenceLatencyMs: 0,
  lastInferenceLatencyMs: null,
  targetIntervalMs: DRIVE_BASE_INTERVAL_MS,
};

const INITIAL_ALERT: ActiveDriverAlert = {
  level: 'clear',
  headline: 'ROAD CLEAR',
  detail: 'Start Drive Mode to begin continuous live road scanning.',
  spokenMessage: null,
  primaryClass: null,
  confirmedCount: 0,
  riskLevel: null,
  riskScore: null,
  confidence: null,
  explanation: null,
  trackingState: null,
  primaryTrackId: null,
};

function getBoxStrokeColor(className: BackendDamageClassName): {
  stroke: string;
  fill: string;
  text: string;
} {
  if (className === 'pothole') {
    return { stroke: '#ef4444', fill: '#ef4444', text: '#f8fafc' };
  }
  if (className === 'alligator_crack') {
    return { stroke: '#f97316', fill: '#f97316', text: '#0f1115' };
  }
  return { stroke: '#f59e0b', fill: '#f59e0b', text: '#0f1115' };
}

function formatClassBadge(className: BackendDamageClassName): string {
  return className.replace('_', ' ');
}

export function drawDetectionsOverlay(params: {
  canvas: HTMLCanvasElement;
  video: HTMLVideoElement;
  snapshot: OverlaySnapshot | null;
  objectFit?: 'cover' | 'contain';
}): void {
  const { canvas, video, snapshot, objectFit = 'cover' } = params;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const displayWidth = canvas.clientWidth;
  const displayHeight = canvas.clientHeight;
  if (displayWidth <= 0 || displayHeight <= 0) return;

  const targetWidth = Math.round(displayWidth * dpr);
  const targetHeight = Math.round(displayHeight * dpr);
  if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
    canvas.width = targetWidth;
    canvas.height = targetHeight;
  }

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, displayWidth, displayHeight);

  if (!snapshot || snapshot.tracks.length === 0) {
    ctx.restore();
    return;
  }

  const videoWidth = video.videoWidth || snapshot.sourceWidth;
  const videoHeight = video.videoHeight || snapshot.sourceHeight;
  const videoRect = computeRenderedVideoRect({
    videoWidth,
    videoHeight,
    containerWidth: displayWidth,
    containerHeight: displayHeight,
    objectFit,
  });

  ctx.font = '600 12px Inter, ui-sans-serif, system-ui, sans-serif';
  ctx.textBaseline = 'top';

  for (const track of snapshot.tracks) {
    const box = mapDetectionBoxToCanvas({
      bboxXyxy: track.smoothedBboxXyxy,
      sourceWidth: snapshot.sourceWidth,
      sourceHeight: snapshot.sourceHeight,
      containerWidth: displayWidth,
      containerHeight: displayHeight,
      videoRect,
    });
    if (!box) continue;

    const colors = getBoxStrokeColor(track.className);
    const isLost = track.state === 'LOST';
    const isCandidate = track.state === 'TRACKING';

    ctx.save();
    ctx.globalAlpha = isLost ? 0.55 : isCandidate ? 0.8 : 1;
    ctx.setLineDash(isLost ? [4, 4] : isCandidate ? [6, 4] : []);

    // Subtle dark outer halo for contrast on sunlit pavement
    ctx.lineWidth = isLost || isCandidate ? 3 : 4;
    ctx.strokeStyle = 'rgba(15, 17, 21, 0.85)';
    ctx.strokeRect(box.x, box.y, box.width, box.height);

    ctx.lineWidth = isLost || isCandidate ? 2 : 2.5;
    ctx.strokeStyle = colors.stroke;
    ctx.strokeRect(box.x, box.y, box.width, box.height);

    ctx.setLineDash([]);
    const stateSuffix = isLost ? ' · REACQUIRING' : '';
    const label = `${track.trackId} · ${formatClassBadge(track.className)} ${Math.round(track.latestConfidence * 100)}%${stateSuffix}`;
    const textMetrics = ctx.measureText(label);
    const padX = 6;
    const tagH = 20;
    const tagW = textMetrics.width + padX * 2;
    const tagX = Math.max(0, Math.min(box.x, displayWidth - tagW));
    const tagY = box.y - tagH - 2 >= 0 ? box.y - tagH - 2 : box.y + 2;

    ctx.fillStyle = colors.fill;
    ctx.fillRect(tagX, tagY, tagW, tagH);

    ctx.fillStyle = colors.text;
    ctx.fillText(label, tagX + padX, tagY + 3);
    ctx.restore();
  }

  ctx.restore();
}

export function createDriveSessionId(): string {
  const randomHex =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase()
      : Math.random().toString(16).slice(2, 14).toUpperCase().padEnd(12, '0');
  return `DRV-${randomHex}`;
}

export function useDriveDetection(params: {
  active: boolean;
  cameraActive: boolean;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  overlayCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  latestLocationRef: React.MutableRefObject<DriveGpsSnapshot | null>;
  confidenceThreshold: number;
  voiceEnabled: boolean;
  voiceMuted: boolean;
  sessionId: string;
  isDemo?: boolean;
  videoObjectFit?: 'cover' | 'contain';
}) {
  const {
    active,
    cameraActive,
    videoRef,
    overlayCanvasRef,
    latestLocationRef,
    confidenceThreshold,
    voiceEnabled,
    voiceMuted,
    sessionId,
    isDemo = false,
    videoObjectFit = 'cover',
  } = params;

  const [aiStatus, setAiStatus] = useState<DriveAiStatus>('idle');
  const [aiError, setAiError] = useState<string | null>(null);
  const [stats, setStats] = useState<DriveSessionStats>(INITIAL_STATS);
  const [alert, setAlert] = useState<ActiveDriverAlert>(INITIAL_ALERT);
  const [sessionEvents, setSessionEvents] = useState<DriveHazardEventResponse[]>([]);

  const trackerRef = useRef(new HazardStabilityTracker());
  const voiceRef = useRef(new DriverVoiceAlertController());
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlaySnapshotRef = useRef<OverlaySnapshot | null>(null);

  const inFlightRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const timerRef = useRef<number | null>(null);
  const consecutiveFailuresRef = useRef(0);
  const currentIntervalRef = useRef(DRIVE_BASE_INTERVAL_MS);
  const latencySamplesRef = useRef<number[]>([]);
  const recentCompletionTimestampsRef = useRef<number[]>([]);
  const confidenceRef = useRef(confidenceThreshold);
  const sessionIdRef = useRef(sessionId);
  const framesSkippedRef = useRef(0);
  const framesAnalyzedRef = useRef(0);
  const isDemoRef = useRef(isDemo);
  const demoEventSeqRef = useRef(0);
  const videoObjectFitRef = useRef(videoObjectFit);

  useEffect(() => {
    confidenceRef.current = confidenceThreshold;
  }, [confidenceThreshold]);

  useEffect(() => {
    isDemoRef.current = isDemo;
  }, [isDemo]);

  useEffect(() => {
    videoObjectFitRef.current = videoObjectFit;
  }, [videoObjectFit]);

  useEffect(() => {
    sessionIdRef.current = sessionId;
  }, [sessionId]);

  useEffect(() => {
    voiceRef.current.setEnabled(voiceEnabled);
  }, [voiceEnabled]);

  useEffect(() => {
    voiceRef.current.setMuted(voiceMuted);
  }, [voiceMuted]);

  const unlockVoiceFromGesture = useCallback(() => {
    return voiceRef.current.unlockFromUserGesture();
  }, []);

  const isSpeechSupported = voiceRef.current.isSupported();

  const clearOverlayCanvas = useCallback(() => {
    overlaySnapshotRef.current = null;
    const canvas = overlayCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  }, [overlayCanvasRef]);

  const resetSession = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    inFlightRef.current = false;
    consecutiveFailuresRef.current = 0;
    currentIntervalRef.current = DRIVE_BASE_INTERVAL_MS;
    latencySamplesRef.current = [];
    recentCompletionTimestampsRef.current = [];
    framesSkippedRef.current = 0;
    framesAnalyzedRef.current = 0;
    demoEventSeqRef.current = 0;
    trackerRef.current.reset();
    voiceRef.current.reset();
    clearOverlayCanvas();
    setAiStatus('idle');
    setAiError(null);
    setStats(INITIAL_STATS);
    setAlert(INITIAL_ALERT);
    setSessionEvents([]);
  }, [clearOverlayCanvas]);

  const captureFrameBlob = useCallback(async (): Promise<Blob | null> => {
    const video = videoRef.current;
    if (
      !video ||
      video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
      video.videoWidth === 0 ||
      video.videoHeight === 0
    ) {
      return null;
    }

    const scale =
      video.videoWidth > DRIVE_MAX_FRAME_WIDTH
        ? DRIVE_MAX_FRAME_WIDTH / video.videoWidth
        : 1;
    const targetW = Math.max(1, Math.round(video.videoWidth * scale));
    const targetH = Math.max(1, Math.round(video.videoHeight * scale));

    if (!captureCanvasRef.current) {
      captureCanvasRef.current = document.createElement('canvas');
    }
    const canvas = captureCanvasRef.current;
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, targetW, targetH);

    return new Promise<Blob | null>((resolve) => {
      canvas.toBlob((blob) => resolve(blob), 'image/jpeg', DRIVE_JPEG_QUALITY);
    });
  }, [videoRef]);

  const processSingleFrame = useCallback(async () => {
    if (!active || !cameraActive) return;
    if (typeof document !== 'undefined' && document.hidden) {
      return;
    }

    if (inFlightRef.current) {
      framesSkippedRef.current += 1;
      setStats((prev) => ({
        ...prev,
        framesSkippedOverlap: framesSkippedRef.current,
      }));
      return;
    }

    const frameBlob = await captureFrameBlob();
    if (!frameBlob || !active || !cameraActive) {
      return;
    }

    inFlightRef.current = true;
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const startedAt = performance.now();

    try {
      const response = await detectDriveFrame(frameBlob, {
        confidenceThreshold: confidenceRef.current,
        signal: controller.signal,
        timeoutMs: 8000,
      });

      if (!active || controller.signal.aborted) {
        return;
      }

      const roundTripMs = Math.round(performance.now() - startedAt);
      const nowMs = Date.now();
      consecutiveFailuresRef.current = 0;
      framesAnalyzedRef.current += 1;

      // Smooth latency & FPS calculation
      latencySamplesRef.current.push(response.inference_time_ms);
      if (latencySamplesRef.current.length > 20) {
        latencySamplesRef.current.shift();
      }
      const avgLatency =
        latencySamplesRef.current.reduce((sum, val) => sum + val, 0) /
        latencySamplesRef.current.length;

      recentCompletionTimestampsRef.current.push(nowMs);
      recentCompletionTimestampsRef.current =
        recentCompletionTimestampsRef.current.filter((ts) => nowMs - ts <= 5000);
      const windowSpanSec =
        recentCompletionTimestampsRef.current.length >= 2
          ? Math.max(
              0.5,
              (nowMs - recentCompletionTimestampsRef.current[0]) / 1000
            )
          : 1;
      const fps =
        recentCompletionTimestampsRef.current.length >= 2
          ? Number(
              ((recentCompletionTimestampsRef.current.length - 1) / windowSpanSec).toFixed(1)
            )
          : Number((1000 / Math.max(DRIVE_BASE_INTERVAL_MS, roundTripMs)).toFixed(1));

      // Adaptive pacing: avoid lagging behind slow inference
      const nextTargetMs = Math.max(
        DRIVE_BASE_INTERVAL_MS,
        Math.min(2000, Math.round(roundTripMs * 1.15))
      );
      currentIntervalRef.current = nextTargetMs;

      const stability = trackerRef.current.processFrame({
        detections: response.detections,
        detectionRisks: response.detection_risks,
        severity: response.severity,
        imageWidth: response.image_width,
        imageHeight: response.image_height,
        nowMs,
      });

      // Update live overlay canvas with temporally smoothed track boxes without mutating raw detections
      overlaySnapshotRef.current = {
        tracks: stability.activeTracks,
        sourceWidth: response.image_width,
        sourceHeight: response.image_height,
      };
      if (overlayCanvasRef.current && videoRef.current) {
        drawDetectionsOverlay({
          canvas: overlayCanvasRef.current,
          video: videoRef.current,
          snapshot: overlaySnapshotRef.current,
          objectFit: videoObjectFitRef.current,
        });
      }

      setAiStatus('scanning');
      setAiError(null);
      setAlert(stability.alert);
      setStats({
        framesAnalyzed: framesAnalyzedRef.current,
        framesSkippedOverlap: framesSkippedRef.current,
        currentVisibleDetections: response.total_detections,
        confirmedDetections: stability.totals.confirmedDetections,
        uniqueHazardEvents: stability.totals.uniqueHazardEvents,
        potholesDetected: stability.totals.potholesDetected,
        cracksDetected: stability.totals.cracksDetected,
        otherDamageDetected: stability.totals.otherDamageDetected,
        detectionFps: fps,
        avgInferenceLatencyMs: Math.round(avgLatency),
        lastInferenceLatencyMs: Math.round(response.inference_time_ms),
        targetIntervalMs: nextTargetMs,
      });

      if (stability.shouldSpeak && stability.spokenText) {
        voiceRef.current.speak(stability.spokenText, {
          nowMs,
          priority: stability.spokenPriority,
        });
      }

      // Persist ONLY confirmed unique hazard events in live Drive Mode (demo stays local-only)
      if (stability.newlyConfirmedEvents.length > 0) {
        if (isDemoRef.current) {
          for (const event of stability.newlyConfirmedEvents) {
            demoEventSeqRef.current += 1;
            const demoIso = new Date(event.confirmedAt).toISOString();
            const demoLevel = event.riskLevel ?? 'MODERATE';
            const demoEvent: DriveHazardEventResponse = {
              event_id: `DEMO-${String(demoEventSeqRef.current).padStart(3, '0')}`,
              session_id: sessionIdRef.current,
              primary_class: event.primaryClass,
              hazard_classes: event.hazardClasses,
              detection_count: event.detectionCount,
              peak_confidence: Number(event.peakConfidence.toFixed(4)),
              severity_level: event.severityLevel,
              risk_score: Number(event.riskScore.toFixed(1)),
              risk_level: demoLevel,
              risk_factors: [],
              risk_explanation: `Demo stream confirmation (${event.consecutiveFrames} frames · local preview only)`,
              consecutive_frames: event.consecutiveFrames,
              latitude: null,
              longitude: null,
              location_accuracy_m: null,
              location_captured_at: null,
              location_source: 'demo_feed',
              detected_at: demoIso,
              created_at: demoIso,
            };
            setSessionEvents((prev) => [demoEvent, ...prev].slice(0, 25));
          }
        } else {
          const eventLocation = buildHazardEventLocationFields(latestLocationRef.current, {
            nowMs,
          });
          for (const event of stability.newlyConfirmedEvents) {
            void createDriveHazardEvent({
              session_id: sessionIdRef.current,
              primary_class: event.primaryClass,
              hazard_classes: event.hazardClasses,
              detection_count: event.detectionCount,
              peak_confidence: Number(event.peakConfidence.toFixed(4)),
              severity_level: event.severityLevel,
              risk_score: Number(event.riskScore.toFixed(1)),
              bbox_normalized: event.bboxNormalized,
              confirmed: true,
              consecutive_frames: event.consecutiveFrames,
              ...eventLocation,
              detected_at: new Date(event.confirmedAt).toISOString(),
            })
              .then((saved) => {
                if (!active) return;
                setSessionEvents((prev) => [saved, ...prev].slice(0, 25));
              })
              .catch(() => {
                // Event logging failure never interrupts live driver safety scanning
              });
          }
        }
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }

      consecutiveFailuresRef.current += 1;
      clearOverlayCanvas();

      if (err instanceof ApiError && err.status === 503) {
        setAiStatus('unconfigured');
        setAiError(err.message);
        currentIntervalRef.current = DRIVE_ERROR_RETRY_MS;
      } else if (consecutiveFailuresRef.current >= 2 || (err instanceof ApiError && err.status === 0)) {
        setAiStatus('unavailable');
        setAiError(
          err instanceof Error
            ? err.message
            : 'AI backend unavailable. Retrying connection automatically.'
        );
        currentIntervalRef.current = DRIVE_ERROR_RETRY_MS;
      }
    } finally {
      inFlightRef.current = false;
      abortControllerRef.current = null;
    }
  }, [
    active,
    cameraActive,
    captureFrameBlob,
    clearOverlayCanvas,
    latestLocationRef,
    overlayCanvasRef,
    videoRef,
  ]);

  // Adaptive non-overlapping detection loop
  useEffect(() => {
    if (!active || !cameraActive) {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      abortControllerRef.current?.abort();
      inFlightRef.current = false;
      clearOverlayCanvas();
      return;
    }

    let cancelled = false;
    setAiStatus('connecting');
    setAiError(null);

    const scheduleNext = (delayMs: number) => {
      if (cancelled) return;
      timerRef.current = window.setTimeout(async () => {
        if (cancelled) return;
        await processSingleFrame();
        if (!cancelled) {
          scheduleNext(currentIntervalRef.current);
        }
      }, delayMs);
    };

    // Kick off promptly once video stream has dimensions
    scheduleNext(150);

    return () => {
      cancelled = true;
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      abortControllerRef.current?.abort();
      inFlightRef.current = false;
    };
  }, [active, cameraActive, clearOverlayCanvas, processSingleFrame]);

  // Redraw existing boxes cleanly on container resize (without waiting for next backend frame)
  useEffect(() => {
    const canvas = overlayCanvasRef.current;
    if (!canvas || typeof ResizeObserver === 'undefined') return;

    const observer = new ResizeObserver(() => {
      if (overlaySnapshotRef.current && videoRef.current) {
        drawDetectionsOverlay({
          canvas,
          video: videoRef.current,
          snapshot: overlaySnapshotRef.current,
          objectFit: videoObjectFitRef.current,
        });
      }
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [overlayCanvasRef, videoRef]);

  const retryAiConnection = useCallback(() => {
    if (!active || !cameraActive) return;
    consecutiveFailuresRef.current = 0;
    currentIntervalRef.current = DRIVE_BASE_INTERVAL_MS;
    setAiStatus('connecting');
    setAiError(null);
    void processSingleFrame();
  }, [active, cameraActive, processSingleFrame]);

  return {
    aiStatus,
    aiError,
    stats,
    alert,
    sessionEvents,
    isSpeechSupported,
    unlockVoiceFromGesture,
    retryAiConnection,
    resetSession,
  };
}
