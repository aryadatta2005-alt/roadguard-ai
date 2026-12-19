import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Link,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router-dom';
import {
  AlertTriangle,
  Camera,
  Clock,
  Download,
  FileImage,
  Gauge,
  History,
  Info,
  Layers,
  RefreshCw,
  ScanSearch,
} from 'lucide-react';
import { InspectionAnalysisPanel } from '../components/inspection/InspectionAnalysisPanel';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { ApiError } from '../services/apiClient';
import {
  analyzeInspectionImage,
  getInspectionDetail,
  listInspectionHistory,
} from '../services/inspectionService';
import type {
  InferenceImgszOption,
  InspectionAnalyzeResponse,
  InspectionDetailResponse,
} from '../types/inspection';
import { formatTimestamp } from '../utils/formatters';
import { BACKEND_SEVERITY_META } from '../utils/severityMeta';

interface AnalysisRouteState {
  immediateResult?: InspectionAnalyzeResponse;
}

type LoadedSource = 'route_id' | 'latest_saved' | 'immediate_session';

function isDetailResponse(
  data: InspectionAnalyzeResponse | InspectionDetailResponse
): data is InspectionDetailResponse {
  return 'created_at' in data && 'data_warnings' in data;
}

function computeAverageConfidencePct(
  data: InspectionAnalyzeResponse | InspectionDetailResponse
): number | null {
  if (!Array.isArray(data.detections) || data.detections.length === 0) {
    return null;
  }
  const validScores = data.detections
    .map((d) => d.confidence)
    .filter((c) => Number.isFinite(c));
  if (validScores.length === 0) {
    return null;
  }
  const avg = validScores.reduce((sum, c) => sum + c, 0) / validScores.length;
  return Math.round(avg * 1000) / 10;
}

function AnalysisSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading analysis results">
      <Card className="animate-pulse space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div className="h-5 w-56 rounded bg-[#1d222b]" />
          <div className="h-8 w-36 rounded bg-[#1d222b]" />
        </div>
        <div className="grid gap-3 sm:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-16 rounded-lg bg-[#12151b]" />
          ))}
        </div>
      </Card>
      <Card className="animate-pulse">
        <div className="h-80 rounded-xl bg-[#12151b]" />
      </Card>
    </div>
  );
}

