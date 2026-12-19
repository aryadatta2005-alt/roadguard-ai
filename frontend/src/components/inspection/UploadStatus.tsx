import {
  AlertTriangle,
  CheckCircle2,
  Info,
  Loader2,
  RotateCcw,
  ScanSearch,
} from 'lucide-react';
import type {
  CapturedLocation,
  InspectionUploadResponse,
  PhotoResolutionPreset,
} from '../../types/inspection';
import { formatFileSize, formatTimestamp } from '../../utils/formatters';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Card, CardHeader } from '../ui/Card';

const OVERRIDE_CONFIDENCE_PRESETS: ReadonlyArray<{
  value: number;
  label: string;
  hint: string;
}> = [
  { value: 0.15, label: 'Sensitive (0.15)', hint: 'Higher recall for faint cracks & close-ups' },
  { value: 0.1, label: 'High Recall (0.10)', hint: 'Surfaces subtle candidates for review' },
];

const RESOLUTION_PRESETS: ReadonlyArray<{
  value: PhotoResolutionPreset;
  label: string;
}> = [
  { value: 'auto', label: 'Auto (640 / 1280px)' },
  { value: 640, label: 'Standard (640px)' },
  { value: 1280, label: 'High-Res (1280px)' },
];

interface UploadStatusProps {
  isUploading: boolean;
  progress: number;
  error: string | null;
  result: InspectionUploadResponse | null;
  previewUrl: string | null;
  location?: CapturedLocation | null;
  modelConfigured: boolean;
  confidenceThreshold: number | null;
  standardConfidenceThreshold?: number;
  resolutionPreset: PhotoResolutionPreset;
  isAnalyzing: boolean;
  analysisError: string | null;
  onConfidenceThresholdChange?: (value: number | null) => void;
  onResolutionPresetChange?: (value: PhotoResolutionPreset) => void;
  onCancelUpload?: () => void;
  onAnalyze?: () => void;
  onCancelAnalysis?: () => void;
  onResetForNew?: () => void;
}

