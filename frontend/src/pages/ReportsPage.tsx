import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  Camera,
  ChevronRight,
  ClipboardCheck,
  Download,
  ExternalLink,
  FileBarChart2,
  FilterX,
  Gauge,
  Info,
  Layers,
  MapPin,
  Radar,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { KpiCard } from '../components/dashboard/KpiCard';
import { InspectionThumbnail } from '../components/history/InspectionThumbnail';
import { MapFiltersBar } from '../components/map/MapFiltersBar';
import { ReportCharts } from '../components/reports/ReportCharts';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card, CardHeader } from '../components/ui/Card';
import { ApiError } from '../services/apiClient';
import { listDriveHazardEvents } from '../services/driveService';
import { listInspectionHistory } from '../services/inspectionService';
import type { DriveHazardEventResponse } from '../types/drive';
import type {
  BackendDamageClassName,
  InspectionHistoryItem,
} from '../types/inspection';
import { buildGoogleMapsUrl, formatCoordinate } from '../utils/driveGps';
import { formatTimestamp } from '../utils/formatters';
import {
  DAMAGE_CLASS_LABELS,
  type DataSourceFilter,
  filterDriveEvents,
  filterInspections,
  getDamageClassSummary,
  hasValidCoordinates,
  hasValidDriveCoordinates,
  type UnifiedSeverityFilter,
} from '../utils/geoUtils';
import {
  buildCsvFilename,
  buildSortedUnifiedReportRows,
  buildUnifiedReportSummary,
  computeRecordAvgConfidence,
  generateUnifiedReportCsv,
} from '../utils/reportAnalytics';
import { BACKEND_SEVERITY_META } from '../utils/severityMeta';

const MAX_REPORT_PAGES = 5;
const REPORT_PAGE_SIZE = 100;
const MAX_DRIVE_REPORT_FETCH = 500;

function ReportsSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading road damage reports">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        {Array.from({ length: 5 }).map((_, i) => (
          <Card key={i} className="animate-pulse space-y-3 p-4">
            <div className="h-3 w-24 rounded bg-[#1d222b]" />
            <div className="h-7 w-16 rounded bg-[#1d222b]" />
            <div className="h-3 w-32 rounded bg-[#1d222b]" />
          </Card>
        ))}
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="animate-pulse p-5">
          <div className="h-64 rounded-lg bg-[#12151b]" />
        </Card>
        <Card className="animate-pulse p-5">
          <div className="h-64 rounded-lg bg-[#12151b]" />
        </Card>
      </div>
    </div>
  );
}

