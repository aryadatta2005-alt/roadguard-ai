import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Film,
  MapPin,
  Pause,
  Play,
  RefreshCw,
  ShieldAlert,
  Square,
  SwitchCamera,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { DriveAlertBanner } from '../components/drive/DriveAlertBanner';
import { DriveGpsHudCard } from '../components/drive/DriveGpsHudCard';
import { DriveSessionDashboard } from '../components/drive/DriveSessionDashboard';
import { DriveSessionHistoryPanel } from '../components/drive/DriveSessionHistoryPanel';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { useCamera } from '../hooks/useCamera';
import {
  createDriveSessionId,
  useDriveDetection,
} from '../hooks/useDriveDetection';
import { useDriveGeolocation } from '../hooks/useDriveGeolocation';
import type { UseHealthCheckResult } from '../hooks/useHealthCheck';

interface DriveModePageProps {
  healthState: UseHealthCheckResult;
}

const CONFIDENCE_PRESETS = [0.2, 0.25, 0.35] as const;
const BUILTIN_DEMO_VIDEO_URL = '/demo/roadguard-demo-drive.webm';

export function DriveModePage({ healthState }: DriveModePageProps) {
  const [driveActive, setDriveActive] = useState(false);
  const [feedSource, setFeedSource] = useState<'camera' | 'demo'>('camera');
  const [demoReady, setDemoReady] = useState(false);
  const [demoPaused, setDemoPaused] = useState(false);
  const [demoError, setDemoError] = useState<string | null>(null);
  const [customVideoUrl, setCustomVideoUrl] = useState<string | null>(null);
  const [customVideoName, setCustomVideoName] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<string>(() => createDriveSessionId());
  const [sessionDurationSec, setSessionDurationSec] = useState(0);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [voiceMuted, setVoiceMuted] = useState(false);
  const [confidenceThreshold, setConfidenceThreshold] = useState<number>(0.25);
  const [historyRefreshTick, setHistoryRefreshTick] = useState(0);

  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const demoFileInputRef = useRef<HTMLInputElement | null>(null);
  const customVideoUrlRef = useRef<string | null>(null);
  const demoFileInputId = useId();

  const camera = useCamera();
  const gps = useDriveGeolocation();

  const isDemoMode = feedSource === 'demo';
  const activeFeedReady = isDemoMode ? demoReady && !demoPaused && !demoError : camera.status === 'active';

  const detection = useDriveDetection({
    active: driveActive,
    cameraActive: activeFeedReady,
    videoRef: camera.videoRef,
    overlayCanvasRef,
    latestLocationRef: gps.latestLocationRef,
    confidenceThreshold,
    voiceEnabled,
    voiceMuted,
    sessionId,
    isDemo: isDemoMode,
    videoObjectFit: isDemoMode ? 'contain' : 'cover',
  });

  // Session duration clock (runs strictly while Drive Mode is active)
  useEffect(() => {
    if (!driveActive) return;
    const startedAt = Date.now();
    setSessionDurationSec(0);
    const interval = window.setInterval(() => {
      setSessionDurationSec(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(interval);
  }, [driveActive]);

  useEffect(() => {
    customVideoUrlRef.current = customVideoUrl;
  }, [customVideoUrl]);

  const clearVideoElementSrc = useCallback(() => {
    const vid = camera.videoRef.current;
    if (!vid) return;
    vid.pause();
    vid.removeAttribute('src');
    vid.load();
  }, [camera.videoRef]);

  const handleStartDriveMode = useCallback(() => {
    const nextSessionId = createDriveSessionId();
    clearVideoElementSrc();
    setFeedSource('camera');
    setDemoReady(false);
    setDemoPaused(false);
    setDemoError(null);
    setSessionId(nextSessionId);
    detection.resetSession();
    detection.unlockVoiceFromGesture();
    setDriveActive(true);
    camera.openCamera();
    gps.startWatching();
  }, [camera, clearVideoElementSrc, detection, gps]);

  const handleStartDemoFeed = useCallback(() => {
    const nextSessionId = createDriveSessionId();
    camera.closeCamera();
    gps.stopWatching();
    setFeedSource('demo');
    setDemoReady(false);
    setDemoPaused(false);
    setDemoError(null);
    setSessionId(nextSessionId);
    detection.resetSession();
    detection.unlockVoiceFromGesture();
    setDriveActive(true);
  }, [camera, detection, gps]);

  const handleStopDriveMode = useCallback(() => {
    const wasDemo = feedSource === 'demo';
    setDriveActive(false);
    setFeedSource('camera');
    setDemoReady(false);
    setDemoPaused(false);
    setDemoError(null);
    camera.closeCamera();
    clearVideoElementSrc();
    gps.stopWatching();
    detection.resetSession();
    setSessionDurationSec(0);
    if (!wasDemo) {
      setHistoryRefreshTick((t) => t + 1);
    }
  }, [camera, clearVideoElementSrc, detection, feedSource, gps]);

  const handleToggleDemoPlayback = useCallback(() => {
    const vid = camera.videoRef.current;
    if (!vid || !isDemoMode) return;
    if (vid.paused) {
      void vid.play();
      setDemoPaused(false);
    } else {
      vid.pause();
      setDemoPaused(true);
    }
  }, [camera.videoRef, isDemoMode]);

  const handleDemoFileSelected = useCallback(
    (file: File) => {
      if (customVideoUrlRef.current) {
        URL.revokeObjectURL(customVideoUrlRef.current);
      }
      const nextUrl = URL.createObjectURL(file);
      setCustomVideoUrl(nextUrl);
      setCustomVideoName(file.name);
      camera.closeCamera();
      gps.stopWatching();
      setFeedSource('demo');
      setDemoReady(false);
      setDemoPaused(false);
      setDemoError(null);
      setSessionId(createDriveSessionId());
      detection.resetSession();
      detection.unlockVoiceFromGesture();
      setDriveActive(true);
    },
    [camera, detection, gps]
  );

  const handleResetToBuiltInDemo = useCallback(() => {
    if (customVideoUrlRef.current) {
      URL.revokeObjectURL(customVideoUrlRef.current);
    }
    setCustomVideoUrl(null);
    setCustomVideoName(null);
    setDemoReady(false);
    setDemoPaused(false);
    setDemoError(null);
  }, []);

  // Safety cleanup when navigating away from /drive
  useEffect(() => {
    return () => {
      camera.closeCamera();
      gps.stopWatching();
      if (customVideoUrlRef.current) {
        URL.revokeObjectURL(customVideoUrlRef.current);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const modelConfigured = healthState.health?.model.configured ?? true;

  return (
    <div className="space-y-4">
      {/* Experimental Driver Safety Notice */}
      <div
        role="note"
        className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-100"
      >
        <div className="flex items-start gap-2.5">
          <ShieldAlert
            className="mt-0.5 h-4 w-4 shrink-0 text-amber-400"
            aria-hidden="true"
          />
          <p className="leading-relaxed">
            <strong className="font-semibold text-amber-200">
              Experimental Driver-Assistance Prototype:
            </strong>{' '}
            Not an automotive-grade safety system or replacement for attentive driving.
            Mount your device securely before moving, keep eyes on the road, and prefer
            voice alerts. Visual detection does not measure exact hazard distance.
          </p>
        </div>
        <Badge tone="amber" className="shrink-0">
          Session {sessionId}
        </Badge>
      </div>

      {/* Primary Driver Control Bar */}
      <Card className="p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <input
            id={demoFileInputId}
            ref={demoFileInputRef}
            type="file"
            accept="video/*"
            className="sr-only"
            aria-label="Load road video file for Drive Mode demo"
            onChange={(event) => {
              const chosen = event.target.files?.[0];
              if (chosen) {
                handleDemoFileSelected(chosen);
              }
              event.currentTarget.value = '';
            }}
          />
          <div className="flex flex-wrap items-center gap-2.5">
            {!driveActive ? (
              <>
                <Button
                  variant="primary"
                  onClick={handleStartDriveMode}
                  className="min-h-12 px-5 text-sm font-bold"
                >
                  <Play className="h-4 w-4" aria-hidden="true" />
                  Start Drive Mode
                </Button>
                <Button
                  variant="secondary"
                  onClick={handleStartDemoFeed}
                  className="min-h-12 border-sky-500/45 bg-sky-500/15 px-4 text-sm font-semibold text-sky-100 hover:bg-sky-500/25"
                >
                  <Film className="h-4 w-4 text-sky-300" aria-hidden="true" />
                  Start Demo Feed
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => demoFileInputRef.current?.click()}
                  className="min-h-12 px-3.5 text-xs font-semibold"
                >
                  <Upload className="h-4 w-4" aria-hidden="true" />
                  Load Road Video
                </Button>
              </>
            ) : (
              <Button
                variant="danger"
                onClick={handleStopDriveMode}
                className="min-h-12 px-5 text-sm font-bold"
              >
                <Square className="h-4 w-4" aria-hidden="true" />
                {isDemoMode ? 'Stop Demo Feed' : 'Stop Drive Mode'}
              </Button>
            )}

            {driveActive && isDemoMode ? (
              <>
                <Button
                  variant="secondary"
                  onClick={handleToggleDemoPlayback}
                  disabled={!demoReady || Boolean(demoError)}
                  className="min-h-12 px-3.5 text-xs font-semibold"
                >
                  {demoPaused ? (
                    <>
                      <Play className="h-4 w-4" aria-hidden="true" />
                      Resume Video
                    </>
                  ) : (
                    <>
                      <Pause className="h-4 w-4" aria-hidden="true" />
                      Pause Video
                    </>
                  )}
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => demoFileInputRef.current?.click()}
                  className="min-h-12 px-3.5 text-xs font-semibold"
                >
                  <Upload className="h-4 w-4" aria-hidden="true" />
                  Load Video
                </Button>
                {customVideoName ? (
                  <Button
                    variant="ghost"
                    onClick={handleResetToBuiltInDemo}
                    className="min-h-12 text-xs"
                  >
                    Built-in Loop
                  </Button>
                ) : null}
              </>
            ) : null}

            {driveActive && !isDemoMode && camera.canSwitchCamera ? (
              <Button
                variant="secondary"
                onClick={camera.switchCamera}
                className="min-h-12"
              >
                <SwitchCamera className="h-4 w-4" aria-hidden="true" />
                Switch Camera
              </Button>
            ) : null}

            {driveActive && camera.status === 'error' ? (
              <Button
                variant="secondary"
                onClick={camera.openCamera}
                className="min-h-12"
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                Retry Camera
              </Button>
            ) : null}

            {driveActive &&
            (detection.aiStatus === 'unavailable' ||
              detection.aiStatus === 'unconfigured') ? (
              <Button
                variant="secondary"
                onClick={detection.retryAiConnection}
                className="min-h-12"
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                Retry AI
              </Button>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Voice alert toggle + mute */}
            <button
              type="button"
              onClick={() => setVoiceEnabled((prev) => !prev)}
              aria-pressed={voiceEnabled}
              disabled={!detection.isSpeechSupported}
              className={`inline-flex min-h-11 items-center gap-2 rounded-xl border px-3.5 text-xs font-semibold transition-colors ${
                voiceEnabled && detection.isSpeechSupported
                  ? 'border-amber-500/45 bg-amber-500/15 text-amber-200'
                  : 'border-[#2b3240] bg-[#12151b] text-[#94a3b8]'
              } disabled:opacity-50`}
            >
              <Volume2 className="h-4 w-4" aria-hidden="true" />
              <span>
                {detection.isSpeechSupported
                  ? voiceEnabled
                    ? 'Voice Alerts On'
                    : 'Voice Alerts Off'
                  : 'Speech Unsupported'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setVoiceMuted((prev) => !prev)}
              aria-pressed={voiceMuted}
              disabled={!detection.isSpeechSupported || !voiceEnabled}
              className={`inline-flex min-h-11 items-center gap-2 rounded-xl border px-3.5 text-xs font-semibold transition-colors ${
                voiceMuted
                  ? 'border-red-500/45 bg-red-500/15 text-red-200'
                  : 'border-[#2b3240] bg-[#12151b] text-[#cbd5e1] hover:bg-[#1d222b]'
              } disabled:opacity-45`}
            >
              <VolumeX className="h-4 w-4" aria-hidden="true" />
              <span>{voiceMuted ? 'Muted' : 'Mute'}</span>
            </button>

            {/* Confidence threshold presets */}
            <div
              role="group"
              aria-label="Detection confidence threshold"
              className="flex items-center gap-1 rounded-xl border border-[#2b3240] bg-[#12151b] p-1"
            >
              <span className="px-2 text-[11px] font-medium text-[#94a3b8]">
                Conf
              </span>
              {CONFIDENCE_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setConfidenceThreshold(preset)}
                  aria-pressed={confidenceThreshold === preset}
                  className={`rounded-lg px-2.5 py-1.5 font-mono text-xs font-semibold transition-colors ${
                    confidenceThreshold === preset
                      ? 'bg-amber-500 text-[#0f1115]'
                      : 'text-[#cbd5e1] hover:bg-[#1d222b]'
                  }`}
                >
                  {preset.toFixed(2)}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Subsystem status pills */}
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[#2b3240] pt-3 text-xs">
          <Badge
            tone={
              isDemoMode && driveActive
                ? 'info'
                : camera.status === 'active'
                  ? 'success'
                  : camera.status === 'error'
                    ? 'danger'
                    : camera.status === 'requesting'
                      ? 'amber'
                      : 'neutral'
            }
          >
            {isDemoMode && driveActive ? (
              <Film className="h-3 w-3" aria-hidden="true" />
            ) : (
              <Camera className="h-3 w-3" aria-hidden="true" />
            )}
            <span>
              {isDemoMode && driveActive
                ? `Demo Feed (${customVideoName ?? 'built-in road loop'})`
                : `Camera: ${
                    camera.status === 'active'
                      ? `Active (${camera.facingMode})`
                      : camera.status
                  }`}
            </span>
          </Badge>

          <Badge
            tone={
              detection.aiStatus === 'scanning'
                ? 'success'
                : detection.aiStatus === 'unavailable' ||
                    detection.aiStatus === 'unconfigured'
                  ? 'danger'
                  : detection.aiStatus === 'connecting'
                    ? 'amber'
                    : 'neutral'
            }
          >
            <span>
              AI:{' '}
              {!modelConfigured && !driveActive
                ? 'Model Not Configured'
                : detection.aiStatus}
            </span>
          </Badge>

          {isDemoMode && driveActive ? (
            <Badge tone="info">
              <MapPin className="h-3 w-3" aria-hidden="true" />
              <span>Demo Stream · No DB/Map Writes</span>
            </Badge>
          ) : (
            <Badge tone={gps.evaluation.tone}>
              <MapPin className="h-3 w-3" aria-hidden="true" />
              <span>
                {gps.evaluation.hudLabel}
                {gps.location?.accuracyMeters != null
                  ? ` (±${Math.round(gps.location.accuracyMeters)} m)`
                  : ''}
              </span>
            </Badge>
          )}

          {gps.errorMessage ? (
            <span
              className={`text-[11px] ${
                gps.status === 'denied' || gps.status === 'unavailable'
                  ? 'text-red-300'
                  : 'text-amber-300'
              }`}
            >
              {gps.errorMessage}
            </span>
          ) : null}
        </div>
      </Card>

      {/* Large Hands-Free Visual Alert HUD */}
      <DriveAlertBanner
        driveActive={driveActive}
        aiStatus={detection.aiStatus}
        aiError={detection.aiError}
        alert={detection.alert}
        onRetryAi={detection.retryAiConnection}
        isDemo={isDemoMode}
      />

      {/* Large Live Camera Stage + Aligned Bounding-Box Canvas */}
      <div className="relative aspect-video min-h-[18rem] w-full overflow-hidden rounded-2xl border border-[#2b3240] bg-[#0b0d11] shadow-2xl">
        <video
          ref={camera.videoRef}
          src={driveActive && isDemoMode ? (customVideoUrl ?? BUILTIN_DEMO_VIDEO_URL) : undefined}
          loop={isDemoMode}
          autoPlay
          playsInline
          muted
          onLoadedData={() => {
            if (isDemoMode) {
              setDemoReady(true);
              setDemoError(null);
            }
          }}
          onError={() => {
            if (driveActive && isDemoMode) {
              setDemoReady(false);
              setDemoError(
                'Unable to decode this video format in the browser. Try an MP4/WebM file or reset to the built-in road loop.'
              );
            }
          }}
          aria-label={
            isDemoMode
              ? 'Demo Drive Mode simulated road feed'
              : 'Live Drive Mode road camera feed'
          }
          className={`h-full w-full ${isDemoMode ? 'object-contain' : 'object-cover'}`}
        />

        <canvas
          ref={overlayCanvasRef}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full"
        />

        {/* Telemetry HUD Overlay */}
        {driveActive && activeFeedReady ? (
          <div className="pointer-events-none absolute inset-x-3 top-3 flex flex-wrap items-center justify-between gap-2">
            <div className="rounded-lg border border-[#2b3240] bg-[#0f1115]/80 px-3 py-1.5 font-mono text-xs text-[#f8fafc] backdrop-blur-sm">
              {isDemoMode ? 'DEMO · ' : ''}
              {detection.stats.detectionFps.toFixed(1)} FPS ·{' '}
              {detection.stats.avgInferenceLatencyMs} ms avg ·{' '}
              {detection.stats.currentVisibleDetections} visible
            </div>
            <div className="rounded-lg border border-[#2b3240] bg-[#0f1115]/80 px-3 py-1.5 text-xs font-medium text-amber-300 backdrop-blur-sm">
              {detection.stats.uniqueHazardEvents} confirmed hazard
              {detection.stats.uniqueHazardEvents === 1 ? '' : 's'}
            </div>
          </div>
        ) : null}

        {/* Idle / Demo Error / Requesting / Error Camera Overlays */}
        {!driveActive ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#0f1115]/90 p-6 text-center">
            <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-amber-500/40 bg-amber-500/15 text-amber-400">
              <Camera className="h-8 w-8" aria-hidden="true" />
            </div>
            <h2 className="text-lg font-semibold text-[#f8fafc]">
              Live Road Camera Standby
            </h2>
            <p className="max-w-md text-xs leading-relaxed text-[#94a3b8]">
              The rear camera, GPS location watch, and voice warning system remain
              inactive until you press <strong className="text-[#f8fafc]">Start Drive Mode</strong>, or
              try <strong className="text-sky-300">Start Demo Feed</strong> to watch real YOLOv8
              detections without a webcam.
            </p>
            <Button
              variant="secondary"
              onClick={handleStartDemoFeed}
              className="mt-1 min-h-11 border-sky-500/45 bg-sky-500/15 text-xs font-semibold text-sky-100 hover:bg-sky-500/25"
            >
              <Film className="h-4 w-4 text-sky-300" aria-hidden="true" />
              Try Live Demo Feed (No Camera Needed)
            </Button>
          </div>
        ) : isDemoMode && !demoReady && !demoError ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#0f1115]/90 p-6 text-center">
            <Film className="h-9 w-9 text-sky-400" aria-hidden="true" />
            <p className="text-sm font-semibold text-[#f8fafc]">
              Loading demo road stream…
            </p>
            <p className="text-xs text-[#94a3b8]">
              Preparing 640×360 road footage for live YOLOv8 hazard scanning.
            </p>
          </div>
        ) : isDemoMode && demoError ? (
          <div
            role="alert"
            className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-[#0f1115]/95 p-6 text-center"
          >
            <AlertTriangle className="h-10 w-10 text-red-400" aria-hidden="true" />
            <div className="max-w-md space-y-1.5">
              <h2 className="text-base font-bold text-red-200">
                Demo Video Unavailable
              </h2>
              <p className="text-xs leading-relaxed text-red-100/85">
                {demoError}
              </p>
            </div>
            {customVideoName ? (
              <Button variant="secondary" onClick={handleResetToBuiltInDemo}>
                Reset to Built-in Demo Loop
              </Button>
            ) : null}
          </div>
        ) : !isDemoMode && camera.status === 'requesting' ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#0f1115]/90 p-6 text-center">
            <Camera className="h-9 w-9 text-amber-400" aria-hidden="true" />
            <p className="text-sm font-semibold text-[#f8fafc]">
              Waiting for camera permission…
            </p>
            <p className="text-xs text-[#94a3b8]">
              Approve camera access in your browser prompt to start road scanning.
            </p>
          </div>
        ) : !isDemoMode && camera.status === 'error' && camera.error ? (
          <div
            role="alert"
            className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-[#0f1115]/95 p-6 text-center"
          >
            <AlertTriangle className="h-10 w-10 text-red-400" aria-hidden="true" />
            <div className="max-w-md space-y-1.5">
              <h2 className="text-base font-bold text-red-200">
                Camera Unavailable
              </h2>
              <p className="text-xs leading-relaxed text-red-100/85">
                {camera.error.message}
              </p>
            </div>
            <Button variant="secondary" onClick={camera.openCamera}>
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              Retry Camera
            </Button>
          </div>
        ) : null}
      </div>

      {/* Compact Visible GPS Status Card */}
      <DriveGpsHudCard
        status={gps.status}
        location={gps.location}
        evaluation={gps.evaluation}
      />

      {/* Live Drive Session Dashboard (active) vs Persisted Drive Session History (idle) */}
      {driveActive ? (
        <DriveSessionDashboard
          sessionDurationSec={sessionDurationSec}
          stats={detection.stats}
          cameraStatus={camera.status}
          aiStatus={detection.aiStatus}
          gpsStatus={gps.status}
          gpsLocation={gps.location}
          gpsEvaluation={gps.evaluation}
          sessionEvents={detection.sessionEvents}
          isDemo={isDemoMode}
        />
      ) : (
        <DriveSessionHistoryPanel refreshTrigger={historyRefreshTick} />
      )}
    </div>
  );
}
