import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Cpu,
  Eye,
  ImageOff,
  Info,
  Loader2,
  RotateCcw,
  ScanSearch,
} from 'lucide-react';
import { useAuthenticatedImageUrl } from '../../hooks/useAuthenticatedImageUrl';
import type {
  BackendDamageClassName,
  InferenceImgszOption,
  InspectionAnalyzeResponse,
  InspectionDetailResponse,
} from '../../types/inspection';
import { formatTimestamp } from '../../utils/formatters';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Card, CardHeader } from '../ui/Card';
import { SeveritySummaryCard } from './SeveritySummaryCard';

interface InspectionAnalysisPanelProps {
  result: InspectionAnalyzeResponse | InspectionDetailResponse;
  onResetForNew?: () => void;
  onReanalyze?: (options: {
    confidenceThreshold: number;
    inferenceImgsz?: InferenceImgszOption;
  }) => void;
  isReanalyzing?: boolean;
  reanalyzeError?: string | null;
  headerTitle?: string;
  headerSubtitle?: string;
}

type ImageViewMode = 'annotated' | 'original' | 'side_by_side';

const CLASS_DISPLAY: Record<
  BackendDamageClassName,
  { label: string; dotClass: string; badgeTone: 'info' | 'amber' | 'danger' | 'neutral' }
> = {
  longitudinal_crack: {
    label: 'Longitudinal Crack',
    dotClass: 'bg-sky-400',
    badgeTone: 'info',
  },
  transverse_crack: {
    label: 'Transverse Crack',
    dotClass: 'bg-amber-400',
    badgeTone: 'amber',
  },
  alligator_crack: {
    label: 'Alligator Crack',
    dotClass: 'bg-rose-400',
    badgeTone: 'danger',
  },
  pothole: {
    label: 'Pothole',
    dotClass: 'bg-red-500',
    badgeTone: 'danger',
  },
};

function formatInferenceDuration(ms: number): string {
  if (ms >= 1000) {
    return `${(ms / 1000).toFixed(2)} s (${Math.round(ms)} ms)`;
  }
  return `${ms.toFixed(1)} ms`;
}

