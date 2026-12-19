import type { DriveHazardEventResponse } from '../types/drive';
import type {
  BackendDamageClassName,
  BackendSeverityLevel,
  InspectionDetailResponse,
  InspectionHistoryItem,
} from '../types/inspection';
import {
  DAMAGE_CLASS_LABELS,
  type DataSourceFilter,
  getDamageClassSummary,
  hasValidCoordinates,
  hasValidDriveCoordinates,
  type UnifiedSeverityFilter,
} from './geoUtils.ts';

export interface DamageMetricRow {
  key: BackendDamageClassName;
  label: string;
  count: number;
  sharePct: number;
  inspectionsAffected: number;
  color: string;
}

export interface SeverityMetricRow {
  severity: string;
  count: number;
  sharePct: number;
  color: string;
}

export interface ActivityPoint {
  date: string;
  label: string;
  inspections: number;
  detections: number;
  avgRiskScore: number;
}

export interface ReportSummaryMetrics {
  totalRecords: number;
  totalInspections: number;
  totalDriveEvents: number;
  totalDetections: number;
  highOrCriticalCount: number;
  avgRiskScore: number | null;
  avgConfidencePct: number | null;
  confidenceSampleBoxes: number;
  confidenceCoverageNote: string;
  damageBreakdown: DamageMetricRow[];
  severityBreakdown: SeverityMetricRow[];
  activityTimeline: ActivityPoint[];
}

export type UnifiedReportRow =
  | {
      kind: 'inspection';
      id: string;
      timestamp: string;
      inspection: InspectionHistoryItem;
    }
  | {
      kind: 'drive';
      id: string;
      timestamp: string;
      driveEvent: DriveHazardEventResponse;
    };

const DAMAGE_COLORS: Record<BackendDamageClassName, string> = {
  longitudinal_crack: '#38bdf8',
  transverse_crack: '#f59e0b',
  alligator_crack: '#fb7185',
  pothole: '#ef4444',
};

const SEVERITY_COLORS: Record<string, string> = {
  LOW: '#22c55e',
  MEDIUM: '#38bdf8',
  MODERATE: '#f59e0b',
  HIGH: '#f97316',
  CRITICAL: '#ef4444',
};

const DAMAGE_ORDER: BackendDamageClassName[] = [
  'longitudinal_crack',
  'transverse_crack',
  'alligator_crack',
  'pothole',
];

function toDateBucket(isoTimestamp: string): string {
  const dt = new Date(isoTimestamp);
  if (Number.isNaN(dt.getTime())) {
    return 'Unknown';
  }
  const year = dt.getFullYear();
  const month = String(dt.getMonth() + 1).padStart(2, '0');
  const day = String(dt.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function formatShortDate(dateBucket: string): string {
  if (dateBucket === 'Unknown') return 'Unknown';
  const [y, m, d] = dateBucket.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
  }).format(dt);
}

export function computeRecordAvgConfidence(
  detail: InspectionDetailResponse | undefined,
  summaryItem?: InspectionHistoryItem
): number | null {
  if (detail && detail.detections.length > 0) {
    const sum = detail.detections.reduce((acc, det) => acc + det.confidence, 0);
    return sum / detail.detections.length;
  }
  if (
    summaryItem &&
    typeof summaryItem.avg_confidence === 'number' &&
    Number.isFinite(summaryItem.avg_confidence)
  ) {
    return summaryItem.avg_confidence;
  }
  return null;
}