export function AnalysisResultsPage() {
  const { inspectionId: paramInspectionId } = useParams<{
    inspectionId?: string;
  }>();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();

  const queryInspectionId = searchParams.get('inspectionId')?.trim() || undefined;
  const requestedId = paramInspectionId?.trim() || queryInspectionId;

  const routeState = (location.state as AnalysisRouteState | null) ?? null;
  const immediateResult = routeState?.immediateResult;

  const [resultData, setResultData] = useState<
    InspectionAnalyzeResponse | InspectionDetailResponse | null
  >(() => {
    if (!immediateResult) return null;
    if (requestedId && immediateResult.inspection_id !== requestedId) {
      return null;
    }
    return immediateResult;
  });
  const [sourceKind, setSourceKind] = useState<LoadedSource>('latest_saved');
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [emptyDatabase, setEmptyDatabase] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [isReanalyzing, setIsReanalyzing] = useState(false);
  const [reanalyzeError, setReanalyzeError] = useState<string | null>(null);

  const requestSeqRef = useRef(0);

  const handleRefresh = useCallback(() => {
    setRefreshTick((t) => t + 1);
  }, []);

  const handleReanalyze = useCallback(
    async (opts: {
      confidenceThreshold: number;
      inferenceImgsz?: InferenceImgszOption;
    }) => {
      if (!resultData || isReanalyzing) return;
      setIsReanalyzing(true);
      setReanalyzeError(null);
      try {
        const updated = await analyzeInspectionImage(resultData.upload_id, {
          confidenceThreshold: opts.confidenceThreshold,
          inferenceImgsz: opts.inferenceImgsz,
        });
        setResultData(updated);
      } catch (err) {
        setReanalyzeError(
          err instanceof Error
            ? err.message
            : 'Unexpected error while re-analyzing inspection.'
        );
      } finally {
        setIsReanalyzing(false);
      }
    },
    [isReanalyzing, resultData]
  );

  useEffect(() => {
    const seq = ++requestSeqRef.current;
    const controller = new AbortController();

    setError(null);
    setNotFound(false);
    setEmptyDatabase(false);

    // Avoid showing stale results from a previously viewed unrelated inspection
    const matchingImmediate =
      immediateResult &&
      (!requestedId || immediateResult.inspection_id === requestedId)
        ? immediateResult
        : null;

    if (matchingImmediate && refreshTick === 0) {
      setResultData(matchingImmediate);
      if (!matchingImmediate.inspection_id) {
        setSourceKind('immediate_session');
        setLoading(false);
        return () => controller.abort();
      }
    } else {
      setResultData(null);
    }

    setLoading(true);

    async function loadResults() {
      if (requestedId) {
        const detail = await getInspectionDetail(requestedId, controller.signal);
        return { data: detail, kind: 'route_id' as const };
      }

      if (matchingImmediate?.inspection_id) {
        const detail = await getInspectionDetail(
          matchingImmediate.inspection_id,
          controller.signal
        );
        return { data: detail, kind: 'route_id' as const };
      }

      const list = await listInspectionHistory(
        {
          page: 1,
          page_size: 1,
          sort_by: 'analyzed_at',
          sort_order: 'desc',
        },
        controller.signal
      );

      if (list.items.length === 0) {
        return { data: null, kind: 'latest_saved' as const };
      }

      const latestDetail = await getInspectionDetail(
        list.items[0].inspection_id,
        controller.signal
      );
      return { data: latestDetail, kind: 'latest_saved' as const };
    }

    loadResults()
      .then(({ data, kind }) => {
        if (seq !== requestSeqRef.current) return;
        if (data === null) {
          setResultData(null);
          setEmptyDatabase(true);
          return;
        }
        setResultData(data);
        setSourceKind(kind);
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (seq !== requestSeqRef.current) return;

        if (err instanceof ApiError && err.status === 404) {
          setResultData(null);
          setNotFound(true);
          return;
        }

        // Preserve matching immediate inference payload only if it matches requestedId
        if (!matchingImmediate) {
          setResultData(null);
        }
        setError(
          err instanceof ApiError
            ? err.message
            : 'Unable to load inspection analysis results from the backend.'
        );
      })
      .finally(() => {
        if (seq === requestSeqRef.current) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [immediateResult, refreshTick, requestedId]);

  const avgConfidencePct = useMemo(
    () => (resultData ? computeAverageConfidencePct(resultData) : null),
    [resultData]
  );

  const activeInspectionId = resultData?.inspection_id ?? null;

  const handleDownloadJson = useCallback(() => {
    if (!resultData) return;
    const payload = {
      exported_at: new Date().toISOString(),
      inspection_id: resultData.inspection_id ?? null,
      upload_id: resultData.upload_id,
      original_filename: isDetailResponse(resultData)
        ? resultData.original_filename
        : null,
      analyzed_at: resultData.analyzed_at,
      model_weights: resultData.model_weights,
      confidence_threshold: resultData.confidence_threshold,
      inference_time_ms: resultData.inference_time_ms,
      image_width: resultData.image_width,
      image_height: resultData.image_height,
      total_detections: resultData.total_detections,
      average_confidence_pct: avgConfidencePct,
      class_counts: resultData.class_counts,
      detections: resultData.detections,
      severity_status: resultData.severity_status,
      severity: resultData.severity ?? null,
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const idSlug = (resultData.inspection_id || resultData.upload_id).toLowerCase();
    link.href = url;
    link.download = `roadguard-analysis-${idSlug}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, [avgConfidencePct, resultData]);

  if (loading && !resultData) {
    return (
      <div className="mx-auto max-w-5xl space-y-6">
        <AnalysisSkeleton />
      </div>
    );
  }

  if (notFound) {
    return (
      <Card className="mx-auto max-w-2xl py-10 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-amber-500/40 bg-amber-500/15 text-amber-300">
          <ScanSearch className="h-6 w-6" aria-hidden="true" />
        </div>
        <h2 className="mt-4 text-base font-semibold text-[#f8fafc]">
          Analysis Result Not Found
        </h2>
        <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-[#94a3b8]">
          No saved inspection record matched{' '}
          <code className="rounded bg-[#12151b] px-1.5 py-0.5 font-mono text-[#f8fafc]">
            {requestedId || '—'}
          </code>
          .
        </p>
        <div className="mt-5 flex flex-wrap justify-center gap-2.5">
          <Link
            to="/inspect"
            className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-amber-400/60 bg-[#f59e0b] px-4 py-2 text-xs font-semibold text-[#0f1115] transition-colors hover:bg-[#fbbf24]"
          >
            <Camera className="h-4 w-4" aria-hidden="true" />
            Analyze Another Image
          </Link>
          <Link
            to="/history"
            className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-[#3d4659] bg-[#1d222b] px-3.5 py-2 text-xs font-medium text-[#f8fafc] transition-colors hover:bg-[#232935]"
          >
            <History className="h-4 w-4" aria-hidden="true" />
            View in History
          </Link>
        </div>
      </Card>
    );
  }

  if (error && !resultData) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-xl border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-100 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle
              className="mt-0.5 h-5 w-5 shrink-0 text-red-400"
              aria-hidden="true"
            />
            <div>
              <p className="font-semibold">Unable to load AI analysis results</p>
              <p className="mt-0.5 text-xs text-red-200/90">{error}</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button variant="secondary" onClick={handleRefresh} className="text-xs">
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry
            </Button>
            <Link
              to="/inspect"
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-amber-400/60 bg-[#f59e0b] px-3 py-2 text-xs font-semibold text-[#0f1115] hover:bg-[#fbbf24]"
            >
              New Inspection
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (emptyDatabase || !resultData) {
    return (
      <Card className="mx-auto max-w-2xl py-10 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-amber-500/40 bg-amber-500/15 text-amber-300">
          <ScanSearch className="h-6 w-6" aria-hidden="true" />
        </div>
        <h2 className="mt-4 text-base font-semibold text-[#f8fafc]">
          No Inspection Analysis Available Yet
        </h2>
        <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-[#94a3b8]">
          Upload and analyze a road surface image to view real YOLO detections, bounding-box confidence scores, and heuristic severity intelligence here.
        </p>
        <div className="mt-5 flex flex-wrap justify-center gap-2.5">
          <Link
            to="/inspect"
            className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-amber-400/60 bg-[#f59e0b] px-4 py-2 text-xs font-semibold text-[#0f1115] transition-colors hover:bg-[#fbbf24]"
          >
            <Camera className="h-4 w-4" aria-hidden="true" />
            Start New Inspection
          </Link>
          <Link
            to="/history"
            className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-[#3d4659] bg-[#1d222b] px-3.5 py-2 text-xs font-medium text-[#f8fafc] transition-colors hover:bg-[#232935]"
          >
            <History className="h-4 w-4" aria-hidden="true" />
            Browse History
          </Link>
        </div>
      </Card>
    );
  }

  const severityLevel = resultData.severity?.severity_level ?? null;
  const severityMeta = severityLevel
    ? BACKEND_SEVERITY_META[severityLevel]
    : null;
  const detailFilename = isDetailResponse(resultData)
    ? resultData.original_filename
    : null;
  const dataWarnings = isDetailResponse(resultData)
    ? resultData.data_warnings
    : [];

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      {/* Analysis Summary & Actions Header */}
      <Card>
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={sourceKind === 'latest_saved' ? 'info' : 'success'}>
                {sourceKind === 'latest_saved'
                  ? 'Latest Saved Inspection'
                  : sourceKind === 'route_id'
                    ? 'Persisted Inspection'
                    : 'Session Analysis (Unpersisted Legacy Upload)'}
              </Badge>

              {severityMeta && resultData.severity ? (
                <Badge tone={severityMeta.badgeTone}>
                  <severityMeta.Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>
                    {resultData.severity.severity_level} ·{' '}
                    {resultData.severity.risk_score.toFixed(1)}/100
                  </span>
                </Badge>
              ) : null}
            </div>

            <div className="flex items-start gap-2.5">
              <FileImage
                className="mt-0.5 h-5 w-5 shrink-0 text-amber-400"
                aria-hidden="true"
              />
              <h2
                className="break-all text-base font-semibold tracking-tight text-[#f8fafc] sm:text-lg"
                title={detailFilename ?? resultData.upload_id}
              >
                {detailFilename ?? `Upload ${resultData.upload_id}`}
              </h2>
            </div>

            <dl className="flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-[#94a3b8]">
              {activeInspectionId ? (
                <div className="flex items-center gap-1.5">
                  <dt>Inspection ID:</dt>
                  <dd className="font-mono font-semibold text-amber-300">
                    {activeInspectionId}
                  </dd>
                </div>
              ) : null}
              <div className="flex items-center gap-1.5">
                <dt>Upload ID:</dt>
                <dd className="font-mono text-[#cbd5e1]">{resultData.upload_id}</dd>
              </div>
              <div className="flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5 text-[#94a3b8]" aria-hidden="true" />
                <dt>Analyzed:</dt>
                <dd className="text-[#cbd5e1]">
                  <time dateTime={resultData.analyzed_at}>
                    {formatTimestamp(resultData.analyzed_at)}
                  </time>
                </dd>
              </div>
            </dl>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              onClick={handleRefresh}
              disabled={loading}
              className="text-xs"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              {loading ? 'Refreshing...' : 'Refresh'}
            </Button>

            {activeInspectionId ? (
              <Link
                to={`/history/${encodeURIComponent(activeInspectionId)}`}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#3d4659] bg-[#1d222b] px-3 py-2 text-xs font-medium text-[#f8fafc] transition-colors hover:bg-[#232935]"
              >
                <History className="h-3.5 w-3.5" aria-hidden="true" />
                View in History
              </Link>
            ) : null}

            <Button
              variant="secondary"
              onClick={handleDownloadJson}
              className="text-xs"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Download Result
            </Button>

            <Button
              variant="primary"
              onClick={() => navigate('/inspect')}
              className="text-xs"
            >
              <Camera className="h-3.5 w-3.5" aria-hidden="true" />
              Analyze Another Image
            </Button>
          </div>
        </div>

        {/* Key Analysis Telemetry Strip */}
        <dl className="mt-4 grid gap-3 rounded-lg border border-[#2b3240] bg-[#12151b] p-3.5 text-xs sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <dt className="flex items-center gap-1.5 text-[#94a3b8]">
              <Layers className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
              Total Detections
            </dt>
            <dd className="mt-1 font-mono text-base font-bold tabular-nums text-[#f8fafc]">
              {resultData.total_detections}
            </dd>
          </div>

          <div>
            <dt className="flex items-center gap-1.5 text-[#94a3b8]">
              <Gauge className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
              Average Confidence
            </dt>
            <dd className="mt-1 font-mono text-base font-bold tabular-nums text-[#f8fafc]">
              {avgConfidencePct !== null ? `${avgConfidencePct.toFixed(1)}%` : '—'}
            </dd>
          </div>

          <div>
            <dt className="text-[#94a3b8]">Highest Severity</dt>
            <dd className="mt-1 font-semibold text-[#f8fafc]">
              {resultData.severity
                ? `${resultData.severity.severity_level} (${resultData.severity.risk_score.toFixed(1)}/100)`
                : 'Not computed'}
            </dd>
          </div>

          <div>
            <dt className="flex items-center gap-1.5 text-[#94a3b8]">
              <Clock className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
              Inference Time
            </dt>
            <dd className="mt-1 font-mono text-base font-bold tabular-nums text-[#f8fafc]">
              {Number.isFinite(resultData.inference_time_ms)
                ? `${resultData.inference_time_ms.toFixed(1)} ms`
                : '—'}
            </dd>
          </div>
        </dl>
      </Card>

      {/* Non-blocking error notice if refresh failed while cached result was visible */}
      {error ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-red-500/40 bg-red-500/10 p-3.5 text-xs text-red-100"
        >
          <span>Refresh failed: {error}</span>
          <Button variant="secondary" onClick={handleRefresh} className="min-h-8 px-2.5 py-1 text-xs">
            Retry
          </Button>
        </div>
      ) : null}

      {/* Data Integrity Warnings if present */}
      {dataWarnings.length > 0 ? (
        <div
          role="status"
          className="flex items-start gap-3 rounded-xl border border-amber-500/35 bg-amber-500/10 p-4 text-xs text-amber-100"
        >
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
          <div>
            <p className="font-semibold text-amber-200">
              Data Integrity Notices ({dataWarnings.length})
            </p>
            <ul className="mt-1.5 list-disc space-y-1 pl-4 text-amber-100/90">
              {dataWarnings.map((w, idx) => (
                <li key={idx}>{w}</li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}

      {/* Full Detection Imagery, Severity Card, Class Breakdown & Bounding Boxes */}
      <InspectionAnalysisPanel
        result={resultData}
        onReanalyze={(opts) => {
          void handleReanalyze(opts);
        }}
        isReanalyzing={isReanalyzing}
        reanalyzeError={reanalyzeError}
        headerTitle="Detection Imagery & Bounding Box Breakdown"
        headerSubtitle={`Model: ${resultData.model_weights} · Analyzed ${formatTimestamp(resultData.analyzed_at)}`}
      />
    </div>
  );
}
