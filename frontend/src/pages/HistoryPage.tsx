import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ChevronRight,
  FilterX,
  History,
  RefreshCw,
  SearchX,
  Trash2,
  X,
} from 'lucide-react';
import { HistoryFiltersBar } from '../components/history/HistoryFiltersBar';
import { HistoryPagination } from '../components/history/HistoryPagination';
import { InspectionThumbnail } from '../components/history/InspectionThumbnail';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { ApiError } from '../services/apiClient';
import {
  deleteInspection,
  listInspectionHistory,
} from '../services/inspectionService';
import type {
  BackendSeverityLevel,
  InspectionHistoryItem,
  InspectionHistoryListResponse,
  SortByField,
  SortOrder,
} from '../types/inspection';
import { formatTimestamp } from '../utils/formatters';
import { BACKEND_SEVERITY_META } from '../utils/severityMeta';

const VALID_SEVERITIES = new Set<BackendSeverityLevel>([
  'LOW',
  'MEDIUM',
  'HIGH',
  'CRITICAL',
]);
const VALID_SORT_FIELDS = new Set<SortByField>([
  'analyzed_at',
  'risk_score',
  'severity_level',
  'total_detections',
]);
const VALID_PAGE_SIZES = new Set<number>([10, 20, 50]);

function parsePositiveInt(raw: string | null, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= 1 ? parsed : fallback;
}

function parseSeverityParam(raw: string | null): BackendSeverityLevel | '' {
  if (!raw) return '';
  const upper = raw.trim().toUpperCase() as BackendSeverityLevel;
  return VALID_SEVERITIES.has(upper) ? upper : '';
}

function parseSortByParam(raw: string | null): SortByField {
  if (!raw) return 'analyzed_at';
  return VALID_SORT_FIELDS.has(raw as SortByField)
    ? (raw as SortByField)
    : 'analyzed_at';
}

function parseSortOrderParam(raw: string | null): SortOrder {
  return raw === 'asc' ? 'asc' : 'desc';
}

function formatRiskScore(score: number | null | undefined): string {
  if (score === null || score === undefined || !Number.isFinite(score)) {
    return '—';
  }
  return score.toFixed(1);
}

function HistorySkeletonList() {
  return (
    <Card className="space-y-3" aria-busy="true" aria-label="Loading inspection history">
      {Array.from({ length: 5 }).map((_, idx) => (
        <div
          key={idx}
          className="flex animate-pulse items-center justify-between gap-4 rounded-lg border border-[#2b3240] bg-[#12151b] p-3.5"
        >
          <div className="flex items-center gap-3">
            <div className="h-12 w-16 rounded-lg bg-[#1d222b]" />
            <div className="space-y-2">
              <div className="h-3.5 w-40 rounded bg-[#1d222b]" />
              <div className="h-3 w-28 rounded bg-[#1d222b]" />
            </div>
          </div>
          <div className="hidden items-center gap-4 sm:flex">
            <div className="h-5 w-16 rounded bg-[#1d222b]" />
            <div className="h-6 w-20 rounded bg-[#1d222b]" />
          </div>
        </div>
      ))}
    </Card>
  );
}

function SeverityBadge({ level }: { level: BackendSeverityLevel }) {
  const meta = BACKEND_SEVERITY_META[level];
  if (!meta) {
    return <Badge tone="neutral">{level || 'Unknown'}</Badge>;
  }
  const Icon = meta.Icon;
  return (
    <Badge tone={meta.badgeTone}>
      <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span>{level}</span>
    </Badge>
  );
}