export function buildUnifiedReportSummary(params: {
  inspections: InspectionHistoryItem[];
  driveEvents: DriveHazardEventResponse[];
  detailsById: Record<string, InspectionDetailResponse>;
  sourceFilter: DataSourceFilter;
  confidenceState: {
    loading: boolean;
    skippedDueToLimit: boolean;
    limit: number;
  };
}): ReportSummaryMetrics {
  const {
    inspections,
    driveEvents,
    detailsById,
    sourceFilter,
    confidenceState,
  } = params;

  const activeInspections = sourceFilter === 'drive' ? [] : inspections;
  const activeDrive = sourceFilter === 'inspection' ? [] : driveEvents;

  const totalInspections = activeInspections.length;
  const totalDriveEvents = activeDrive.length;
  const totalRecords = totalInspections + totalDriveEvents;

  let totalDetections = 0;
  let highOrCriticalCount = 0;
  let riskSum = 0;
  let riskCount = 0;

  const classCounts: Record<BackendDamageClassName, number> = {
    longitudinal_crack: 0,
    transverse_crack: 0,
    alligator_crack: 0,
    pothole: 0,
  };
  const classAffected: Record<BackendDamageClassName, number> = {
    longitudinal_crack: 0,
    transverse_crack: 0,
    alligator_crack: 0,
    pothole: 0,
  };

  const levelCounts: Record<string, number> = {
    LOW: 0,
    MEDIUM: 0,
    MODERATE: 0,
    HIGH: 0,
    CRITICAL: 0,
  };

  const timelineMap = new Map<
    string,
    { inspections: number; detections: number; riskSum: number; riskCount: number }
  >();

  let confidenceSum = 0;
  let confidenceSampleBoxes = 0;

  for (const item of activeInspections) {
    const detCount = Number.isFinite(item.total_detections)
      ? item.total_detections
      : 0;
    totalDetections += detCount;

    if (item.severity_level in levelCounts) {
      levelCounts[item.severity_level] += 1;
    }
    if (
      item.severity_level === 'HIGH' ||
      item.severity_level === 'CRITICAL'
    ) {
      highOrCriticalCount += 1;
    }

    if (Number.isFinite(item.risk_score)) {
      riskSum += item.risk_score;
      riskCount += 1;
    }

    for (const cls of DAMAGE_ORDER) {
      const cnt = item.class_counts?.[cls] ?? 0;
      if (cnt > 0) {
        classCounts[cls] += cnt;
        classAffected[cls] += 1;
      }
    }

    const bucket = toDateBucket(item.analyzed_at);
    const existing = timelineMap.get(bucket) ?? {
      inspections: 0,
      detections: 0,
      riskSum: 0,
      riskCount: 0,
    };
    existing.inspections += 1;
    existing.detections += detCount;
    if (Number.isFinite(item.risk_score)) {
      existing.riskSum += item.risk_score;
      existing.riskCount += 1;
    }
    timelineMap.set(bucket, existing);

    const detail = detailsById[item.inspection_id];
    if (detail && Array.isArray(detail.detections) && detail.detections.length > 0) {
      for (const det of detail.detections) {
        if (Number.isFinite(det.confidence)) {
          confidenceSum += det.confidence;
          confidenceSampleBoxes += 1;
        }
      }
    } else if (
      typeof item.avg_confidence === 'number' &&
      Number.isFinite(item.avg_confidence)
    ) {
      const sampleCount =
        typeof item.confidence_sample_count === 'number' &&
        item.confidence_sample_count > 0
          ? item.confidence_sample_count
          : detCount > 0
            ? detCount
            : 1;
      confidenceSum += item.avg_confidence * sampleCount;
      confidenceSampleBoxes += sampleCount;
    }
  }

  for (const ev of activeDrive) {
    const detCount = Number.isFinite(ev.detection_count) ? ev.detection_count : 1;
    totalDetections += detCount;

    if (ev.risk_level in levelCounts) {
      levelCounts[ev.risk_level] += 1;
    }
    if (ev.risk_level === 'HIGH') {
      highOrCriticalCount += 1;
    }
    if (Number.isFinite(ev.risk_score)) {
      riskSum += ev.risk_score;
      riskCount += 1;
    }

    if (ev.primary_class in classCounts) {
      classCounts[ev.primary_class] += 1;
      classAffected[ev.primary_class] += 1;
    }

    if (Number.isFinite(ev.peak_confidence)) {
      confidenceSum += ev.peak_confidence;
      confidenceSampleBoxes += 1;
    }

    const bucket = toDateBucket(ev.detected_at);
    const existing = timelineMap.get(bucket) ?? {
      inspections: 0,
      detections: 0,
      riskSum: 0,
      riskCount: 0,
    };
    existing.inspections += 1;
    existing.detections += detCount;
    if (Number.isFinite(ev.risk_score)) {
      existing.riskSum += ev.risk_score;
      existing.riskCount += 1;
    }
    timelineMap.set(bucket, existing);
  }

  const classTotalSum = DAMAGE_ORDER.reduce((acc, cls) => acc + classCounts[cls], 0);
  const damageBreakdown: DamageMetricRow[] = DAMAGE_ORDER.map((cls) => ({
    key: cls,
    label: DAMAGE_CLASS_LABELS[cls],
    count: classCounts[cls],
    sharePct:
      classTotalSum > 0
        ? Math.round((classCounts[cls] / classTotalSum) * 1000) / 10
        : 0,
    inspectionsAffected: classAffected[cls],
    color: DAMAGE_COLORS[cls],
  }));

  const levelKeys: string[] =
    sourceFilter === 'drive'
      ? ['LOW', 'MODERATE', 'HIGH']
      : sourceFilter === 'inspection'
        ? ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']
        : ['LOW', 'MEDIUM', 'MODERATE', 'HIGH', 'CRITICAL'];

  const severityBreakdown: SeverityMetricRow[] = levelKeys.map((lvl) => ({
    severity: lvl,
    count: levelCounts[lvl] ?? 0,
    sharePct:
      totalRecords > 0
        ? Math.round(((levelCounts[lvl] ?? 0) / totalRecords) * 1000) / 10
        : 0,
    color: SEVERITY_COLORS[lvl] ?? '#94a3b8',
  }));

  const activityTimeline: ActivityPoint[] = Array.from(timelineMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, agg]) => ({
      date,
      label: formatShortDate(date),
      inspections: agg.inspections,
      detections: agg.detections,
      avgRiskScore:
        agg.riskCount > 0
          ? Math.round((agg.riskSum / agg.riskCount) * 10) / 10
          : 0,
    }));

  let avgConfidencePct: number | null = null;
  let confidenceCoverageNote = 'No detections in selected records';

  if (totalDetections > 0 || totalDriveEvents > 0) {
    if (sourceFilter !== 'drive' && confidenceState.skippedDueToLimit) {
      confidenceCoverageNote =
        totalDriveEvents > 0 && confidenceSampleBoxes > 0
          ? `Drive samples only (inspection details skipped >${confidenceState.limit})`
          : `Skipped for >${confidenceState.limit} inspection records; filter to compute`;
      if (confidenceSampleBoxes > 0) {
        avgConfidencePct =
          Math.round((confidenceSum / confidenceSampleBoxes) * 1000) / 10;
      }
    } else if (sourceFilter !== 'drive' && confidenceState.loading) {
      confidenceCoverageNote = 'Calculating from stored detections...';
    } else if (confidenceSampleBoxes > 0) {
      avgConfidencePct =
        Math.round((confidenceSum / confidenceSampleBoxes) * 1000) / 10;
      confidenceCoverageNote = `Across ${confidenceSampleBoxes} confidence sample${
        confidenceSampleBoxes === 1 ? '' : 's'
      }`;
    } else {
      confidenceCoverageNote = 'Per-detection confidence unavailable';
    }
  }

  return {
    totalRecords,
    totalInspections,
    totalDriveEvents,
    totalDetections,
    highOrCriticalCount,
    avgRiskScore:
      riskCount > 0 ? Math.round((riskSum / riskCount) * 10) / 10 : null,
    avgConfidencePct,
    confidenceSampleBoxes,
    confidenceCoverageNote,
    damageBreakdown,
    severityBreakdown,
    activityTimeline,
  };
}

