import { useId } from 'react';
import { AlertTriangle, Info, Wrench } from 'lucide-react';
import type { SeverityAssessment } from '../../types/inspection';
import { BACKEND_SEVERITY_META } from '../../utils/severityMeta';
import { Badge } from '../ui/Badge';
import { Card } from '../ui/Card';

interface SeveritySummaryCardProps {
  severity: SeverityAssessment;
  totalDetections: number;
  confidenceThreshold: number;
}

const THRESHOLD_MARKERS = [
  { value: 0, label: '0', tier: 'Low' },
  { value: 25, label: '25', tier: 'Medium' },
  { value: 50, label: '50', tier: 'High' },
  { value: 75, label: '75', tier: 'Critical' },
  { value: 100, label: '100', tier: 'Max' },
] as const;

export function SeveritySummaryCard({
  severity,
  totalDetections,
  confidenceThreshold,
}: SeveritySummaryCardProps) {
  const meterLabelId = useId();
  const meterDescId = useId();

  const meta = BACKEND_SEVERITY_META[severity.severity_level] ?? BACKEND_SEVERITY_META.LOW;
  const hasLowConfidenceCandidates =
    totalDetections === 0 &&
    (severity.assessment_status === 'low_confidence_candidates' ||
      (severity.subthreshold_candidate_count ?? 0) > 0);
  const SeverityIcon = hasLowConfidenceCandidates ? AlertTriangle : meta.Icon;
  const cardBorderClass = hasLowConfidenceCandidates
    ? 'border-amber-500/45'
    : meta.cardBorderClass;
  const badgeTone = hasLowConfidenceCandidates ? 'amber' : meta.badgeTone;
  const badgeStatusLabel = hasLowConfidenceCandidates
    ? 'Review Candidates'
    : meta.statusLabel;
  const scoreTextClass = hasLowConfidenceCandidates
    ? 'text-amber-300'
    : meta.scoreTextClass;
  const recommendationSurfaceClass = hasLowConfidenceCandidates
    ? 'border-amber-500/35 bg-amber-500/10'
    : meta.recommendationSurfaceClass;

  const numericScore = Number.isFinite(severity.risk_score)
    ? severity.risk_score
    : 0;
  const clampedMeterWidth = Math.max(0, Math.min(100, numericScore));
  const formattedScore = numericScore.toFixed(1);

  const damageSummary =
    typeof severity.damage_summary === 'string' &&
    severity.damage_summary.trim().length > 0
      ? severity.damage_summary.trim()
      : 'No damage summary reported.';

  const recommendation =
    typeof severity.recommendation === 'string' &&
    severity.recommendation.trim().length > 0
      ? severity.recommendation.trim()
      : 'No maintenance recommendation returned for this inspection.';

  const reasoningItems = Array.isArray(severity.reasoning)
    ? severity.reasoning
        .map((item) => (typeof item === 'string' ? item.trim() : ''))
        .filter((item) => item.length > 0)
    : typeof severity.reasoning === 'string' &&
        (severity.reasoning as string).trim().length > 0
      ? [(severity.reasoning as string).trim()]
      : [];

  return (
    <Card className={cardBorderClass}>
      <div className="flex flex-col gap-3 border-b border-[#2b3240] pb-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h3 className="text-base font-semibold tracking-tight text-[#f8fafc]">
            Severity &amp; Risk Assessment
          </h3>
          <p className="mt-0.5 text-xs text-[#94a3b8]">
            Backend risk score, damage profile, and maintenance triage summary
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={badgeTone} className="gap-1.5 px-3 py-1 text-xs">
            <SeverityIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{severity.severity_level}</span>
            <span className="opacity-75">· {badgeStatusLabel}</span>
          </Badge>

          {severity.is_heuristic !== false && (
            <Badge tone="neutral" className="gap-1.5">
              <Info className="h-3 w-3 shrink-0 text-amber-400" aria-hidden="true" />
              <span>Heuristic Visual Assessment</span>
            </Badge>
          )}
        </div>
      </div>

      <div className="mt-4 grid gap-5 lg:grid-cols-12">
        {/* Risk Score, accessible meter gauge, and damage summary */}
        <div className="space-y-4 rounded-lg border border-[#2b3240] bg-[#12151b] p-4 lg:col-span-5">
          <div className="flex items-baseline justify-between gap-3">
            <span
              id={meterLabelId}
              className="text-xs font-medium tracking-wide uppercase text-[#94a3b8]"
            >
              Road Risk Score
            </span>
            <span id={meterDescId} className="text-xs font-medium text-[#cbd5e1]">
              {meta.statusLabel} ({severity.severity_level})
            </span>
          </div>

          <div className="flex items-baseline gap-2">
            <span
              data-testid="severity-risk-score"
              className={`text-4xl font-bold tracking-tight tabular-nums ${scoreTextClass}`}
            >
              {formattedScore}
            </span>
            <span className="text-sm font-medium text-[#94a3b8]">/ 100</span>
          </div>

          <div>
            <div
              role="meter"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={clampedMeterWidth}
              aria-valuetext={`${formattedScore} out of 100, ${severity.severity_level}`}
              aria-labelledby={meterLabelId}
              aria-describedby={meterDescId}
              className="relative h-3 w-full overflow-hidden rounded-full border border-[#2b3240] bg-[#0b0d11]"
            >
              <div
                className={`h-full rounded-full transition-[width] duration-300 ${meta.barFillClass}`}
                style={{ width: `${clampedMeterWidth}%` }}
              />
            </div>

            <div className="mt-2 flex items-center justify-between text-[11px] text-[#94a3b8] tabular-nums">
              {THRESHOLD_MARKERS.map((marker) => (
                <div key={marker.value} className="flex flex-col items-center">
                  <span className="font-medium text-[#cbd5e1]">{marker.label}</span>
                  <span className="hidden text-[10px] text-[#64748b] sm:inline">
                    {marker.tier}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="border-t border-[#2b3240] pt-3">
            <div className="text-[11px] font-medium tracking-wide uppercase text-[#94a3b8]">
              Damage Summary
            </div>
            <p className="mt-1 text-sm font-medium text-[#f8fafc]">
              {damageSummary}
            </p>
          </div>
        </div>

        {/* Recommendation + Explanation reasoning */}
        <div className="flex flex-col justify-between gap-4 lg:col-span-7">
          <div
            className={`rounded-lg border p-4 ${recommendationSurfaceClass}`}
          >
            <div className="flex items-center gap-2 text-xs font-semibold tracking-wide uppercase text-[#f8fafc]">
              <Wrench className="h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
              <span>Recommended Maintenance Action</span>
            </div>
            <p
              data-testid="severity-recommendation"
              className="mt-1.5 text-sm leading-relaxed font-medium text-[#f8fafc]"
            >
              {recommendation}
            </p>
          </div>

          <div className="rounded-lg border border-[#2b3240] bg-[#12151b] p-4">
            <div className="text-xs font-semibold tracking-wide uppercase text-[#94a3b8]">
              Assessment Reasoning
            </div>

            {reasoningItems.length > 0 ? (
              <ul className="mt-2.5 space-y-1.5 text-sm text-[#cbd5e1]">
                {reasoningItems.map((reason, idx) => (
                  <li key={idx} className="flex items-start gap-2.5">
                    <span
                      aria-hidden="true"
                      className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400"
                    />
                    <span className="leading-relaxed">{reason}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-xs text-[#94a3b8]">
                No detailed reasoning notes were included in this response.
              </p>
            )}

            {totalDetections === 0 && (
              <p className="mt-3 border-t border-[#2b3240] pt-2.5 text-xs text-[#94a3b8]">
                Note: 0 detections above threshold{' '}
                <span className="font-medium text-[#cbd5e1]">
                  {confidenceThreshold.toFixed(2)}
                </span>{' '}
                yielded score {formattedScore}, which indicates no model-flagged
                surface damage in this frame—it does not guarantee absence of
                hairline cracks or subsurface defects.
              </p>
            )}
          </div>
        </div>
      </div>

      {severity.is_heuristic !== false && (
        <p className="mt-4 flex items-start gap-2 border-t border-[#2b3240] pt-3 text-xs text-[#94a3b8]">
          <Info
            className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400"
            aria-hidden="true"
          />
          <span>
            Scores are computed using RoadGuard&apos;s rule-based visual severity
            model from detected damage classes, confidence, and bounding-box area.
            Use as decision support alongside field engineering review.
          </span>
        </p>
      )}
    </Card>
  );
}