export function ReportsPage() {
  const categoryCaptionId = useId();
  const recordsCaptionId = useId();

  const [sourceFilter, setSourceFilter] = useState<DataSourceFilter>('all');
  const [severity, setSeverity] = useState<UnifiedSeverityFilter>('');
  const [damageType, setDamageType] = useState<BackendDamageClassName | ''>('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [refreshTick, setRefreshTick] = useState(0);

  const [inspections, setInspections] = useState<InspectionHistoryItem[]>([]);
  const [driveEvents, setDriveEvents] = useState<DriveHazardEventResponse[]>([]);
  const [inspectionTotal, setInspectionTotal] = useState<number | null>(null);
  const [driveTotal, setDriveTotal] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const requestSeqRef = useRef(0);

  const dateRangeError = useMemo(() => {
    if (startDate && endDate && startDate > endDate) {
      return 'Start date cannot be later than end date.';
    }
    return null;
  }, [startDate, endDate]);

  // 1. Load persisted inspections and confirmed Drive Mode hazards in parallel
  useEffect(() => {
    if (dateRangeError) return;

    const seq = ++requestSeqRef.current;
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    async function fetchAllSources() {
      const fetchInspections = async () => {
        const collected: InspectionHistoryItem[] = [];
        let page = 1;
        let total = 0;

        while (page <= MAX_REPORT_PAGES) {
          const res = await listInspectionHistory(
            {
              page,
              page_size: REPORT_PAGE_SIZE,
              start_date: startDate || undefined,
              end_date: endDate || undefined,
              sort_by: 'analyzed_at',
              sort_order: 'desc',
            },
            controller.signal
          );
          collected.push(...res.items);
          total = res.total;
          if (!res.has_next) break;
          page += 1;
        }
        return { collected, total };
      };

      const [inspRes, driveRes] = await Promise.all([
        fetchInspections(),
        listDriveHazardEvents(
          {
            startDate: startDate || undefined,
            endDate: endDate || undefined,
            limit: MAX_DRIVE_REPORT_FETCH,
          },
          controller.signal
        ),
      ]);

      return { inspRes, driveRes };
    }

    fetchAllSources()
      .then(({ inspRes, driveRes }) => {
        if (seq !== requestSeqRef.current) return;
        setInspections(inspRes.collected);
        setInspectionTotal(inspRes.total);
        setDriveEvents(driveRes.items);
        setDriveTotal(driveRes.total);
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (seq !== requestSeqRef.current) return;
        setError(
          err instanceof ApiError
            ? err.message
            : 'Unable to load inspection and Drive Mode report data from the backend.'
        );
      })
      .finally(() => {
        if (seq === requestSeqRef.current) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [startDate, endDate, dateRangeError, refreshTick]);

  const filteredInspections = useMemo(
    () =>
      filterInspections(inspections, {
        severity,
        damageType,
        startDate,
        endDate,
      }),
    [damageType, endDate, inspections, severity, startDate]
  );

  const filteredDriveEvents = useMemo(
    () =>
      filterDriveEvents(driveEvents, {
        severity,
        damageType,
        startDate,
        endDate,
      }),
    [damageType, driveEvents, endDate, severity, startDate]
  );

  const summary = useMemo(
    () =>
      buildUnifiedReportSummary({
        inspections: filteredInspections,
        driveEvents: filteredDriveEvents,
        detailsById: {},
        sourceFilter,
        confidenceState: {
          loading: false,
          skippedDueToLimit: false,
          limit: MAX_REPORT_PAGES * REPORT_PAGE_SIZE,
        },
      }),
    [filteredDriveEvents, filteredInspections, sourceFilter]
  );

  const unifiedRows = useMemo(
    () =>
      buildSortedUnifiedReportRows({
        inspections: filteredInspections,
        driveEvents: filteredDriveEvents,
        sourceFilter,
      }),
    [filteredDriveEvents, filteredInspections, sourceFilter]
  );

  const activeFilterCount =
    (sourceFilter !== 'all' ? 1 : 0) +
    (severity ? 1 : 0) +
    (damageType ? 1 : 0) +
    (startDate ? 1 : 0) +
    (endDate ? 1 : 0);

  const handleResetFilters = useCallback(() => {
    setSourceFilter('all');
    setSeverity('');
    setDamageType('');
    setStartDate('');
    setEndDate('');
  }, []);

  const handleRefresh = useCallback(() => {
    setRefreshTick((t) => t + 1);
  }, []);

  const handleExportCsv = useCallback(() => {
    if (unifiedRows.length === 0) return;
    const csvContent = generateUnifiedReportCsv(unifiedRows, {});
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = buildCsvFilename({
      sourceFilter,
      severity,
      damageType,
      startDate,
      endDate,
    });
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, [damageType, endDate, severity, sourceFilter, startDate, unifiedRows]);

  const loadedCountsReady = inspectionTotal !== null && driveTotal !== null;
  const isTruncated =
    (inspectionTotal !== null && inspectionTotal > MAX_REPORT_PAGES * REPORT_PAGE_SIZE) ||
    (driveTotal !== null && driveTotal > MAX_DRIVE_REPORT_FETCH);

  return (
    <div className="space-y-6">
      {/* Header & Actions */}
      <Card>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-amber-500/40 bg-amber-500/15 text-amber-300">
              <FileBarChart2 className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold tracking-tight text-[#f8fafc]">
                  Unified Road Damage Reports &amp; Analytics
                </h2>
                {loadedCountsReady && !error ? (
                  <>
                    <Badge tone="neutral" className="tabular-nums">
                      {summary.totalRecords}{' '}
                      {summary.totalRecords === 1 ? 'Record' : 'Records'}
                    </Badge>
                    {summary.totalInspections > 0 ? (
                      <Badge tone="neutral" className="tabular-nums">
                        {summary.totalInspections} Photo
                      </Badge>
                    ) : null}
                    {summary.totalDriveEvents > 0 ? (
                      <Badge tone="amber" className="tabular-nums">
                        {summary.totalDriveEvents} Drive Mode
                      </Badge>
                    ) : null}
                  </>
                ) : null}
              </div>
              <p className="mt-0.5 text-xs leading-relaxed text-[#94a3b8]">
                Aggregated analytics, GPS location coordinates, and CSV reporting across your saved photo inspections and Drive Mode hazards.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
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

            <Button
              variant="primary"
              onClick={handleExportCsv}
              disabled={loading || Boolean(error) || unifiedRows.length === 0}
              className="text-xs"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Export CSV ({unifiedRows.length})
            </Button>
          </div>
        </div>
      </Card>

      {/* Unified Filters */}
      <MapFiltersBar
        sourceFilter={sourceFilter}
        onSourceFilterChange={setSourceFilter}
        severity={severity}
        onSeverityChange={setSeverity}
        damageType={damageType}
        onDamageTypeChange={setDamageType}
        startDate={startDate}
        onStartDateChange={setStartDate}
        endDate={endDate}
        onEndDateChange={setEndDate}
        dateRangeError={dateRangeError}
        onClearDates={() => {
          setStartDate('');
          setEndDate('');
        }}
        activeFilterCount={activeFilterCount}
        onClearAll={handleResetFilters}
      />

      {/* Error State */}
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
              <p className="font-semibold">Failed to load report analytics</p>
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
      {loading && !loadedCountsReady && !error ? <ReportsSkeleton /> : null}

      {/* Empty Database vs Filtered No Results */}
      {!loading && !error && loadedCountsReady && unifiedRows.length === 0 ? (
        activeFilterCount === 0 ? (
          <Card className="py-10 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-amber-500/40 bg-amber-500/15 text-amber-300">
              <FileBarChart2 className="h-6 w-6" aria-hidden="true" />
            </div>
            <h3 className="mt-4 text-base font-semibold text-[#f8fafc]">
              No inspection or Drive Mode data available for reporting
            </h3>
            <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-[#94a3b8]">
              Complete a road photo inspection or record hazards in Drive Mode to generate real analytics charts and downloadable CSV reports.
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
                to="/drive"
                className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-[#3d4659] bg-[#1d222b] px-4 py-2 text-xs font-semibold text-[#f8fafc] transition-colors hover:bg-[#232935]"
              >
                <Radar className="h-4 w-4 text-amber-400" aria-hidden="true" />
                Start Drive Mode
              </Link>
            </div>
          </Card>
        ) : (
          <Card className="py-10 text-center">
            <h3 className="text-base font-semibold text-[#f8fafc]">
              No records match the selected report filters
            </h3>
            <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-[#94a3b8]">
              Reset or adjust your source, date range, severity/risk level, or damage type filters to view report metrics and export records.
            </p>
            <div className="mt-5 flex justify-center">
              <Button variant="primary" onClick={handleResetFilters} className="text-xs">
                <FilterX className="h-4 w-4" aria-hidden="true" />
                Reset Filters
              </Button>
            </div>
          </Card>
        )
      ) : null}

      {/* Real Report Content */}
      {!error && unifiedRows.length > 0 ? (
        <div className={loading ? 'space-y-6 opacity-65 transition-opacity' : 'space-y-6'}>
          {isTruncated ? (
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3.5 text-xs text-amber-100"
            >
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
              <span>
                Report aggregates up to the latest {MAX_REPORT_PAGES * REPORT_PAGE_SIZE}{' '}
                inspections and {MAX_DRIVE_REPORT_FETCH} Drive Mode events. Narrow the date filters for exact subset exports.
              </span>
            </div>
          ) : null}

          {/* KPI Summary Strip */}
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
            <KpiCard
              label="Total Records"
              value={summary.totalRecords}
              helperText={`${summary.totalInspections} photo · ${summary.totalDriveEvents} Drive Mode`}
              icon={ClipboardCheck}
            />
            <KpiCard
              label="Damage Detections"
              value={summary.totalDetections}
              helperText="Total detected road defects"
              icon={Layers}
              accent="amber"
            />
            <KpiCard
              label="High / Critical Cases"
              value={summary.highOrCriticalCount}
              helperText="HIGH / CRITICAL severity or risk"
              icon={ShieldAlert}
              accent="danger"
            />
            <KpiCard
              label="Avg. Risk Score"
              value={
                summary.avgRiskScore !== null
                  ? `${summary.avgRiskScore.toFixed(1)} / 100`
                  : '—'
              }
              helperText="Prototype 0–100 scale"
              icon={Activity}
              accent="amber"
            />
            <KpiCard
              label="Avg. Confidence"
              value={
                summary.avgConfidencePct !== null
                  ? `${summary.avgConfidencePct.toFixed(1)}%`
                  : '—'
              }
              helperText={summary.confidenceCoverageNote}
              icon={Gauge}
              accent="success"
            />
          </div>

          {/* Real Data Charts */}
          <ReportCharts
            damageBreakdown={summary.damageBreakdown}
            severityBreakdown={summary.severityBreakdown}
            activityTimeline={summary.activityTimeline}
            totalDetections={summary.totalDetections}
            totalRecords={summary.totalRecords}
            hasDamageTypeFilter={Boolean(damageType)}
          />

          {/* Category Comparison Table */}
          <Card>
            <CardHeader
              title="Damage Category Summary"
              subtitle="Combined defect counts, share of total hazards, and affected record frequency"
            />
            <div
              tabIndex={0}
              role="region"
              aria-labelledby={categoryCaptionId}
              className="overflow-x-auto rounded-lg border border-[#2b3240]"
            >
              <table className="w-full min-w-[34rem] border-collapse text-left text-xs sm:text-sm">
                <caption id={categoryCaptionId} className="sr-only">
                  Road damage category frequency and share breakdown
                </caption>
                <thead>
                  <tr className="border-b border-[#2b3240] bg-[#12151b] text-[11px] font-semibold uppercase tracking-wider text-[#94a3b8]">
                    <th scope="col" className="px-4 py-2.5">
                      Damage Class
                    </th>
                    <th scope="col" className="px-4 py-2.5 text-right">
                      Detections
                    </th>
                    <th scope="col" className="px-4 py-2.5 text-right">
                      Share of Defects
                    </th>
                    <th scope="col" className="px-4 py-2.5 text-right">
                      Records Affected
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#2b3240]/70">
                  {summary.damageBreakdown.map((row) => (
                    <tr key={row.key} className="hover:bg-[#1d222b]/70">
                      <th scope="row" className="px-4 py-2.5 font-medium text-[#f8fafc]">
                        <span className="inline-flex items-center gap-2">
                          <span
                            aria-hidden="true"
                            className="h-2.5 w-2.5 rounded-full"
                            style={{ backgroundColor: row.color }}
                          />
                          <span>{row.label}</span>
                        </span>
                      </th>
                      <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums text-[#f8fafc]">
                        {row.count}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#cbd5e1]">
                        {row.sharePct.toFixed(1)}%
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#cbd5e1]">
                        {row.inspectionsAffected} / {summary.totalRecords}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          {/* Unified Source-Aware Report Records Table */}
          <Card>
            <CardHeader
              title="Report Records Included in Export"
              subtitle="Photo inspections and confirmed Drive Mode hazards matching active filters"
              action={
                <Badge tone="neutral" className="tabular-nums">
                  {unifiedRows.length} Rows
                </Badge>
              }
            />

            <div
              tabIndex={0}
              role="region"
              aria-labelledby={recordsCaptionId}
              className="hidden overflow-x-auto rounded-lg border border-[#2b3240] md:block"
            >
              <table className="w-full min-w-[54rem] border-collapse text-left text-xs">
                <caption id={recordsCaptionId} className="sr-only">
                  Photo inspection and Drive Mode hazard records included in CSV export
                </caption>
                <thead>
                  <tr className="border-b border-[#2b3240] bg-[#12151b] text-[11px] font-semibold uppercase tracking-wider text-[#94a3b8]">
                    <th scope="col" className="px-3.5 py-2.5">
                      Source
                    </th>
                    <th scope="col" className="px-3.5 py-2.5">
                      Record / Hazard
                    </th>
                    <th scope="col" className="px-3.5 py-2.5">
                      Timestamp
                    </th>
                    <th scope="col" className="px-3.5 py-2.5 text-right">
                      Confidence
                    </th>
                    <th scope="col" className="px-3.5 py-2.5">
                      Severity / Risk
                    </th>
                    <th scope="col" className="px-3.5 py-2.5">
                      GPS &amp; Accuracy
                    </th>
                    <th scope="col" className="px-3.5 py-2.5 text-right">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#2b3240]/70">
                  {unifiedRows.slice(0, 25).map((row) => {
                    if (row.kind === 'drive') {
                      const ev = row.driveEvent;
                      const riskTone =
                        ev.risk_level === 'HIGH'
                          ? 'danger'
                          : ev.risk_level === 'MODERATE'
                            ? 'amber'
                            : 'success';
                      const hasGps = hasValidDriveCoordinates(ev);
                      const mapsUrl = hasGps
                        ? buildGoogleMapsUrl(ev.latitude, ev.longitude)
                        : null;

                      return (
                        <tr key={`drive-${ev.event_id}`} className="hover:bg-[#1d222b]/70">
                          <td className="px-3.5 py-2.5">
                            <Badge tone="amber">
                              <Radar className="h-3 w-3" aria-hidden="true" />
                              <span>Drive Mode</span>
                            </Badge>
                          </td>
                          <th scope="row" className="px-3.5 py-2.5 font-normal">
                            <div className="flex items-center gap-2.5">
                              <div className="flex h-9 w-12 shrink-0 items-center justify-center rounded border border-amber-500/35 bg-amber-500/10 text-amber-300">
                                <Radar className="h-4 w-4" aria-hidden="true" />
                              </div>
                              <div className="min-w-0">
                                <div className="font-medium text-[#f8fafc]">
                                  {DAMAGE_CLASS_LABELS[ev.primary_class] ?? ev.primary_class}
                                </div>
                                <div className="font-mono text-[11px] text-amber-300/90">
                                  {ev.event_id} · {ev.detection_count} det.
                                </div>
                              </div>
                            </div>
                          </th>
                          <td className="whitespace-nowrap px-3.5 py-2.5 text-[#cbd5e1]">
                            <time dateTime={ev.detected_at}>
                              {formatTimestamp(ev.detected_at)}
                            </time>
                          </td>
                          <td className="px-3.5 py-2.5 text-right font-mono tabular-nums text-[#cbd5e1]">
                            {(ev.peak_confidence * 100).toFixed(1)}%
                          </td>
                          <td className="px-3.5 py-2.5">
                            <Badge tone={riskTone}>
                              {ev.risk_level} · {ev.risk_score.toFixed(1)}
                            </Badge>
                          </td>
                          <td className="px-3.5 py-2.5 font-mono text-[#cbd5e1]">
                            {hasGps ? (
                              <div className="space-y-0.5">
                                <div>
                                  {formatCoordinate(ev.latitude, 5)},{' '}
                                  {formatCoordinate(ev.longitude, 5)}
                                </div>
                                <div className="text-[11px] text-[#94a3b8]">
                                  {ev.location_accuracy_m !== null
                                    ? `±${Math.round(ev.location_accuracy_m)} m`
                                    : 'Accuracy n/a'}
                                </div>
                              </div>
                            ) : (
                              <span className="font-sans text-[#94a3b8]">No GPS</span>
                            )}
                          </td>
                          <td className="px-3.5 py-2.5 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              {mapsUrl ? (
                                <a
                                  href={mapsUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex min-h-8 items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[11px] font-semibold text-amber-300 hover:bg-amber-500/20"
                                >
                                  <MapPin className="h-3 w-3" aria-hidden="true" />
                                  <span>Map</span>
                                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                                </a>
                              ) : null}
                              <Link
                                to="/drive"
                                className="inline-flex min-h-8 items-center gap-1 rounded-md border border-[#3d4659] bg-[#1d222b] px-2.5 py-1 text-xs font-medium text-[#f8fafc] hover:bg-[#232935]"
                              >
                                <span>Drive</span>
                                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                              </Link>
                            </div>
                          </td>
                        </tr>
                      );
                    }

                    const item = row.inspection;
                    const meta =
                      BACKEND_SEVERITY_META[item.severity_level] ??
                      BACKEND_SEVERITY_META.LOW;
                    const avgConf = computeRecordAvgConfidence(undefined, item);
                    const hasGps = hasValidCoordinates(item);
                    const mapsUrl = hasGps
                      ? buildGoogleMapsUrl(item.latitude, item.longitude)
                      : null;

                    return (
                      <tr key={`insp-${item.inspection_id}`} className="hover:bg-[#1d222b]/70">
                        <td className="px-3.5 py-2.5">
                          <Badge tone="neutral">
                            <Camera className="h-3 w-3" aria-hidden="true" />
                            <span>Photo</span>
                          </Badge>
                        </td>
                        <th scope="row" className="px-3.5 py-2.5 font-normal">
                          <div className="flex items-center gap-2.5">
                            <InspectionThumbnail
                              src={item.original_image_url}
                              alt={`Preview for ${item.original_filename}`}
                              className="h-9 w-12"
                            />
                            <div className="min-w-0">
                              <div
                                className="max-w-[13rem] truncate font-medium text-[#f8fafc]"
                                title={item.original_filename}
                              >
                                {item.original_filename}
                              </div>
                              <div className="max-w-[13rem] truncate text-[11px] text-[#94a3b8]">
                                {getDamageClassSummary(item.class_counts)}
                              </div>
                            </div>
                          </div>
                        </th>
                        <td className="whitespace-nowrap px-3.5 py-2.5 text-[#cbd5e1]">
                          <time dateTime={item.analyzed_at}>
                            {formatTimestamp(item.analyzed_at)}
                          </time>
                        </td>
                        <td className="px-3.5 py-2.5 text-right font-mono tabular-nums text-[#cbd5e1]">
                          {avgConf !== null ? `${(avgConf * 100).toFixed(1)}%` : '—'}
                        </td>
                        <td className="px-3.5 py-2.5">
                          <Badge tone={meta.badgeTone}>
                            {item.severity_level} · {item.risk_score.toFixed(1)}
                          </Badge>
                        </td>
                        <td className="px-3.5 py-2.5 font-mono text-[#cbd5e1]">
                          {hasGps ? (
                            <div className="space-y-0.5">
                              <div>
                                {formatCoordinate(item.latitude, 5)},{' '}
                                {formatCoordinate(item.longitude, 5)}
                              </div>
                              <div className="text-[11px] text-[#94a3b8]">
                                {item.location_accuracy_m !== null &&
                                item.location_accuracy_m !== undefined
                                  ? `±${Math.round(item.location_accuracy_m)} m`
                                  : 'Accuracy n/a'}
                              </div>
                            </div>
                          ) : (
                            <span className="font-sans text-[#94a3b8]">No GPS</span>
                          )}
                        </td>
                        <td className="px-3.5 py-2.5 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            {mapsUrl ? (
                              <a
                                href={mapsUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex min-h-8 items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[11px] font-semibold text-amber-300 hover:bg-amber-500/20"
                              >
                                <MapPin className="h-3 w-3" aria-hidden="true" />
                                <span>Map</span>
                                <ExternalLink className="h-3 w-3" aria-hidden="true" />
                              </a>
                            ) : null}
                            <Link
                              to={`/history/${encodeURIComponent(item.inspection_id)}`}
                              className="inline-flex min-h-8 items-center gap-1 rounded-md border border-[#3d4659] bg-[#1d222b] px-2.5 py-1 text-xs font-medium text-[#f8fafc] hover:bg-[#232935]"
                            >
                              <span>View</span>
                              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                            </Link>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <ul className="space-y-2.5 md:hidden" aria-label="Report records list">
              {unifiedRows.slice(0, 25).map((row) => {
                if (row.kind === 'drive') {
                  const ev = row.driveEvent;
                  const riskTone =
                    ev.risk_level === 'HIGH'
                      ? 'danger'
                      : ev.risk_level === 'MODERATE'
                        ? 'amber'
                        : 'success';
                  const hasGps = hasValidDriveCoordinates(ev);
                  const mapsUrl = hasGps
                    ? buildGoogleMapsUrl(ev.latitude, ev.longitude)
                    : null;

                  return (
                    <li
                      key={`drive-m-${ev.event_id}`}
                      className="flex flex-col gap-2 rounded-lg border border-[#2b3240] bg-[#12151b] p-3 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="truncate font-medium text-[#f8fafc]">
                            {DAMAGE_CLASS_LABELS[ev.primary_class] ?? ev.primary_class}
                          </div>
                          <div className="mt-0.5 font-mono text-[11px] text-amber-300/90">
                            {ev.event_id} · {(ev.peak_confidence * 100).toFixed(0)}% conf
                          </div>
                        </div>
                        <Badge tone="amber">Drive</Badge>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Badge tone={riskTone}>
                          {ev.risk_level} · {ev.risk_score.toFixed(1)}
                        </Badge>
                        {mapsUrl ? (
                          <a
                            href={mapsUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-300"
                          >
                            <span>View on Map</span>
                            <ExternalLink className="h-3 w-3" aria-hidden="true" />
                          </a>
                        ) : (
                          <span className="text-[11px] text-[#94a3b8]">No GPS</span>
                        )}
                      </div>
                    </li>
                  );
                }

                const item = row.inspection;
                const meta =
                  BACKEND_SEVERITY_META[item.severity_level] ??
                  BACKEND_SEVERITY_META.LOW;
                return (
                  <li
                    key={`insp-m-${item.inspection_id}`}
                    className="flex items-center justify-between gap-3 rounded-lg border border-[#2b3240] bg-[#12151b] p-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium text-[#f8fafc]">
                        {item.original_filename}
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] text-amber-300/90">
                        {item.inspection_id}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-2">
                        <Badge tone={meta.badgeTone}>
                          {item.severity_level} · {item.risk_score.toFixed(1)}
                        </Badge>
                        <span className="text-[#94a3b8]">
                          {item.total_detections} det.
                        </span>
                      </div>
                    </div>
                    <Link
                      to={`/history/${encodeURIComponent(item.inspection_id)}`}
                      className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-md border border-[#3d4659] bg-[#1d222b] px-2.5 py-1.5 text-xs font-medium text-[#f8fafc]"
                    >
                      <span>View</span>
                      <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                  </li>
                );
              })}
            </ul>

            {unifiedRows.length > 25 ? (
              <p className="mt-3 text-xs text-[#94a3b8]">
                Showing latest 25 rows in preview table; Export CSV includes all{' '}
                {unifiedRows.length} matching records across Photo Inspections and Drive Mode.
              </p>
            ) : null}
          </Card>
        </div>
      ) : null}
    </div>
  );
}
