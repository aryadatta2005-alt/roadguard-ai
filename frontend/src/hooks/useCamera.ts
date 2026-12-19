import { useCallback, useEffect, useRef, useState } from 'react';
import type { SelectedImageFile } from '../types/inspection';

export type CameraFacingMode = 'environment' | 'user';

export type CameraStatus =
  | 'idle'
  | 'requesting'
  | 'active'
  | 'error';

export interface CameraErrorState {
  code:
    | 'permission-denied'
    | 'not-found'
    | 'in-use'
    | 'insecure-context'
    | 'unsupported'
    | 'startup-failed';
  message: string;
}

function mapCameraError(err: unknown): CameraErrorState {
  if (err instanceof DOMException) {
    switch (err.name) {
      case 'NotAllowedError':
      case 'PermissionDeniedError':
        return {
          code: 'permission-denied',
          message:
            'Camera permission was denied. Allow camera access in your browser site settings and try again, or upload an image file instead.',
        };
      case 'NotFoundError':
      case 'DevicesNotFoundError':
        return {
          code: 'not-found',
          message:
            'No camera device was detected on this system. Connect a camera or upload an image from your device.',
        };
      case 'NotReadableError':
      case 'TrackStartError':
        return {
          code: 'in-use',
          message:
            'Your camera appears to be in use by another application or browser tab. Close other camera apps and try again.',
        };
      case 'SecurityError':
        return {
          code: 'insecure-context',
          message:
            'Browser camera access requires HTTPS (or localhost). Open RoadGuard AI over HTTPS to use the camera.',
        };
      default:
        return {
          code: 'startup-failed',
          message: `Unable to start camera (${err.name}): ${err.message || 'Unknown device error.'}`,
        };
    }
  }

  return {
    code: 'startup-failed',
    message:
      err instanceof Error
        ? err.message
        : 'Unable to initialize the camera stream.',
  };
}

export function useCamera() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [status, setStatus] = useState<CameraStatus>('idle');
  const [facingMode, setFacingMode] = useState<CameraFacingMode>('environment');
  const [canSwitchCamera, setCanSwitchCamera] = useState(false);
  const [error, setError] = useState<CameraErrorState | null>(null);

  const stopTracks = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const closeCamera = useCallback(() => {
    stopTracks();
    setStatus('idle');
    setError(null);
  }, [stopTracks]);

  const startStream = useCallback(
    async (requestedFacing: CameraFacingMode) => {
      if (
        typeof window !== 'undefined' &&
        !window.isSecureContext &&
        window.location.hostname !== 'localhost' &&
        window.location.hostname !== '127.0.0.1'
      ) {
        setStatus('error');
        setError({
          code: 'insecure-context',
          message:
            'Camera access requires a secure HTTPS connection when accessed outside localhost.',
        });
        return;
      }

      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function'
      ) {
        setStatus('error');
        setError({
          code: 'unsupported',
          message:
            'This browser does not support camera capture via MediaDevices.getUserMedia. Please upload an image file instead.',
        });
        return;
      }

      stopTracks();
      setStatus('requesting');
      setError(null);

      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: requestedFacing },
              width: { ideal: 1920 },
              height: { ideal: 1080 },
            },
            audio: false,
          });
        } catch (constraintErr) {
          // Fall back to generic video constraint if ideal facing/resolution fails OverconstrainedError
          if (
            constraintErr instanceof DOMException &&
            constraintErr.name === 'OverconstrainedError'
          ) {
            stream = await navigator.mediaDevices.getUserMedia({
              video: true,
              audio: false,
            });
          } else {
            throw constraintErr;
          }
        }

        streamRef.current = stream;
        setFacingMode(requestedFacing);
        setStatus('active');

        if (typeof navigator.mediaDevices.enumerateDevices === 'function') {
          try {
            const devices = await navigator.mediaDevices.enumerateDevices();
            const videoInputs = devices.filter((d) => d.kind === 'videoinput');
            setCanSwitchCamera(videoInputs.length > 1);
          } catch {
            setCanSwitchCamera(false);
          }
        }
      } catch (err) {
        stopTracks();
        setStatus('error');
        setError(mapCameraError(err));
      }
    },
    [stopTracks]
  );

  // Attach active MediaStream whenever video element mounts or stream changes
  useEffect(() => {
    const videoEl = videoRef.current;
    if (status === 'active' && videoEl && streamRef.current) {
      if (videoEl.srcObject !== streamRef.current) {
        videoEl.srcObject = streamRef.current;
      }
      videoEl.play().catch(() => {
        // Autoplay promise rejection is ignored when user gesture already started playback
      });
    }
  }, [status, facingMode]);

  // Always stop camera tracks on unmount / page navigation
  useEffect(() => {
    return () => {
      stopTracks();
    };
  }, [stopTracks]);

  const openCamera = useCallback(() => {
    void startStream('environment');
  }, [startStream]);

  const switchCamera = useCallback(() => {
    if (!canSwitchCamera || status !== 'active') return;
    const nextFacing: CameraFacingMode =
      facingMode === 'environment' ? 'user' : 'environment';
    void startStream(nextFacing);
  }, [canSwitchCamera, facingMode, startStream, status]);

  const capturePhoto = useCallback(async (): Promise<SelectedImageFile> => {
    const video = videoRef.current;
    if (!video || status !== 'active' || video.videoWidth === 0 || video.videoHeight === 0) {
      throw new Error('Camera feed is not ready yet. Wait a moment and try capturing again.');
    }

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Unable to initialize image capture canvas.');
    }

    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((result) => resolve(result), 'image/jpeg', 0.92)
    );

    if (!blob || blob.size === 0) {
      throw new Error('Failed to encode captured camera frame.');
    }

    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const filename = `roadguard-camera-${timestamp}.jpg`;
    const file = new File([blob], filename, { type: 'image/jpeg' });
    const previewUrl = URL.createObjectURL(file);

    return {
      file,
      previewUrl,
      source: 'camera',
      width: canvas.width,
      height: canvas.height,
    };
  }, [status]);

  return {
    videoRef,
    status,
    facingMode,
    canSwitchCamera,
    error,
    openCamera,
    closeCamera,
    switchCamera,
    capturePhoto,
  };
}