/**
 * Legacy helper wrapper preserving existing single-source inspection signature.
 */
export function buildReportSummary(
  records: InspectionHistoryItem[],
  detailsById: Record<string, InspectionDetailResponse>,
  confidenceState: {
    loading: boolean;
    skippedDueToLimit: boolean;
    limit: number;
  }
): ReportSummaryMetrics {
  return buildUnifiedReportSummary({
    inspections: records,
    driveEvents: [],
    detailsById,
    sourceFilter: 'inspection',
    confidenceState,
  });
}

export function buildSortedUnifiedReportRows(params: {
  inspections: InspectionHistoryItem[];
  driveEvents: DriveHazardEventResponse[];
  sourceFilter: DataSourceFilter;
}): UnifiedReportRow[] {
  const { inspections, driveEvents, sourceFilter } = params;
  const rows: UnifiedReportRow[] = [];

  if (sourceFilter !== 'drive') {
    for (const item of inspections) {
      rows.push({
        kind: 'inspection',
        id: item.inspection_id,
        timestamp: item.analyzed_at,
        inspection: item,
      });
    }
  }

  if (sourceFilter !== 'inspection') {
    for (const ev of driveEvents) {
      rows.push({
        kind: 'drive',
        id: ev.event_id,
        timestamp: ev.detected_at,
        driveEvent: ev,
      });
    }
  }

  rows.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
  return rows;
}