export function InspectionAnalysisPanel({
  result,
  onResetForNew,
  onReanalyze,
  isReanalyzing = false,
  reanalyzeError = null,
  headerTitle = 'AI Road Damage Analysis Complete',
  headerSubtitle,
}: InspectionAnalysisPanelProps) {
  const [viewMode, setViewMode] = useState<ImageViewMode>('annotated');
  const annotatedCacheKey = result.annotated_image_url
    ? `${result.annotated_image_url}${result.annotated_image_url.includes('?') ? '&' : '?'}v=${encodeURIComponent(result.analyzed_at)}`
    : null;
  const annotatedImage = useAuthenticatedImageUrl(annotatedCacheKey);
  const originalImage = useAuthenticatedImageUrl(result.original_image_url);

  const annotatedSrc = annotatedImage.src;
  const originalSrc = originalImage.src;
  const originalFailed = originalImage.error;
  const annotatedFailed = annotatedImage.error;
  const subthresholdCandidates = Array.isArray(result.subthreshold_candidates)
    ? result.subthreshold_candidates
    : [];
  const hasLowConfidenceCandidates =
    result.total_detections === 0 && subthresholdCandidates.length > 0;
  const resolvedSubtitle =
    headerSubtitle ??
    `Upload ID: ${result.upload_id} · Analyzed ${formatTimestamp(result.analyzed_at)}`;

  const classEntries = Object.entries(result.class_counts) as Array<
    [BackendDamageClassName, number]
  >;

  return (
    <div className="space-y-6">
      <Card className={hasLowConfidenceCandidates ? 'border-amber-500/45' : 'border-emerald-500/40'}>
        <CardHeader
          title={headerTitle}
          subtitle={resolvedSubtitle}
          action={
            <div className="flex flex-wrap items-center gap-2">
              <Badge
                tone={
                  result.total_detections > 0 || hasLowConfidenceCandidates
                    ? 'amber'
                    : 'success'
                }
              >
                {hasLowConfidenceCandidates
                  ? `0 Confirmed · ${subthresholdCandidates.length} Candidate${
                      subthresholdCandidates.length === 1 ? '' : 's'
                    }`
                  : `${result.total_detections} ${
                      result.total_detections === 1 ? 'Detection' : 'Detections'
                    }`}
              </Badge>
              {onResetForNew ? (
                <Button variant="secondary" onClick={onResetForNew} className="text-xs">
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  New Inspection
                </Button>
              ) : null}
            </div>
          }
        />

        {/* Real inference telemetry strip */}
        <dl className="mb-5 grid gap-3 rounded-lg border border-[#2b3240] bg-[#12151b] p-3.5 text-xs sm:grid-cols-4">
          <div>
            <dt className="flex items-center gap-1.5 text-[#94a3b8]">
              <Cpu className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
              Model Weights
            </dt>
            <dd className="mt-1 truncate font-mono font-medium text-[#f8fafc]" title={result.model_weights}>
              {result.model_weights}
            </dd>
          </div>
          <div>
            <dt className="flex items-center gap-1.5 text-[#94a3b8]">
              <ScanSearch className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
              Confidence &amp; Scan Size
            </dt>
            <dd className="mt-1 font-mono font-medium text-[#f8fafc]">
              {result.confidence_threshold.toFixed(2)}
              {result.inference_imgsz ? ` · ${result.inference_imgsz}px` : ''}
            </dd>
          </div>
          <div>
            <dt className="flex items-center gap-1.5 text-[#94a3b8]">
              <Clock className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
              Inference Time
            </dt>
            <dd className="mt-1 font-medium tabular-nums text-[#f8fafc]">
              {formatInferenceDuration(result.inference_time_ms)}
            </dd>
          </div>
          <div>
            <dt className="text-[#94a3b8]">Resolution</dt>
            <dd className="mt-1 font-medium tabular-nums text-[#f8fafc]">
              {result.image_width} × {result.image_height} px
            </dd>
          </div>
        </dl>

        {/* Image view mode controls */}
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-medium text-[#cbd5e1]">
            <Eye className="h-4 w-4 text-amber-400" aria-hidden="true" />
            <span>Inspection Image View</span>
          </div>

          <div
            role="group"
            aria-label="Inspection image view mode"
            className="inline-flex rounded-lg border border-[#2b3240] bg-[#12151b] p-1"
          >
            {(
              [
                ['annotated', 'Annotated'],
                ['original', 'Original'],
                ['side_by_side', 'Side by Side'],
              ] as const
            ).map(([mode, label]) => {
              const active = viewMode === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setViewMode(mode)}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                    active
                      ? 'bg-[#f59e0b] text-[#0f1115]'
                      : 'text-[#cbd5e1] hover:bg-[#1d222b] hover:text-[#f8fafc]'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        {viewMode === 'side_by_side' ? (
          <div className="grid gap-4 md:grid-cols-2">
            <figure className="overflow-hidden rounded-xl border border-[#2b3240] bg-[#0b0d11]">
              <figcaption className="border-b border-[#2b3240] bg-[#12151b] px-3 py-2 text-xs font-medium text-[#cbd5e1]">
                Original Uploaded Image
              </figcaption>
              {originalImage.loading && !originalSrc ? (
                <div className="flex min-h-[16rem] items-center justify-center gap-2 p-6 text-xs text-[#94a3b8]">
                  <Loader2 className="h-5 w-5 animate-spin text-amber-400" aria-hidden="true" />
                  <span>Loading authenticated image…</span>
                </div>
              ) : originalFailed || !originalSrc ? (
                <div className="flex min-h-[16rem] flex-col items-center justify-center gap-2 p-6 text-center text-xs text-[#94a3b8]">
                  <ImageOff className="h-6 w-6 text-[#64748b]" aria-hidden="true" />
                  <span>Original inspection image could not be loaded.</span>
                </div>
              ) : (
                <img
                  src={originalSrc}
                  alt={`Original uploaded road image ${result.upload_id}`}
                  className="mx-auto max-h-[24rem] w-full object-contain"
                />
              )}
            </figure>

            <figure className="overflow-hidden rounded-xl border border-amber-500/40 bg-[#0b0d11]">
              <figcaption className="border-b border-[#2b3240] bg-[#12151b] px-3 py-2 text-xs font-medium text-amber-300">
                AI Annotated Output ({result.total_detections} detections)
              </figcaption>
              {annotatedImage.loading && !annotatedSrc ? (
                <div className="flex min-h-[16rem] items-center justify-center gap-2 p-6 text-xs text-[#94a3b8]">
                  <Loader2 className="h-5 w-5 animate-spin text-amber-400" aria-hidden="true" />
                  <span>Loading authenticated image…</span>
                </div>
              ) : annotatedFailed || !annotatedSrc ? (
                <div className="flex min-h-[16rem] flex-col items-center justify-center gap-2 p-6 text-center text-xs text-[#94a3b8]">
                  <ImageOff className="h-6 w-6 text-[#64748b]" aria-hidden="true" />
                  <span>Annotated inspection image could not be loaded.</span>
                </div>
              ) : (
                <img
                  src={annotatedSrc}
                  alt={`Annotated road damage detections for ${result.upload_id}`}
                  className="mx-auto max-h-[24rem] w-full object-contain"
                />
              )}
            </figure>
          </div>
        ) : (
          <figure className="overflow-hidden rounded-xl border border-[#2b3240] bg-[#0b0d11]">
            <figcaption className="border-b border-[#2b3240] bg-[#12151b] px-3 py-2 text-xs font-medium text-[#cbd5e1]">
              {viewMode === 'annotated'
                ? `AI Annotated Output (${result.total_detections} detections)`
                : 'Original Uploaded Image'}
            </figcaption>
            {(viewMode === 'annotated' ? annotatedImage.loading && !annotatedSrc : originalImage.loading && !originalSrc) ? (
              <div className="flex min-h-[18rem] items-center justify-center gap-2 p-6 text-xs text-[#94a3b8]">
                <Loader2 className="h-5 w-5 animate-spin text-amber-400" aria-hidden="true" />
                <span>Loading authenticated image…</span>
              </div>
            ) : (viewMode === 'annotated' ? annotatedFailed || !annotatedSrc : originalFailed || !originalSrc) ? (
              <div className="flex min-h-[18rem] flex-col items-center justify-center gap-2 p-6 text-center text-xs text-[#94a3b8]">
                <ImageOff className="h-7 w-7 text-[#64748b]" aria-hidden="true" />
                <span>
                  {viewMode === 'annotated'
                    ? 'Annotated inspection image could not be loaded.'
                    : 'Original inspection image could not be loaded.'}
                </span>
              </div>
            ) : (
              <img
                src={(viewMode === 'annotated' ? annotatedSrc : originalSrc) ?? undefined}
                alt={
                  viewMode === 'annotated'
                    ? `Annotated road damage detections for ${result.upload_id}`
                    : `Original uploaded road image ${result.upload_id}`
                }
                className="mx-auto max-h-[28rem] w-full object-contain"
              />
            )}
          </figure>
        )}
      </Card>

      {/* Severity & Risk Assessment summary (backend computed or fallback) */}
      {result.severity_status === 'computed' && result.severity ? (
        <SeveritySummaryCard
          severity={result.severity}
          totalDetections={result.total_detections}
          confidenceThreshold={result.confidence_threshold}
        />
      ) : (
        <Card>
          <div className="flex items-start gap-3">
            <Info
              className="mt-0.5 h-5 w-5 shrink-0 text-amber-400"
              aria-hidden="true"
            />
            <div>
              <h3 className="text-sm font-semibold text-[#f8fafc]">
                Severity Assessment Unavailable
              </h3>
              <p className="mt-1 text-xs text-[#94a3b8]">
                Severity scoring was not computed for this response (
                <code className="text-[#cbd5e1]">
                  severity_status: {result.severity_status}
                </code>
                ). Raw YOLOv8 detections and class counts remain available below.
              </p>
            </div>
          </div>
        </Card>
      )}

      {/* Class counts & severity contribution summary */}
      <Card>
        <CardHeader
          title="Detection Breakdown by Damage Class"
          subtitle="Counts, peak confidence, and severity contribution across all 4 damage classes"
        />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {classEntries.map(([clsName, rawCount]) => {
            const meta = CLASS_DISPLAY[clsName];
            const breakdown = result.severity?.class_breakdown?.[clsName];
            const displayCount =
              breakdown && Number.isFinite(breakdown.count)
                ? breakdown.count
                : rawCount;
            const maxConfLabel =
              breakdown?.max_confidence != null &&
              Number.isFinite(breakdown.max_confidence)
                ? `${(breakdown.max_confidence * 100).toFixed(1)}%`
                : '—';
            const weightedContribLabel =
              breakdown != null &&
              Number.isFinite(breakdown.weighted_contribution)
                ? breakdown.weighted_contribution.toFixed(1)
                : '—';

            return (
              <div
                key={clsName}
                className="rounded-lg border border-[#2b3240] bg-[#12151b] p-3.5"
              >
                <div className="flex items-center gap-2">
                  <span
                    aria-hidden="true"
                    className={`h-2.5 w-2.5 rounded-full ${meta.dotClass}`}
                  />
                  <span className="text-xs font-medium text-[#cbd5e1]">
                    {meta.label}
                  </span>
                </div>
                <div className="mt-2 text-xl font-bold tabular-nums text-[#f8fafc]">
                  {displayCount}
                </div>
                <dl className="mt-2.5 space-y-1 border-t border-[#2b3240] pt-2 text-[11px]">
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-[#94a3b8]">Max Conf.</dt>
                    <dd className="font-medium tabular-nums text-[#cbd5e1]">
                      {maxConfLabel}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-[#94a3b8]">Contribution</dt>
                    <dd className="font-medium tabular-nums text-[#cbd5e1]">
                      {weightedContribLabel}
                    </dd>
                  </div>
                </dl>
              </div>
            );
          })}
        </div>
      </Card>

      {/* Individual detections table or honest zero-detection state */}
      <Card>
        <CardHeader
          title="Detected Bounding Boxes & Confidence Scores"
          subtitle="Preserved exact confidence values from YOLO inference"
        />

        {result.detections.length === 0 ? (
          <div className="space-y-4">
            {hasLowConfidenceCandidates ? (
              <div
                role="status"
                className="flex flex-col gap-3 rounded-lg border border-amber-500/45 bg-amber-500/10 p-4 text-sm text-amber-100 sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="flex items-start gap-3">
                  <AlertTriangle
                    className="mt-0.5 h-5 w-5 shrink-0 text-amber-400"
                    aria-hidden="true"
                  />
                  <div>
                    <p className="font-semibold text-amber-200">
                      Low-Confidence Damage Candidates Detected ({subthresholdCandidates.length})
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-amber-100/90">
                      0 detections met threshold {result.confidence_threshold.toFixed(2)}, but
                      YOLOv8 spotted {subthresholdCandidates.length} lower-confidence candidate box
                      {subthresholdCandidates.length === 1 ? '' : 'es'} below threshold. Review the
                      annotated candidate boxes above or re-analyze with higher sensitivity before
                      clearing this surface.
                    </p>
                  </div>
                </div>
                {onReanalyze ? (
                  <Button
                    variant="primary"
                    disabled={isReanalyzing}
                    onClick={() =>
                      onReanalyze({
                        confidenceThreshold: 0.15,
                        inferenceImgsz: 1280,
                      })
                    }
                    className="shrink-0 text-xs"
                  >
                    <ScanSearch className="h-3.5 w-3.5" aria-hidden="true" />
                    {isReanalyzing ? 'Re-analyzing...' : 'Re-analyze Sensitive (0.15 · 1280px)'}
                  </Button>
                ) : null}
              </div>
            ) : (
              <div
                role="status"
                className="flex flex-col gap-3 rounded-lg border border-[#2b3240] bg-[#12151b] p-4 text-sm text-[#cbd5e1] sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="flex items-start gap-3">
                  <CheckCircle2
                    className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400"
                    aria-hidden="true"
                  />
                  <div>
                    <p className="font-semibold text-[#f8fafc]">
                      No road damage detected above confidence threshold
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-[#94a3b8]">
                      YOLOv8 returned 0 bounding boxes above confidence threshold{' '}
                      {result.confidence_threshold.toFixed(2)}. Zero detections do not guarantee
                      that the pavement surface is hazard-free—hairline cracks, low-contrast wear,
                      wet glare, or occluded features may still be present.
                    </p>
                  </div>
                </div>
                {onReanalyze &&
                (result.confidence_threshold > 0.15 || result.inference_imgsz !== 1280) ? (
                  <Button
                    variant="secondary"
                    disabled={isReanalyzing}
                    onClick={() =>
                      onReanalyze({
                        confidenceThreshold: 0.15,
                        inferenceImgsz: 1280,
                      })
                    }
                    className="shrink-0 text-xs"
                  >
                    <ScanSearch className="h-3.5 w-3.5" aria-hidden="true" />
                    {isReanalyzing ? 'Re-analyzing...' : 'Try High Recall (0.15 · 1280px)'}
                  </Button>
                ) : null}
              </div>
            )}

            {reanalyzeError ? (
              <div
                role="alert"
                className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-200"
              >
                Re-analysis failed: {reanalyzeError}
              </div>
            ) : null}

            {hasLowConfidenceCandidates ? (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[34rem] border-collapse text-left text-xs sm:text-sm">
                  <caption className="sr-only">
                    Sub-threshold road damage candidates detected below threshold
                  </caption>
                  <thead>
                    <tr className="border-b border-[#2b3240] text-xs font-semibold uppercase tracking-wider text-[#94a3b8]">
                      <th scope="col" className="pb-3 pr-4">
                        #
                      </th>
                      <th scope="col" className="pb-3 pr-4">
                        Candidate Class
                      </th>
                      <th scope="col" className="pb-3 pr-4">
                        Confidence
                      </th>
                      <th scope="col" className="pb-3">
                        Bounding Box (px)
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#2b3240]/70">
                    {subthresholdCandidates.map((cand, idx) => {
                      const meta = CLASS_DISPLAY[cand.class_name];
                      return (
                        <tr
                          key={`cand-${cand.class_name}-${idx}`}
                          className="hover:bg-[#1d222b]/70"
                        >
                          <td className="py-3 pr-4 font-mono text-xs text-[#94a3b8]">
                            {idx + 1}
                          </td>
                          <td className="py-3 pr-4">
                            <Badge tone="amber">
                              <span
                                aria-hidden="true"
                                className={`h-2 w-2 rounded-full ${meta.dotClass}`}
                              />
                              {meta.label} (Candidate)
                            </Badge>
                          </td>
                          <td className="py-3 pr-4 font-mono font-semibold tabular-nums text-amber-300">
                            {(cand.confidence * 100).toFixed(1)}%
                          </td>
                          <td className="py-3 font-mono text-xs tabular-nums text-[#cbd5e1]">
                            [{cand.bbox_xyxy.map((v) => v.toFixed(1)).join(', ')}]
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[34rem] border-collapse text-left text-xs sm:text-sm">
              <caption className="sr-only">
                Detected road damage bounding boxes with confidence scores
              </caption>
              <thead>
                <tr className="border-b border-[#2b3240] text-xs font-semibold uppercase tracking-wider text-[#94a3b8]">
                  <th scope="col" className="pb-3 pr-4">
                    #
                  </th>
                  <th scope="col" className="pb-3 pr-4">
                    Damage Class
                  </th>
                  <th scope="col" className="pb-3 pr-4">
                    Confidence
                  </th>
                  <th scope="col" className="pb-3">
                    Bounding Box (px)
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#2b3240]/70">
                {result.detections.map((det, idx) => {
                  const meta = CLASS_DISPLAY[det.class_name];
                  return (
                    <tr
                      key={`${det.class_name}-${idx}`}
                      className="hover:bg-[#1d222b]/70"
                    >
                      <td className="py-3 pr-4 font-mono text-xs text-[#94a3b8]">
                        {idx + 1}
                      </td>
                      <td className="py-3 pr-4">
                        <Badge tone={meta.badgeTone}>
                          <span
                            aria-hidden="true"
                            className={`h-2 w-2 rounded-full ${meta.dotClass}`}
                          />
                          {meta.label} (ID {det.class_id})
                        </Badge>
                      </td>
                      <td className="py-3 pr-4 font-mono font-semibold tabular-nums text-[#f8fafc]">
                        {(det.confidence * 100).toFixed(1)}%
                      </td>
                      <td className="py-3 font-mono text-xs tabular-nums text-[#cbd5e1]">
                        [{det.bbox_xyxy.map((v) => v.toFixed(1)).join(', ')}]
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