export function UploadStatus({
  isUploading,
  progress,
  error,
  result,
  previewUrl,
  location = null,
  modelConfigured,
  confidenceThreshold,
  standardConfidenceThreshold = 0.25,
  resolutionPreset,
  isAnalyzing,
  analysisError,
  onConfidenceThresholdChange,
  onResolutionPresetChange,
  onCancelUpload,
  onAnalyze,
  onCancelAnalysis,
  onResetForNew,
}: UploadStatusProps) {
  if (!isUploading && !error && !result && !isAnalyzing && !analysisError) {
    return null;
  }

  return (
    <div className="space-y-4">
      {isUploading ? (
        <Card>
          <div className="space-y-3" role="status" aria-live="polite">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-medium text-[#f8fafc]">
                Uploading inspection image to FastAPI backend...
              </span>
              <span className="font-mono tabular-nums text-amber-300">
                {progress}%
              </span>
            </div>

            <progress
              className="rg-progress"
              max={100}
              value={progress}
              aria-label="Image upload progress"
            />

            {onCancelUpload ? (
              <div className="flex justify-end">
                <Button variant="ghost" onClick={onCancelUpload} className="text-xs">
                  Cancel Upload
                </Button>
              </div>
            ) : null}
          </div>
        </Card>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-xl border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-100"
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-400" aria-hidden="true" />
          <div>
            <p className="font-semibold">Upload or Validation Error</p>
            <p className="mt-1 text-xs leading-relaxed text-red-200">{error}</p>
          </div>
        </div>
      ) : null}

      {result ? (
        <Card className="border-emerald-500/40">
          <CardHeader
            title="Image Upload Complete"
            subtitle={`Stored securely on backend (${formatTimestamp(result.uploaded_at)})`}
            action={<Badge tone="success">Stored</Badge>}
          />

          <div
            role="status"
            aria-live="polite"
            className="mb-4 flex items-start gap-2.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 p-3 text-xs text-emerald-100"
          >
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
            <div>
              <p className="font-semibold">{result.analysis_status}</p>
              <p className="mt-0.5 text-emerald-200/85">
                {modelConfigured
                  ? 'Trained YOLOv8 weights are configured. Click Analyze Road Damage to run real inference.'
                  : 'YOLO model weights are not configured on the backend yet.'}
              </p>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-[12rem_1fr]">
            {previewUrl ? (
              <div className="overflow-hidden rounded-lg border border-[#2b3240] bg-[#0b0d11]">
                <img
                  src={previewUrl}
                  alt={`Uploaded inspection ${result.upload_id}`}
                  className="h-36 w-full object-cover"
                />
              </div>
            ) : null}

            <dl className="grid gap-2.5 rounded-lg border border-[#2b3240] bg-[#12151b] p-3.5 text-xs sm:grid-cols-2">
              <div>
                <dt className="text-[#94a3b8]">Upload Reference ID</dt>
                <dd className="mt-0.5 font-mono font-semibold text-amber-300">
                  {result.upload_id}
                </dd>
              </div>
              <div>
                <dt className="text-[#94a3b8]">Storage Status</dt>
                <dd className="mt-0.5 font-medium text-emerald-300">
                  {result.status} ({result.content_type})
                </dd>
              </div>
              <div>
                <dt className="text-[#94a3b8]">Generated Filename</dt>
                <dd className="mt-0.5 truncate font-mono text-[#f8fafc]" title={result.filename}>
                  {result.filename}
                </dd>
              </div>
              <div>
                <dt className="text-[#94a3b8]">Size &amp; Dimensions</dt>
                <dd className="mt-0.5 font-medium tabular-nums text-[#f8fafc]">
                  {formatFileSize(result.size_bytes)}
                  {result.image_width && result.image_height
                    ? ` · ${result.image_width} × ${result.image_height} px`
                    : ''}
                </dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-[#94a3b8]">GPS Location (Optional)</dt>
                <dd className="mt-0.5 font-mono text-[#f8fafc]">
                  {location
                    ? `${location.latitude.toFixed(5)}, ${location.longitude.toFixed(5)}${
                        location.accuracyMeters !== null
                          ? ` (±${Math.round(location.accuracyMeters)} m)`
                          : ''
                      }`
                    : 'Not attached — inspection will be saved without coordinates'}
                </dd>
              </div>
            </dl>
          </div>

          <div className="mt-4 rounded-lg border border-[#2b3240] bg-[#12151b] p-3.5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <div className="text-xs font-semibold text-[#f8fafc]">
                  Detection Sensitivity &amp; Scan Resolution
                </div>
                <p className="mt-0.5 text-[11px] text-[#94a3b8]">
                  Lower thresholds recover faint cracks or wet potholes; Auto scales high-res photos to 1280px.
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(() => {
                  const standardActive = confidenceThreshold === null;
                  return (
                    <button
                      key="standard"
                      type="button"
                      disabled={isAnalyzing}
                      title="Calibrated backend default threshold for photo inspection"
                      aria-pressed={standardActive}
                      onClick={() => onConfidenceThresholdChange?.(null)}
                      className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors disabled:opacity-50 ${
                        standardActive
                          ? 'border-amber-400 bg-[#f59e0b] text-[#0f1115]'
                          : 'border-[#2b3240] bg-[#161b23] text-[#cbd5e1] hover:bg-[#1d222b]'
                      }`}
                    >
                      {`Standard (${standardConfidenceThreshold.toFixed(2)})`}
                    </button>
                  );
                })()}
                {OVERRIDE_CONFIDENCE_PRESETS.map((preset) => {
                  const active =
                    confidenceThreshold !== null &&
                    Math.abs(confidenceThreshold - preset.value) < 0.001;
                  return (
                    <button
                      key={preset.value}
                      type="button"
                      disabled={isAnalyzing}
                      title={preset.hint}
                      aria-pressed={active}
                      onClick={() => onConfidenceThresholdChange?.(preset.value)}
                      className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors disabled:opacity-50 ${
                        active
                          ? 'border-amber-400 bg-[#f59e0b] text-[#0f1115]'
                          : 'border-[#2b3240] bg-[#161b23] text-[#cbd5e1] hover:bg-[#1d222b]'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[#2b3240] pt-2.5">
              <span className="text-[11px] text-[#94a3b8]">Inference Resolution</span>
              <div className="flex flex-wrap gap-1.5">
                {RESOLUTION_PRESETS.map((resOption) => {
                  const active = resolutionPreset === resOption.value;
                  return (
                    <button
                      key={String(resOption.value)}
                      type="button"
                      disabled={isAnalyzing}
                      aria-pressed={active}
                      onClick={() => onResolutionPresetChange?.(resOption.value)}
                      className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors disabled:opacity-50 ${
                        active
                          ? 'border-sky-400/60 bg-sky-500/20 text-sky-200'
                          : 'border-[#2b3240] bg-[#161b23] text-[#94a3b8] hover:bg-[#1d222b] hover:text-[#cbd5e1]'
                      }`}
                    >
                      {resOption.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {isAnalyzing ? (
            <div
              role="status"
              aria-live="polite"
              className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/35 bg-amber-500/10 p-3.5 text-xs text-amber-100"
            >
              <div className="flex items-center gap-2.5">
                <Loader2
                  className="h-4 w-4 shrink-0 animate-spin text-amber-300"
                  aria-hidden="true"
                />
                <span>
                  Running YOLOv8 road damage inference (threshold {(confidenceThreshold ?? standardConfidenceThreshold).toFixed(2)},{' '}
                  {resolutionPreset === 'auto' ? 'Auto resolution' : `${resolutionPreset}px`})...
                </span>
              </div>
              {onCancelAnalysis ? (
                <Button variant="ghost" onClick={onCancelAnalysis} className="text-xs">
                  Cancel
                </Button>
              ) : null}
            </div>
          ) : null}

          {analysisError ? (
            <div
              role="alert"
              className="mt-4 flex items-start gap-2.5 rounded-lg border border-red-500/40 bg-red-500/10 p-3.5 text-xs text-red-100"
            >
              <AlertTriangle
                className="mt-0.5 h-4 w-4 shrink-0 text-red-400"
                aria-hidden="true"
              />
              <div>
                <p className="font-semibold">AI Analysis Failed</p>
                <p className="mt-1 text-red-200">{analysisError}</p>
              </div>
            </div>
          ) : null}

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[#2b3240] pt-4">
            <p className="flex items-center gap-1.5 text-xs text-[#94a3b8]">
              <Info className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
              {modelConfigured
                ? `Active threshold: ${(confidenceThreshold ?? standardConfidenceThreshold).toFixed(2)} · Resolution: ${
                    resolutionPreset === 'auto' ? 'Auto (640 / 1280px)' : `${resolutionPreset}px`
                  }`
                : 'Configure roadguard_yolo.pt on the backend to enable analysis.'}
            </p>

            <div className="flex flex-wrap items-center gap-2.5">
              {onAnalyze ? (
                <Button
                  variant="primary"
                  onClick={onAnalyze}
                  disabled={!modelConfigured || isAnalyzing}
                >
                  <ScanSearch className="h-4 w-4" aria-hidden="true" />
                  {isAnalyzing
                    ? 'Analyzing...'
                    : analysisError
                      ? 'Retry Analysis'
                      : 'Analyze Road Damage'}
                </Button>
              ) : null}

              {onResetForNew ? (
                <Button
                  variant="secondary"
                  onClick={onResetForNew}
                  disabled={isAnalyzing}
                >
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                  Inspect Another Image
                </Button>
              ) : null}
            </div>
          </div>
        </Card>
      ) : null}
    </div>
  );
}
