import { Camera, RefreshCw, Trash2, Upload } from 'lucide-react';
import type { GeolocationStatus } from '../../hooks/useGeolocation';
import type { CapturedLocation, SelectedImageFile } from '../../types/inspection';
import { formatFileSize } from '../../utils/formatters';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Card, CardHeader } from '../ui/Card';
import { LocationStatusBadge } from './LocationStatusBadge';

interface ImagePreviewProps {
  image: SelectedImageFile;
  isUploading: boolean;
  isUploaded: boolean;
  locationStatus: GeolocationStatus;
  location: CapturedLocation | null;
  locationError: string | null;
  isLowAccuracy: boolean;
  onCaptureCurrentLocation: () => void;
  onRetryLocation: () => void;
  onClearLocation: () => void;
  onCancelPendingLocation: () => void;
  onUpload: () => void;
  onReplaceFile: () => void;
  onRetakeCamera?: () => void;
  onRemove: () => void;
}

export function ImagePreview({
  image,
  isUploading,
  isUploaded,
  locationStatus,
  location,
  locationError,
  isLowAccuracy,
  onCaptureCurrentLocation,
  onRetryLocation,
  onClearLocation,
  onCancelPendingLocation,
  onUpload,
  onReplaceFile,
  onRetakeCamera,
  onRemove,
}: ImagePreviewProps) {
  const controlsLocked = isUploading || isUploaded;
  const uploadBlocked = controlsLocked || locationStatus === 'requesting';

  return (
    <Card>
      <CardHeader
        title="Selected Inspection Image"
        subtitle="Verify framing and clarity before uploading to the RoadGuard AI backend"
        action={
          <Badge tone={image.source === 'camera' ? 'info' : 'neutral'}>
            {image.source === 'camera' ? 'Camera Capture' : 'Device Upload'}
          </Badge>
        }
      />

      <div className="space-y-4">
        <div className="overflow-hidden rounded-xl border border-[#2b3240] bg-[#0b0d11]">
          <img
            src={image.previewUrl}
            alt={`Road inspection preview for ${image.file.name}`}
            className="mx-auto max-h-[26rem] w-full object-contain"
          />
        </div>

        <dl className="grid gap-3 rounded-lg border border-[#2b3240] bg-[#12151b] p-3.5 text-xs sm:grid-cols-3">
          <div>
            <dt className="text-[#94a3b8]">Filename</dt>
            <dd className="mt-0.5 truncate font-mono text-[#f8fafc]" title={image.file.name}>
              {image.file.name}
            </dd>
          </div>
          <div>
            <dt className="text-[#94a3b8]">File Size</dt>
            <dd className="mt-0.5 font-medium tabular-nums text-[#f8fafc]">
              {formatFileSize(image.file.size)}
            </dd>
          </div>
          <div>
            <dt className="text-[#94a3b8]">Dimensions</dt>
            <dd className="mt-0.5 font-medium tabular-nums text-[#f8fafc]">
              {image.width && image.height ? `${image.width} × ${image.height} px` : 'Unavailable'}
            </dd>
          </div>
        </dl>

        <LocationStatusBadge
          status={locationStatus}
          location={location}
          errorMessage={locationError}
          isLowAccuracy={isLowAccuracy}
          imageSource={image.source}
          disabled={controlsLocked}
          onCaptureCurrentLocation={onCaptureCurrentLocation}
          onRetry={onRetryLocation}
          onClear={onClearLocation}
          onCancelPending={onCancelPendingLocation}
        />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              variant="primary"
              onClick={onUpload}
              disabled={uploadBlocked}
            >
              <Upload className="h-4 w-4" aria-hidden="true" />
              {isUploading
                ? 'Uploading...'
                : locationStatus === 'requesting'
                  ? 'Waiting for GPS...'
                  : isUploaded
                    ? 'Uploaded'
                    : 'Upload Image'}
            </Button>

            {image.source === 'camera' && onRetakeCamera ? (
              <Button
                variant="secondary"
                onClick={onRetakeCamera}
                disabled={controlsLocked}
              >
                <Camera className="h-4 w-4" aria-hidden="true" />
                Retake Photo
              </Button>
            ) : null}

            <Button
              variant="secondary"
              onClick={onReplaceFile}
              disabled={controlsLocked}
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              Replace Image
            </Button>
          </div>

          <Button
            variant="ghost"
            onClick={onRemove}
            disabled={isUploading}
            className="text-red-300 hover:bg-red-500/10 hover:text-red-200"
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            {isUploaded ? 'Clear' : 'Remove'}
          </Button>
        </div>
      </div>
    </Card>
  );
}