function escapeCsvCell(raw: string | number | boolean | null | undefined): string {
  if (raw === null || raw === undefined) {
    return '';
  }
  let text = String(raw);
  // Prevent CSV spreadsheet formula injection on string cells (including leading whitespace)
  if (typeof raw === 'string' && /^\s*[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function generateUnifiedReportCsv(
  rows: UnifiedReportRow[],
  detailsById: Record<string, InspectionDetailResponse>
): string {
  const headers = [
    'record_source',
    'record_id',
    'session_or_upload_id',
    'label_or_filename',
    'recorded_at',
    'severity_or_risk_level',
    'risk_score',
    'detection_count',
    'primary_or_summary_damage',
    'confidence_pct',
    'latitude',
    'longitude',
    'location_accuracy_m',
  ];

  const csvRows = rows.map((row) => {
    if (row.kind === 'drive') {
      const ev = row.driveEvent;
      const validGps = hasValidDriveCoordinates(ev);
      return [
        'drive_mode',
        ev.event_id,
        ev.session_id,
        DAMAGE_CLASS_LABELS[ev.primary_class] ?? ev.primary_class,
        ev.detected_at,
        ev.risk_level,
        Number.isFinite(ev.risk_score) ? ev.risk_score.toFixed(1) : '',
        ev.detection_count,
        ev.primary_class,
        Number.isFinite(ev.peak_confidence)
          ? (ev.peak_confidence * 100).toFixed(1)
          : '',
        validGps ? ev.latitude.toFixed(6) : '',
        validGps ? ev.longitude.toFixed(6) : '',
        validGps && ev.location_accuracy_m !== null
          ? ev.location_accuracy_m.toFixed(1)
          : '',
      ]
        .map(escapeCsvCell)
        .join(',');
    }

    const item = row.inspection;
    const avgConf = computeRecordAvgConfidence(detailsById[item.inspection_id], item);
    const avgConfPct = avgConf !== null ? (avgConf * 100).toFixed(1) : '';
    const hasGps = hasValidCoordinates(item);
    const hasAcc =
      typeof item.location_accuracy_m === 'number' &&
      Number.isFinite(item.location_accuracy_m);

    return [
      'photo_inspection',
      item.inspection_id,
      item.upload_id,
      item.original_filename,
      item.analyzed_at,
      item.severity_level,
      Number.isFinite(item.risk_score) ? item.risk_score.toFixed(1) : '',
      item.total_detections,
      getDamageClassSummary(item.class_counts),
      avgConfPct,
      hasGps ? item.latitude.toFixed(6) : '',
      hasGps ? item.longitude.toFixed(6) : '',
      hasGps && hasAcc ? (item.location_accuracy_m as number).toFixed(1) : '',
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  // UTF-8 BOM for clean spreadsheet import
  return `\uFEFF${headers.join(',')}\r\n${csvRows.join('\r\n')}\r\n`;
}

export function buildCsvFilename(filters: {
  sourceFilter?: DataSourceFilter;
  severity: UnifiedSeverityFilter | BackendSeverityLevel | '';
  damageType: BackendDamageClassName | '';
  startDate: string;
  endDate: string;
}): string {
  const parts = ['roadguard-report'];
  if (filters.sourceFilter && filters.sourceFilter !== 'all') {
    parts.push(filters.sourceFilter);
  }
  if (filters.severity) parts.push(filters.severity.toLowerCase());
  if (filters.damageType) parts.push(filters.damageType);
  if (filters.startDate || filters.endDate) {
    parts.push(`${filters.startDate || 'start'}_to_${filters.endDate || 'latest'}`);
  } else {
    const today = new Date().toISOString().slice(0, 10);
    parts.push(today);
  }
  return `${parts.join('-')}.csv`;
}
