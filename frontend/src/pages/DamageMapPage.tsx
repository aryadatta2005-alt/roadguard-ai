import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ChevronRight,
  Info,
  MapPin,
  Radar,
  RefreshCw,
} from 'lucide-react';
import { InspectionThumbnail } from '../components/history/InspectionThumbnail';
import { InteractiveDamageMap } from '../components/map/InteractiveDamageMap';
import { MapFiltersBar } from '../components/map/MapFiltersBar';
import { MapMarkerDetailCard } from '../components/map/MapMarkerDetailCard';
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
import { formatTimestamp } from '../utils/formatters';
import {
  buildUnifiedGeoMarkersAndUnmapped,
  DAMAGE_CLASS_LABELS,
  type DataSourceFilter,
  getDamageClassSummary,
  type UnifiedGeoMarkerItem,
  type UnifiedSeverityFilter,
} from '../utils/geoUtils';
import { BACKEND_SEVERITY_META } from '../utils/severityMeta';

const MAX_MAP_PAGES = 5;
const MAP_PAGE_SIZE = 100;
const MAX_DRIVE_EVENTS_FETCH = 500;

export function DamageMapPage() {
  const unmappedCaptionId = useId();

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
  const [selectedMarker, setSelectedMarker] = useState<UnifiedGeoMarkerItem | null>(
    null
  );

  const requestSeqRef = useRef(0);

  const dateRangeError = useMemo(() => {
    if (startDate && endDate && startDate > endDate) {
      return 'Start date cannot be later than end date.';
    }
    return null;
  }, [startDate, endDate]);

  useEffect(() => {
    if (dateRangeError) return;

    const seq = ++requestSeqRef.current;
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    async function loadAllSources() {
      const fetchInspections = async () => {
        const collected: InspectionHistoryItem[] = [];
        let page = 1;
        let total = 0;

        while (page <= MAX_MAP_PAGES) {
          const res = await listInspectionHistory(
            {
              page,
              page_size: MAP_PAGE_SIZE,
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
            limit: MAX_DRIVE_EVENTS_FETCH,
          },
          controller.signal
        ),
      ]);

      return { inspRes, driveRes };
    }

    loadAllSources()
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
            : 'Unable to load inspection and Drive Mode hazard map data.'
        );
      })
      .finally(() => {
        if (seq === requestSeqRef.current) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [startDate, endDate, dateRangeError, refreshTick]);

  const {
    markers,
    unmapped,
    totalFilteredCount,
    inspectionMarkerCount,
    driveMarkerCount,
  } = useMemo(
    () =>
      buildUnifiedGeoMarkersAndUnmapped({
        inspections,
        driveEvents,
        sourceFilter,
        severity,
        damageType,
        startDate,
        endDate,
      }),
    [damageType, driveEvents, endDate, inspections, severity, sourceFilter, startDate]
  );

  // Clear selected marker if active filters remove it
  useEffect(() => {
    if (!selectedMarker) return;
    const stillVisible = markers.find((m) => m.markerId === selectedMarker.markerId);
    if (!stillVisible) {
      setSelectedMarker(null);
    }
  }, [markers, selectedMarker]);

  const activeFilterCount =
    (sourceFilter !== 'all' ? 1 : 0) +
    (severity ? 1 : 0) +
    (damageType ? 1 : 0) +
    (startDate ? 1 : 0) +
    (endDate ? 1 : 0);

  const handleClearFilters = useCallback(() => {
    setSourceFilter('all');
    setSeverity('');
    setDamageType('');
    setStartDate('');
    setEndDate('');
  }, []);

  const handleRefresh = useCallback(() => {
    setRefreshTick((t) => t + 1);
  }, []);

  const totalPersistedAll = (inspectionTotal ?? 0) + (driveTotal ?? 0);
  const loadedCountsReady = inspectionTotal !== null && driveTotal !== null;
  const isTruncated =
    (inspectionTotal !== null && inspectionTotal > MAX_MAP_PAGES * MAP_PAGE_SIZE) ||
    (driveTotal !== null && driveTotal > MAX_DRIVE_EVENTS_FETCH);

  return (
    <div className="space-y-5">
      {/* Page Header & Real Counts */}
      <Card>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-amber-500/40 bg-amber-500/15 text-amber-300">
              <MapPin className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold tracking-tight text-[#f8fafc]">
                  Unified Geospatial Road Hazard Map
                </h2>
                {loadedCountsReady && !error ? (
                  <>
                    <Badge tone="neutral" className="tabular-nums">
                      {totalFilteredCount} Matching
                    </Badge>
                    <Badge
                      tone={markers.length > 0 ? 'success' : 'amber'}
                      className="tabular-nums"
                    >
                      {markers.length} GPS-Tagged
                    </Badge>
                    {inspectionMarkerCount > 0 ? (
                      <Badge tone="neutral" className="tabular-nums">
                        {inspectionMarkerCount} Photo
                      </Badge>
                    ) : null}
                    {driveMarkerCount > 0 ? (
                      <Badge tone="amber" className="tabular-nums">
                        {driveMarkerCount} Drive Mode
                      </Badge>
                    ) : null}
                    {unmapped.length > 0 ? (
                      <Badge tone="neutral" className="tabular-nums">
                        {unmapped.length} Without GPS
                      </Badge>
                    ) : null}
                  </>
                ) : null}
              </div>
              <p className="mt-0.5 text-xs leading-relaxed text-[#94a3b8]">
                Plots your GPS-tagged photo inspections and confirmed Drive Mode hazards together using verified coordinates only.
              </p>
            </div>
          </div>

          <Button
            variant="secondary"
            onClick={handleRefresh}
            disabled={loading || Boolean(dateRangeError)}
            className="shrink-0 text-xs"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            {loading ? 'Refreshing...' : 'Refresh'}
          </Button>
        </div>
      </Card>

      {/* Unified Source + Attribute Filters */}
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
        onClearAll={handleClearFilters}
      />

      {/* API Error State */}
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
              <p className="font-semibold">Failed to load map hazard data</p>
              <p className="mt-0.5 text-xs text-red-200/90">{error}</p>
            </div>
          </div>
          <Button variant="secondary" onClick={handleRefresh} className="shrink-0 text-xs">
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Retry
          </Button>
        </div>
      ) : null}

      {/* Map + Selected Marker Detail Grid */}
      {loading && !loadedCountsReady && !error ? (
        <Card className="animate-pulse p-4" aria-busy="true" aria-label="Loading damage map">
          <div className="h-[24rem] rounded-xl bg-[#12151b] sm:h-[30rem]" />
        </Card>
      ) : !error ? (
        <div
          className={`grid gap-5 ${
            selectedMarker ? 'lg:grid-cols-12' : 'grid-cols-1'
          }`}
        >
          <div className={selectedMarker ? 'lg:col-span-8' : 'col-span-1'}>
            <InteractiveDamageMap
              markers={markers}
              selectedMarkerId={selectedMarker?.markerId ?? null}
              onSelectMarker={setSelectedMarker}
              totalPersistedCount={totalPersistedAll}
              unmappedCount={unmapped.length}
              sourceFilter={sourceFilter}
              hasActiveFilters={activeFilterCount > 0}
              onClearFilters={handleClearFilters}
            />
          </div>

          {selectedMarker ? (
            <div className="lg:col-span-4">
              <MapMarkerDetailCard
                marker={selectedMarker}
                onClose={() => setSelectedMarker(null)}
              />
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Truncation notice if backend exceeds bounds */}
      {isTruncated ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3.5 text-xs text-amber-100"
        >
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
          <span>
            Showing up to the latest {MAX_MAP_PAGES * MAP_PAGE_SIZE} inspections and{' '}
            {MAX_DRIVE_EVENTS_FETCH} Drive Mode events. Narrow the date filters to view older records.
          </span>
        </div>
      ) : null}

      {/* Honest Panel for Real Records Missing GPS Coordinates */}
      {!error && unmapped.length > 0 ? (
        <Card>
          <CardHeader
            title="Records Without GPS Coordinates"
            subtitle="These matching inspections and Drive Mode hazards do not have valid latitude/longitude metadata, so they are excluded from map pins."
            action={
              <Badge tone="neutral" className="tabular-nums">
                {unmapped.length} Unmapped
              </Badge>
            }
          />

          <div
            tabIndex={0}
            role="region"
            aria-labelledby={unmappedCaptionId}
            className="hidden overflow-x-auto rounded-lg border border-[#2b3240] md:block"
          >
            <table className="w-full min-w-[44rem] border-collapse text-left text-xs">
              <caption id={unmappedCaptionId} className="sr-only">
                Saved inspections and Drive Mode hazards without GPS coordinates
              </caption>
              <thead>
                <tr className="border-b border-[#2b3240] bg-[#12151b] text-[11px] font-semibold uppercase tracking-wider text-[#94a3b8]">
                  <th scope="col" className="px-3.5 py-2.5">
                    Record
                  </th>
                  <th scope="col" className="px-3.5 py-2.5">
                    Source
                  </th>
                  <th scope="col" className="px-3.5 py-2.5">
                    Detected / Analyzed
                  </th>
                  <th scope="col" className="px-3.5 py-2.5">
                    Damage
                  </th>
                  <th scope="col" className="px-3.5 py-2.5">
                    Severity / Risk
                  </th>
                  <th scope="col" className="px-3.5 py-2.5 text-right">
                    Action
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#2b3240]/70">
                {unmapped.slice(0, 12).map((entry) => {
                  if (entry.kind === 'drive') {
                    const ev = entry.driveEvent;
                    const riskTone =
                      ev.risk_level === 'HIGH'
                        ? 'danger'
                        : ev.risk_level === 'MODERATE'
                          ? 'amber'
                          : 'success';
                    return (
                      <tr key={`drive-${ev.event_id}`} className="hover:bg-[#1d222b]/70">
                        <th scope="row" className="px-3.5 py-2.5 font-normal">
                          <div className="flex items-center gap-2.5">
                            <div className="flex h-9 w-12 items-center justify-center rounded border border-amber-500/35 bg-amber-500/10 text-amber-300">
                              <Radar className="h-4 w-4" aria-hidden="true" />
                            </div>
                            <div className="min-w-0">
                              <div className="font-medium text-[#f8fafc]">
                                {DAMAGE_CLASS_LABELS[ev.primary_class] ?? ev.primary_class}
                              </div>
                              <div className="font-mono text-[11px] text-amber-300/90">
                                {ev.event_id}
                              </div>
                            </div>
                          </div>
                        </th>
                        <td className="px-3.5 py-2.5">
                          <Badge tone="amber">Drive Mode</Badge>
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-2.5 text-[#cbd5e1]">
                          <time dateTime={ev.detected_at}>{formatTimestamp(ev.detected_at)}</time>
                        </td>
                        <td className="px-3.5 py-2.5 text-[#cbd5e1]">
                          {DAMAGE_CLASS_LABELS[ev.primary_class] ?? ev.primary_class} ({ev.detection_count})
                        </td>
                        <td className="px-3.5 py-2.5">
                          <Badge tone={riskTone}>
                            {ev.risk_level} · {ev.risk_score.toFixed(1)}
                          </Badge>
                        </td>
                        <td className="px-3.5 py-2.5 text-right">
                          <Link
                            to="/drive"
                            className="inline-flex min-h-8 items-center gap-1 rounded-md border border-[#3d4659] bg-[#1d222b] px-2.5 py-1 text-xs font-medium text-[#f8fafc] hover:bg-[#232935]"
                          >
                            <span>Drive Mode</span>
                            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </Link>
                        </td>
                      </tr>
                    );
                  }

                  const item = entry.inspection;
                  const meta =
                    BACKEND_SEVERITY_META[item.severity_level] ??
                    BACKEND_SEVERITY_META.LOW;
                  return (
                    <tr key={`insp-${item.inspection_id}`} className="hover:bg-[#1d222b]/70">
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
                            <div className="font-mono text-[11px] text-amber-300/90">
                              {item.inspection_id}
                            </div>
                          </div>
                        </div>
                      </th>
                      <td className="px-3.5 py-2.5">
                        <Badge tone="neutral">Photo</Badge>
                      </td>
                      <td className="whitespace-nowrap px-3.5 py-2.5 text-[#cbd5e1]">
                        <time dateTime={item.analyzed_at}>{formatTimestamp(item.analyzed_at)}</time>
                      </td>
                      <td className="max-w-[15rem] truncate px-3.5 py-2.5 text-[#cbd5e1]">
                        {getDamageClassSummary(item.class_counts)}
                      </td>
                      <td className="px-3.5 py-2.5">
                        <Badge tone={meta.badgeTone}>
                          {item.severity_level} · {item.risk_score.toFixed(1)}
                        </Badge>
                      </td>
                      <td className="px-3.5 py-2.5 text-right">
                        <Link
                          to={`/history/${encodeURIComponent(item.inspection_id)}`}
                          className="inline-flex min-h-8 items-center gap-1 rounded-md border border-[#3d4659] bg-[#1d222b] px-2.5 py-1 text-xs font-medium text-[#f8fafc] hover:bg-[#232935]"
                        >
                          <span>Details</span>
                          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <ul className="space-y-2.5 md:hidden" aria-label="Records without GPS">
            {unmapped.slice(0, 12).map((entry) => {
              if (entry.kind === 'drive') {
                const ev = entry.driveEvent;
                const riskTone =
                  ev.risk_level === 'HIGH'
                    ? 'danger'
                    : ev.risk_level === 'MODERATE'
                      ? 'amber'
                      : 'success';
                return (
                  <li
                    key={`drive-m-${ev.event_id}`}
                    className="flex items-center justify-between gap-3 rounded-lg border border-[#2b3240] bg-[#12151b] p-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium text-[#f8fafc]">
                        {DAMAGE_CLASS_LABELS[ev.primary_class] ?? ev.primary_class}
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] text-amber-300/90">
                        {ev.event_id}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-2">
                        <Badge tone="amber">Drive</Badge>
                        <Badge tone={riskTone}>
                          {ev.risk_level} · {ev.risk_score.toFixed(1)}
                        </Badge>
                      </div>
                    </div>
                    <Link
                      to="/drive"
                      className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-md border border-[#3d4659] bg-[#1d222b] px-2.5 py-1.5 text-xs font-medium text-[#f8fafc]"
                    >
                      <span>Drive</span>
                      <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                  </li>
                );
              }

              const item = entry.inspection;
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
                      <span className="text-[#94a3b8]">No GPS</span>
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
        </Card>
      ) : null}
    </div>
  );
}
