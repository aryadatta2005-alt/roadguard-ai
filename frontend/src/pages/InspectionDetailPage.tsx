import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  Calendar,
  FileImage,
  History,
  Info,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { InspectionAnalysisPanel } from '../components/inspection/InspectionAnalysisPanel';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { ApiError } from '../services/apiClient';
import {
  deleteInspection,
  getInspectionDetail,
} from '../services/inspectionService';
import type { InspectionDetailResponse } from '../types/inspection';
import { formatTimestamp } from '../utils/formatters';
import { BACKEND_SEVERITY_META } from '../utils/severityMeta';

function DetailSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading inspection detail">
      <Card className="animate-pulse space-y-4">
        <div className="h-5 w-48 rounded bg-[#1d222b]" />
        <div className="grid gap-3 sm:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-14 rounded-lg bg-[#12151b]" />
          ))}
        </div>
        <div className="h-72 rounded-xl bg-[#12151b]" />
      </Card>
    </div>
  );
}

export function InspectionDetailPage() {
  const { inspectionId = '' } = useParams<{ inspectionId: string }>();
  const navigate = useNavigate();

  const [detail, setDetail] = useState<InspectionDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const loadDetail = useCallback(() => {
    setRetryTick((t) => t + 1);
  }, []);

  useEffect(() => {
    const trimmedId = inspectionId.trim();
    if (!trimmedId) {
      setNotFound(true);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setNotFound(false);

    getInspectionDetail(trimmedId, controller.signal)
      .then((response) => {
        setDetail(response);
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        if (err instanceof ApiError && err.status === 404) {
          setNotFound(true);
          setDetail(null);
          return;
        }
        setError(
          err instanceof ApiError
            ? err.message
            : 'Unable to load inspection details from the backend.'
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [inspectionId, retryTick]);

  const handleBackToHistory = useCallback(() => {
    if (window.history.length > 1) {
      navigate(-1);
    } else {
      navigate('/history');
    }
  }, [navigate]);

  const handleConfirmDelete = useCallback(async () => {
    if (!detail || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteInspection(detail.inspection_id);
      navigate('/history', {
        replace: true,
        state: {
          deletedMessage: `Inspection ${detail.inspection_id} (${detail.original_filename}) was deleted.`,
        },
      });
    } catch (err: unknown) {
      setDeleteError(
        err instanceof ApiError
          ? err.message
          : 'Failed to delete inspection record. Please try again.'
      );
      setDeleting(false);
    }
  }, [deleting, detail, navigate]);

  if (loading) {
    return (
      <div className="mx-auto max-w-5xl space-y-6">
        <div className="flex items-center justify-between">
          <Link
            to="/history"
            className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-[#3d4659] bg-[#1d222b] px-3.5 py-2 text-xs font-medium text-[#f8fafc] hover:bg-[#232935]"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to History
          </Link>
        </div>
        <DetailSkeleton />
      </div>
    );
  }

  if (notFound) {
    return (
      <Card className="mx-auto max-w-2xl py-10 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-amber-500/40 bg-amber-500/15 text-amber-300">
          <History className="h-6 w-6" aria-hidden="true" />
        </div>
        <h2 className="mt-4 text-base font-semibold text-[#f8fafc]">
          Inspection Not Found
        </h2>
        <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-[#94a3b8]">
          No saved inspection record matched{' '}
          <code className="rounded bg-[#12151b] px-1.5 py-0.5 font-mono text-[#f8fafc]">
            {inspectionId || '—'}
          </code>
          . It may have never been persisted or the URL identifier may be incorrect.
        </p>
        <div className="mt-5 flex justify-center">
          <Link
            to="/history"
            className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-amber-400/60 bg-[#f59e0b] px-4 py-2 text-sm font-semibold text-[#0f1115] transition-colors hover:bg-[#fbbf24]"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back to History
          </Link>
        </div>
      </Card>
    );
  }

  if (error || !detail) {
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
              <p className="font-semibold">Unable to load inspection detail</p>
              <p className="mt-0.5 text-xs text-red-200/90">
                {error || 'Unexpected error loading persisted inspection.'}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button variant="secondary" onClick={loadDetail} className="text-xs">
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry
            </Button>
            <Link
              to="/history"
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#3d4659] bg-[#1d222b] px-3 py-2 text-xs font-medium text-[#f8fafc] hover:bg-[#232935]"
            >
              Back to History
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const severityMeta = BACKEND_SEVERITY_META[detail.severity_level];

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      {/* Inspection Header Card */}
      <Card>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                onClick={handleBackToHistory}
                className="min-h-8 px-3 py-1 text-xs"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                Back to History
              </Button>

              <Link
                to={`/results/${encodeURIComponent(detail.inspection_id)}`}
                className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-1 text-xs font-medium text-amber-200 transition-colors hover:bg-amber-500/25"
              >
                Open in Analysis Results
              </Link>

              <Button
                variant="danger"
                onClick={() => {
                  setDeleteError(null);
                  setConfirmOpen(true);
                }}
                className="min-h-8 px-3 py-1 text-xs"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                Delete Inspection
              </Button>

              {severityMeta ? (
                <Badge tone={severityMeta.badgeTone}>
                  <severityMeta.Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>
                    {detail.severity_level} · {detail.risk_score.toFixed(1)}/100
                  </span>
                </Badge>
              ) : null}
            </div>

            <div className="flex items-start gap-2.5 pt-1">
              <FileImage
                className="mt-0.5 h-5 w-5 shrink-0 text-amber-400"
                aria-hidden="true"
              />
              <h2
                className="break-all text-base font-semibold tracking-tight text-[#f8fafc] sm:text-lg"
                title={detail.original_filename}
              >
                {detail.original_filename}
              </h2>
            </div>

            <dl className="flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-[#94a3b8]">
              <div className="flex items-center gap-1.5">
                <dt>Inspection ID:</dt>
                <dd className="font-mono font-medium text-amber-300">
                  {detail.inspection_id}
                </dd>
              </div>
              <div className="flex items-center gap-1.5">
                <dt>Upload ID:</dt>
                <dd className="font-mono font-medium text-[#cbd5e1]">
                  {detail.upload_id}
                </dd>
              </div>
              <div className="flex items-center gap-1.5">
                <Calendar className="h-3.5 w-3.5 text-[#94a3b8]" aria-hidden="true" />
                <dt>Analyzed:</dt>
                <dd className="text-[#cbd5e1]">
                  <time dateTime={detail.analyzed_at}>
                    {formatTimestamp(detail.analyzed_at)}
                  </time>
                </dd>
              </div>
              {detail.uploaded_at ? (
                <div className="flex items-center gap-1.5">
                  <dt>Uploaded:</dt>
                  <dd className="text-[#cbd5e1]">
                    <time dateTime={detail.uploaded_at}>
                      {formatTimestamp(detail.uploaded_at)}
                    </time>
                  </dd>
                </div>
              ) : null}
            </dl>
          </div>
        </div>
      </Card>

      {/* Unobtrusive Data Integrity Warnings */}
      {detail.data_warnings.length > 0 ? (
        <div
          role="status"
          className="flex items-start gap-3 rounded-xl border border-amber-500/35 bg-amber-500/10 p-4 text-xs text-amber-100"
        >
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
          <div>
            <p className="font-semibold text-amber-200">
              Data Integrity Notices ({detail.data_warnings.length})
            </p>
            <ul className="mt-1.5 list-disc space-y-1 pl-4 text-amber-100/90">
              {detail.data_warnings.map((warning, idx) => (
                <li key={idx}>{warning}</li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}

      {/* Reused Analysis, Imagery, Severity & Detections Panel */}
      <InspectionAnalysisPanel
        result={detail}
        headerTitle="Stored Imagery & Telemetry"
        headerSubtitle={`Persisted inspection ${detail.inspection_id} · ${formatTimestamp(detail.analyzed_at)}`}
      />

      <ConfirmDialog
        open={confirmOpen}
        title="Delete photo inspection?"
        description={`This permanently removes inspection ${detail.inspection_id} (${detail.original_filename}) and cleans up its unreferenced image files from storage.`}
        confirmLabel="Delete Inspection"
        busy={deleting}
        errorMessage={deleteError}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => {
          if (!deleting) setConfirmOpen(false);
        }}
      />
    </div>
  );
}