export function HistoryPage() {
  const tableCaptionId = useId();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();

  const page = parsePositiveInt(searchParams.get('page'), 1);
  const rawPageSize = parsePositiveInt(searchParams.get('page_size'), 20);
  const pageSize = VALID_PAGE_SIZES.has(rawPageSize) ? rawPageSize : 20;
  const searchQuery = searchParams.get('search') ?? '';
  const severity = parseSeverityParam(searchParams.get('severity'));
  const startDate = searchParams.get('start_date') ?? '';
  const endDate = searchParams.get('end_date') ?? '';
  const sortBy = parseSortByParam(searchParams.get('sort_by'));
  const sortOrder = parseSortOrderParam(searchParams.get('sort_order'));

  const initialNotice =
    (location.state as { deletedMessage?: string } | null)?.deletedMessage ?? null;

  const [searchDraft, setSearchDraft] = useState(searchQuery);
  const [data, setData] = useState<InspectionHistoryListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [actionNotice, setActionNotice] = useState<string | null>(initialNotice);
  const [deleteTarget, setDeleteTarget] = useState<InspectionHistoryItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const requestSeqRef = useRef(0);

  // Sync draft when URL search param changes externally (e.g. Clear All or Back navigation)
  useEffect(() => {
    setSearchDraft(searchQuery);
  }, [searchQuery]);

  const dateRangeError = useMemo(() => {
    if (startDate && endDate && startDate > endDate) {
      return 'Start date cannot be later than end date.';
    }
    return null;
  }, [startDate, endDate]);

  const updateParams = useCallback(
    (
      updater: (next: URLSearchParams) => void,
      options: { resetPage?: boolean } = {}
    ) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          updater(next);
          if (options.resetPage) {
            next.set('page', '1');
          }
          return next;
        },
        { replace: true }
      );
    },
    [setSearchParams]
  );

  // Debounce search input -> URL search param (resetting page to 1)
  useEffect(() => {
    const trimmedDraft = searchDraft.trim();
    const trimmedActive = searchQuery.trim();
    if (trimmedDraft === trimmedActive) {
      return;
    }

    const timer = window.setTimeout(() => {
      updateParams(
        (next) => {
          if (trimmedDraft.length > 0) {
            next.set('search', trimmedDraft);
          } else {
            next.delete('search');
          }
        },
        { resetPage: true }
      );
    }, 300);

    return () => window.clearTimeout(timer);
  }, [searchDraft, searchQuery, updateParams]);

  // Fetch backend history whenever active query params change (unless date range is invalid)
  useEffect(() => {
    if (dateRangeError) {
      return;
    }

    const seq = ++requestSeqRef.current;
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    listInspectionHistory(
      {
        page,
        page_size: pageSize,
        search: searchQuery || undefined,
        severity: severity || undefined,
        start_date: startDate || undefined,
        end_date: endDate || undefined,
        sort_by: sortBy,
        sort_order: sortOrder,
      },
      controller.signal
    )
      .then((response) => {
        if (seq !== requestSeqRef.current) return;
        setData(response);
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        if (seq !== requestSeqRef.current) return;
        const message =
          err instanceof ApiError
            ? err.message
            : 'Unable to load inspection history from the backend.';
        setError(message);
      })
      .finally(() => {
        if (seq === requestSeqRef.current) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [
    page,
    pageSize,
    searchQuery,
    severity,
    startDate,
    endDate,
    sortBy,
    sortOrder,
    dateRangeError,
    refreshTick,
  ]);

  const activeFilterCount =
    (searchQuery.trim() ? 1 : 0) +
    (severity ? 1 : 0) +
    (startDate ? 1 : 0) +
    (endDate ? 1 : 0);

  const hasCustomSort = sortBy !== 'analyzed_at' || sortOrder !== 'desc';

  const handleClearAll = useCallback(() => {
    setSearchDraft('');
    setSearchParams(new URLSearchParams(), { replace: true });
  }, [setSearchParams]);

  const handleRefresh = useCallback(() => {
    setRefreshTick((t) => t + 1);
  }, []);

  const handleConfirmDelete = useCallback(async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteInspection(deleteTarget.inspection_id);
      const removedId = deleteTarget.inspection_id;
      const removedName = deleteTarget.original_filename;
      setDeleteTarget(null);
      setActionNotice(`Inspection ${removedId} (${removedName}) deleted.`);

      if ((data?.items.length ?? 0) <= 1 && page > 1) {
        updateParams((next) => next.set('page', String(page - 1)));
      } else {
        setRefreshTick((t) => t + 1);
      }
    } catch (err: unknown) {
      setDeleteError(
        err instanceof ApiError
          ? err.message
          : 'Unable to delete inspection record. Please try again.'
      );
    } finally {
      setDeleting(false);
    }
  }, [data?.items.length, deleteTarget, deleting, page, updateParams]);

  const items: InspectionHistoryItem[] = data?.items ?? [];

  return (
    <div className="space-y-5">
      {actionNotice ? (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-100"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
            <span>{actionNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionNotice(null)}
            aria-label="Dismiss notification"
            className="text-emerald-200 hover:text-white"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      ) : null}
      {/* Header */}
      <Card>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-amber-500/40 bg-amber-500/15 text-amber-300">
              <History className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 className="text-base font-semibold tracking-tight text-[#f8fafc]">
                  Inspection History
                </h2>
                {data !== null && !error ? (
                  <Badge tone="neutral" className="tabular-nums">
                    {data.total} {data.total === 1 ? 'Inspection' : 'Inspections'}
                  </Badge>
                ) : null}
              </div>
              <p className="mt-0.5 text-xs leading-relaxed text-[#94a3b8]">
                Saved road inspections, YOLO defect counts, and historical heuristic severity assessments.
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2.5">
            <Button
              variant="secondary"
              onClick={handleRefresh}
              disabled={loading || Boolean(dateRangeError)}
              className="text-xs"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              {loading ? 'Refreshing...' : 'Refresh'}
            </Button>
          </div>
        </div>
      </Card>

      {/* Filter & Search Toolbar */}
      <HistoryFiltersBar
        searchInput={searchDraft}
        onSearchChange={setSearchDraft}
        severity={severity}
        onSeverityChange={(value) =>
          updateParams(
            (next) => {
              if (value) next.set('severity', value);
              else next.delete('severity');
            },
            { resetPage: true }
          )
        }
        startDate={startDate}
        onStartDateChange={(value) =>
          updateParams(
            (next) => {
              if (value) next.set('start_date', value);
              else next.delete('start_date');
            },
            { resetPage: true }
          )
        }
        endDate={endDate}
        onEndDateChange={(value) =>
          updateParams(
            (next) => {
              if (value) next.set('end_date', value);
              else next.delete('end_date');
            },
            { resetPage: true }
          )
        }
        dateRangeError={dateRangeError}
        onClearDates={() =>
          updateParams(
            (next) => {
              next.delete('start_date');
              next.delete('end_date');
            },
            { resetPage: true }
          )
        }
        sortBy={sortBy}
        onSortByChange={(value) =>
          updateParams((next) => next.set('sort_by', value), { resetPage: true })
        }
        sortOrder={sortOrder}
        onToggleSortOrder={() =>
          updateParams(
            (next) => next.set('sort_order', sortOrder === 'desc' ? 'asc' : 'desc'),
            { resetPage: true }
          )
        }
        activeFilterCount={activeFilterCount}
        hasCustomSort={hasCustomSort}
        onClearAll={handleClearAll}
      />

      {/* API Error Banner */}
      {error ? (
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
              <p className="font-semibold">Failed to load inspection history</p>
              <p className="mt-0.5 text-xs text-red-200/90">{error}</p>
            </div>
          </div>
          <Button variant="secondary" onClick={handleRefresh} className="shrink-0 text-xs">
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Retry
          </Button>
        </div>
      ) : null}

      {/* Initial Loading Skeleton */}
      {loading && data === null && !error ? <HistorySkeletonList /> : null}

      {/* Empty Database vs Filtered No Results */}
      {!loading && !error && data !== null && items.length === 0 ? (
        activeFilterCount === 0 && page === 1 ? (
          <Card className="py-10 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-amber-500/40 bg-amber-500/15 text-amber-300">
              <History className="h-6 w-6" aria-hidden="true" />
            </div>
            <h3 className="mt-4 text-base font-semibold text-[#f8fafc]">
              No saved inspections yet
            </h3>
            <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-[#94a3b8]">
              Upload and analyze a road surface image to record detections, risk scores, and maintenance recommendations in your history log.
            </p>
            <div className="mt-5 flex justify-center">
              <Link
                to="/inspect"
                className="inline-flex min-h-9 items-center justify-center gap-2 rounded-lg border border-amber-400/60 bg-[#f59e0b] px-4 py-2 text-sm font-semibold text-[#0f1115] transition-colors hover:bg-[#fbbf24]"
              >
                <Camera className="h-4 w-4" aria-hidden="true" />
                Start New Inspection
              </Link>
            </div>
          </Card>
        ) : (
          <Card className="py-10 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-[#3d4659] bg-[#1d222b] text-[#94a3b8]">
              <SearchX className="h-6 w-6" aria-hidden="true" />
            </div>
            <h3 className="mt-4 text-base font-semibold text-[#f8fafc]">
              No inspections match your filters
            </h3>
            <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-[#94a3b8]">
              {data.total > 0
                ? 'This page has no records. Return to page 1 or adjust your search and filter criteria.'
                : 'Try clearing or broadening your search term, severity level, or date range.'}
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2.5">
              {page > 1 && data.total > 0 ? (
                <Button
                  variant="secondary"
                  onClick={() => updateParams((next) => next.set('page', '1'))}
                  className="text-xs"
                >
                  Go to Page 1
                </Button>
              ) : null}
              {activeFilterCount > 0 ? (
                <Button variant="primary" onClick={handleClearAll} className="text-xs">
                  <FilterX className="h-4 w-4" aria-hidden="true" />
                  Clear All Filters
                </Button>
              ) : null}
            </div>
          </Card>
        )
      ) : null}

      {/* Data Table (md+) and Card Stack (< md) */}
      {!error && items.length > 0 ? (
        <>
          <div className={loading ? 'opacity-65 transition-opacity' : undefined}>
            {/* Desktop & Tablet Semantic Table */}
            <div
              tabIndex={0}
              role="region"
              aria-labelledby={tableCaptionId}
              className="hidden overflow-x-auto rounded-xl border border-[#2b3240] bg-[#161a21] md:block"
            >
              <table className="w-full min-w-[46rem] border-collapse text-left text-xs lg:text-sm">
                <caption id={tableCaptionId} className="sr-only">
                  Persisted road inspection history records
                </caption>
                <thead>
                  <tr className="border-b border-[#2b3240] bg-[#12151b] text-[11px] font-semibold uppercase tracking-wider text-[#94a3b8]">
                    <th scope="col" className="px-4 py-3">
                      Preview
                    </th>
                    <th scope="col" className="px-4 py-3">
                      File &amp; IDs
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Analyzed
                    </th>
                    <th scope="col" className="px-4 py-3 text-right">
                      Detections
                    </th>
                    <th scope="col" className="px-4 py-3 text-right">
                      Risk Score
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Severity
                    </th>
                    <th scope="col" className="hidden px-4 py-3 lg:table-cell">
                      Model
                    </th>
                    <th scope="col" className="px-4 py-3 text-right">
                      Action
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#2b3240]/70">
                  {items.map((item) => {
                    const detailHref = `/history/${encodeURIComponent(item.inspection_id)}`;
                    return (
                      <tr
                        key={item.inspection_id}
                        className="transition-colors hover:bg-[#1d222b]/75"
                      >
                        <td className="px-4 py-3">
                          <InspectionThumbnail
                            src={item.original_image_url}
                            alt={`Original road image for ${item.original_filename}`}
                          />
                        </td>
                        <th scope="row" className="max-w-[16rem] px-4 py-3 font-normal">
                          <div
                            className="truncate font-medium text-[#f8fafc]"
                            title={item.original_filename}
                          >
                            {item.original_filename}
                          </div>
                          <div className="mt-0.5 truncate font-mono text-[11px] text-amber-300/90">
                            {item.inspection_id}
                          </div>
                          <div className="truncate font-mono text-[11px] text-[#94a3b8]">
                            {item.upload_id}
                          </div>
                        </th>
                        <td className="whitespace-nowrap px-4 py-3 text-xs text-[#cbd5e1]">
                          <time dateTime={item.analyzed_at}>
                            {formatTimestamp(item.analyzed_at)}
                          </time>
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-medium tabular-nums text-[#f8fafc]">
                          {item.total_detections}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-[#f8fafc]">
                          <span className="font-semibold">
                            {formatRiskScore(item.risk_score)}
                          </span>
                          <span className="text-xs text-[#94a3b8]"> / 100</span>
                        </td>
                        <td className="px-4 py-3">
                          <SeverityBadge level={item.severity_level} />
                        </td>
                        <td className="hidden max-w-[10rem] truncate px-4 py-3 font-mono text-xs text-[#94a3b8] lg:table-cell">
                          {item.model_name}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center justify-end gap-2">
                            <Link
                              to={detailHref}
                              className="inline-flex min-h-9 items-center justify-center gap-1 rounded-lg border border-[#3d4659] bg-[#1d222b] px-3 py-1.5 text-xs font-medium text-[#f8fafc] transition-colors hover:bg-[#232935]"
                            >
                              <span>View Details</span>
                              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                            </Link>
                            <button
                              type="button"
                              onClick={() => {
                                setDeleteError(null);
                                setDeleteTarget(item);
                              }}
                              aria-label={`Delete inspection ${item.inspection_id}`}
                              className="inline-flex min-h-9 items-center justify-center rounded-lg border border-red-500/35 bg-red-500/10 px-2.5 py-1.5 text-xs font-medium text-red-300 transition-colors hover:bg-red-500/20"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Card Layout (< md) */}
            <ul className="space-y-3 md:hidden" aria-label="Inspection history list">
              {items.map((item) => {
                const detailHref = `/history/${encodeURIComponent(item.inspection_id)}`;
                return (
                  <li
                    key={item.inspection_id}
                    className="rounded-xl border border-[#2b3240] bg-[#161a21] p-4"
                  >
                    <div className="flex items-start gap-3">
                      <InspectionThumbnail
                        src={item.original_image_url}
                        alt={`Original road image for ${item.original_filename}`}
                        className="h-14 w-20"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2">
                          <h3
                            className="truncate text-sm font-semibold text-[#f8fafc]"
                            title={item.original_filename}
                          >
                            {item.original_filename}
                          </h3>
                          <SeverityBadge level={item.severity_level} />
                        </div>
                        <p className="mt-1 truncate font-mono text-[11px] text-amber-300/90">
                          {item.inspection_id}
                        </p>
                        <p className="mt-0.5 text-xs text-[#94a3b8]">
                          <time dateTime={item.analyzed_at}>
                            {formatTimestamp(item.analyzed_at)}
                          </time>
                        </p>
                      </div>
                    </div>

                    <dl className="mt-3 grid grid-cols-3 gap-2 rounded-lg border border-[#2b3240] bg-[#12151b] p-2.5 text-xs">
                      <div>
                        <dt className="text-[11px] text-[#94a3b8]">Risk Score</dt>
                        <dd className="mt-0.5 font-mono font-semibold tabular-nums text-[#f8fafc]">
                          {formatRiskScore(item.risk_score)}
                          <span className="text-[10px] font-normal text-[#94a3b8]">
                            /100
                          </span>
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[11px] text-[#94a3b8]">Detections</dt>
                        <dd className="mt-0.5 font-mono font-semibold tabular-nums text-[#f8fafc]">
                          {item.total_detections}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[11px] text-[#94a3b8]">Model</dt>
                        <dd className="mt-0.5 truncate font-mono text-[11px] text-[#cbd5e1]">
                          {item.model_name}
                        </dd>
                      </div>
                    </dl>

                    <div className="mt-3 flex items-center gap-2">
                      <Link
                        to={detailHref}
                        className="inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#3d4659] bg-[#1d222b] px-3 py-2 text-xs font-medium text-[#f8fafc] transition-colors hover:bg-[#232935]"
                      >
                        <span>View Inspection Details</span>
                        <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </Link>
                      <button
                        type="button"
                        onClick={() => {
                          setDeleteError(null);
                          setDeleteTarget(item);
                        }}
                        aria-label={`Delete inspection ${item.inspection_id}`}
                        className="inline-flex min-h-10 items-center justify-center rounded-lg border border-red-500/35 bg-red-500/10 px-3 py-2 text-xs font-medium text-red-300 transition-colors hover:bg-red-500/20"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>

          {/* Pagination */}
          {data ? (
            <HistoryPagination
              page={data.page}
              pageSize={data.page_size}
              total={data.total}
              totalPages={data.total_pages}
              hasPrevious={data.has_previous}
              hasNext={data.has_next}
              loading={loading}
              onPageChange={(nextPage) =>
                updateParams((next) => next.set('page', String(nextPage)))
              }
              onPageSizeChange={(nextSize) =>
                updateParams(
                  (next) => next.set('page_size', String(nextSize)),
                  { resetPage: true }
                )
              }
            />
          ) : null}
        </>
      ) : null}

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete photo inspection?"
        description={
          deleteTarget
            ? `This permanently deletes inspection ${deleteTarget.inspection_id} (${deleteTarget.original_filename}) and removes unreferenced image files.`
            : ''
        }
        confirmLabel="Delete Inspection"
        busy={deleting}
        errorMessage={deleteError}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => {
          if (!deleting) setDeleteTarget(null);
        }}
      />
    </div>
  );
}
