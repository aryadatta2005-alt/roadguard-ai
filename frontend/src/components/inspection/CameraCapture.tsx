import { AlertTriangle, Camera, MapPin, RefreshCw, SwitchCamera, X } from 'lucide-react';
import type { CameraErrorState, CameraFacingMode, CameraStatus } from '../../hooks/useCamera';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Card, CardHeader } from '../ui/Card';

interface CameraCaptureProps {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  status: CameraStatus;
  facingMode: CameraFacingMode;
  canSwitchCamera: boolean;
  error: CameraErrorState | null;
  onCapture: () => void;
  onCaptureWithoutLocation: () => void;
  onRetry: () => void;
  onSwitchCamera: () => void;
  onClose: () => void;
}

export function CameraCapture({
  videoRef,
  status,
  facingMode,
  canSwitchCamera,
  error,
  onCapture,
  onCaptureWithoutLocation,
  onRetry,
  onSwitchCamera,
  onClose,
}: CameraCaptureProps) {
  return (
    <Card>
      <CardHeader
        title="Live Camera Capture"
        subtitle={
          status === 'active'
            ? `Active stream (${facingMode === 'environment' ? 'Rear / Environment' : 'Front / User'} preference)`
            : 'Camera access is requested only after your action'
        }
        action={
          <div className="flex items-center gap-2">
            <Badge tone={status === 'active' ? 'success' : status === 'error' ? 'danger' : 'amber'}>
              {status === 'active'
                ? 'Camera Ready'
                : status === 'requesting'
                  ? 'Requesting Access'
                  : status === 'error'
                    ? 'Camera Error'
                    : 'Idle'}
            </Badge>
            <Button
              variant="ghost"
              onClick={onClose}
              aria-label="Close camera"
              className="text-xs"
            >
              <X className="h-4 w-4" aria-hidden="true" />
              Close
            </Button>
          </div>
        }
      />

      {status === 'error' && error ? (
        <div
          role="alert"
          className="rounded-xl border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-100"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-400" aria-hidden="true" />
            <div className="space-y-3">
              <div>
                <p className="font-semibold">Camera unavailable</p>
                <p className="mt-1 text-xs leading-relaxed text-red-200">{error.message}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" onClick={onRetry}>
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                  Retry Camera
                </Button>
                <Button variant="ghost" onClick={onClose}>
                  Use File Upload Instead
                </Button>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-[#2b3240] bg-[#0b0d11]">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              aria-label="Live road inspection camera preview"
              className="h-full w-full object-cover"
            />

            {status === 'requesting' ? (
              <div
                role="status"
                className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#0f1115]/90 p-4 text-center"
              >
                <Camera className="h-7 w-7 animate-pulse text-amber-400" aria-hidden="true" />
                <p className="text-sm font-medium text-[#f8fafc]">
                  Waiting for camera permission...
                </p>
                <p className="text-xs text-[#94a3b8]">
                  Approve the browser prompt to start the live preview.
                </p>
              </div>
            ) : null}
          </div>

          <div className="flex items-start gap-2 rounded-lg border border-[#2b3240] bg-[#12151b] px-3 py-2 text-xs text-[#94a3b8]">
            <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
            <span>
              Optional GPS: Clicking <strong className="text-[#f8fafc]">Capture Photo</strong>{' '}
              also requests your current browser location to plot this inspection on the Damage
              Map, or choose <strong className="text-[#f8fafc]">Capture Without Location</strong>.
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <Button
                variant="primary"
                onClick={onCapture}
                disabled={status !== 'active'}
              >
                <Camera className="h-4 w-4" aria-hidden="true" />
                Capture Photo
              </Button>

              <Button
                variant="secondary"
                onClick={onCaptureWithoutLocation}
                disabled={status !== 'active'}
              >
                Capture Without Location
              </Button>

              {canSwitchCamera ? (
                <Button
                  variant="secondary"
                  onClick={onSwitchCamera}
                  disabled={status !== 'active'}
                >
                  <SwitchCamera className="h-4 w-4" aria-hidden="true" />
                  Switch Camera
                </Button>
              ) : null}
            </div>

            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}
