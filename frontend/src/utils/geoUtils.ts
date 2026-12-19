import type { DriveHazardEventResponse, DynamicRiskLevel } from '../types/drive';
import type {
  BackendDamageClassName,
  BackendSeverityLevel,
  InspectionHistoryItem,
} from '../types/inspection';

export type DataSourceFilter = 'all' | 'inspection' | 'drive';
export type UnifiedSeverityFilter = BackendSeverityLevel | 'MODERATE' | '';

export interface GeoInspectionItem extends InspectionHistoryItem {
  latitude: number;
  longitude: number;
}

export interface GeoDriveHazardItem extends DriveHazardEventResponse {
  latitude: number;
  longitude: number;
}

export interface GeoInspectionMarkerItem {
  kind: 'inspection';
  markerId: string;
  latitude: number;
  longitude: number;
  timestamp: string;
  riskScore: number;
  displayLevel: BackendSeverityLevel;
  inspection: GeoInspectionItem;
}

export interface GeoDriveMarkerItem {
  kind: 'drive';
  markerId: string;
  latitude: number;
  longitude: number;
  timestamp: string;
  riskScore: number;
  displayLevel: DynamicRiskLevel;
  driveEvent: GeoDriveHazardItem;
}

export type UnifiedGeoMarkerItem = GeoInspectionMarkerItem | GeoDriveMarkerItem;

export type UnmappedRecordItem =
  | { kind: 'inspection'; id: string; inspection: InspectionHistoryItem }
  | { kind: 'drive'; id: string; driveEvent: DriveHazardEventResponse };

export const DAMAGE_CLASS_LABELS: Record<BackendDamageClassName, string> = {
  longitudinal_crack: 'Longitudinal Crack',
  transverse_crack: 'Transverse Crack',
  alligator_crack: 'Alligator Crack',
  pothole: 'Pothole',
};

export function hasValidLatLng(
  latitude: number | null | undefined,
  longitude: number | null | undefined
): boolean {
  return (
    typeof latitude === 'number' &&
    typeof longitude === 'number' &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    longitude >= -180 &&
    longitude <= 180
  );
}

export function hasValidCoordinates(
  item: InspectionHistoryItem
): item is GeoInspectionItem {
  return hasValidLatLng(item.latitude, item.longitude);
}

export function hasValidDriveCoordinates(
  item: DriveHazardEventResponse
): item is GeoDriveHazardItem {
  return hasValidLatLng(item.latitude, item.longitude);
}

function matchesDateRange(isoTimestamp: string, startDate: string, endDate: string): boolean {
  if (!startDate && !endDate) return true;
  const parsed = new Date(isoTimestamp);
  if (Number.isNaN(parsed.getTime())) return false;
  const isoDay = parsed.toISOString().slice(0, 10);
  if (startDate && isoDay < startDate) return false;
  if (endDate && isoDay > endDate) return false;
  return true;
}

export function filterDriveEvents(
  events: DriveHazardEventResponse[],
  filters: {
    severity?: UnifiedSeverityFilter;
    damageType?: BackendDamageClassName | '';
    startDate?: string;
    endDate?: string;
  }
): DriveHazardEventResponse[] {
  const { severity = '', damageType = '', startDate = '', endDate = '' } = filters;
  return events.filter((ev) => {
    if (severity) {
      if (severity === 'CRITICAL' || severity === 'MEDIUM') {
        return false;
      }
      if (ev.risk_level !== severity) {
        return false;
      }
    }
    if (damageType) {
      const hasClass =
        ev.primary_class === damageType ||
        (Array.isArray(ev.hazard_classes) && ev.hazard_classes.includes(damageType));
      if (!hasClass) return false;
    }
    if (!matchesDateRange(ev.detected_at, startDate, endDate)) {
      return false;
    }
    return true;
  });
}

export function filterInspections(
  records: InspectionHistoryItem[],
  filters: {
    severity?: UnifiedSeverityFilter;
    damageType?: BackendDamageClassName | '';
    startDate?: string;
    endDate?: string;
  }
): InspectionHistoryItem[] {
  const { severity = '', damageType = '', startDate = '', endDate = '' } = filters;
  return records.filter((item) => {
    if (severity) {
      if (severity === 'MODERATE') return false;
      if (item.severity_level !== severity) return false;
    }
    if (damageType && (item.class_counts?.[damageType] ?? 0) <= 0) {
      return false;
    }
    if (!matchesDateRange(item.analyzed_at, startDate, endDate)) {
      return false;
    }
    return true;
  });
}

export function buildUnifiedGeoMarkersAndUnmapped(params: {
  inspections: InspectionHistoryItem[];
  driveEvents: DriveHazardEventResponse[];
  sourceFilter: DataSourceFilter;
  severity: UnifiedSeverityFilter;
  damageType: BackendDamageClassName | '';
  startDate: string;
  endDate: string;
}): {
  markers: UnifiedGeoMarkerItem[];
  unmapped: UnmappedRecordItem[];
  totalFilteredCount: number;
  inspectionMarkerCount: number;
  driveMarkerCount: number;
} {
  const {
    inspections,
    driveEvents,
    sourceFilter,
    severity,
    damageType,
    startDate,
    endDate,
  } = params;

  const matchingInspections =
    sourceFilter === 'drive'
      ? []
      : filterInspections(inspections, { severity, damageType, startDate, endDate });
  const matchingDrive =
    sourceFilter === 'inspection'
      ? []
      : filterDriveEvents(driveEvents, { severity, damageType, startDate, endDate });

  const markers: UnifiedGeoMarkerItem[] = [];
  const unmapped: UnmappedRecordItem[] = [];
  let inspectionMarkerCount = 0;
  let driveMarkerCount = 0;

  for (const item of matchingInspections) {
    if (hasValidCoordinates(item)) {
      inspectionMarkerCount += 1;
      markers.push({
        kind: 'inspection',
        markerId: `insp:${item.inspection_id}`,
        latitude: item.latitude,
        longitude: item.longitude,
        timestamp: item.analyzed_at,
        riskScore: item.risk_score,
        displayLevel: item.severity_level,
        inspection: item,
      });
    } else {
      unmapped.push({
        kind: 'inspection',
        id: item.inspection_id,
        inspection: item,
      });
    }
  }

  for (const ev of matchingDrive) {
    if (hasValidDriveCoordinates(ev)) {
      driveMarkerCount += 1;
      markers.push({
        kind: 'drive',
        markerId: `drive:${ev.event_id}`,
        latitude: ev.latitude,
        longitude: ev.longitude,
        timestamp: ev.detected_at,
        riskScore: ev.risk_score,
        displayLevel: ev.risk_level,
        driveEvent: ev,
      });
    } else {
      unmapped.push({
        kind: 'drive',
        id: ev.event_id,
        driveEvent: ev,
      });
    }
  }

  return {
    markers,
    unmapped,
    totalFilteredCount: matchingInspections.length + matchingDrive.length,
    inspectionMarkerCount,
    driveMarkerCount,
  };
}

export function formatCoordinates(lat: number, lng: number): string {
  return `${lat.toFixed(5)}°, ${lng.toFixed(5)}°`;
}

export function getDamageClassSummary(
  classCounts: Record<BackendDamageClassName, number>
): string {
  const parts: string[] = [];
  (Object.keys(DAMAGE_CLASS_LABELS) as BackendDamageClassName[]).forEach(
    (cls) => {
      const count = classCounts?.[cls] ?? 0;
      if (count > 0) {
        parts.push(`${DAMAGE_CLASS_LABELS[cls]} (${count})`);
      }
    }
  );
  return parts.length > 0 ? parts.join(', ') : 'No damage detected';
}

export function getPrimaryDamageLabel(
  classCounts: Record<BackendDamageClassName, number>
): string {
  let bestClass: BackendDamageClassName | null = null;
  let bestCount = 0;

  (Object.keys(DAMAGE_CLASS_LABELS) as BackendDamageClassName[]).forEach(
    (cls) => {
      const count = classCounts?.[cls] ?? 0;
      if (count > bestCount) {
        bestCount = count;
        bestClass = cls;
      }
    }
  );

  return bestClass ? DAMAGE_CLASS_LABELS[bestClass] : 'None';
}

const TILE_SIZE = 256;
const MAX_MERCATOR_LAT = 85.05112878;

export function clampLatitude(lat: number): number {
  return Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat));
}

export function normalizeLongitude(lng: number): number {
  const wrapped = ((lng + 180) % 360 + 360) % 360 - 180;
  return wrapped === -180 && lng > 0 ? 180 : wrapped;
}

export function latLngToWorldPx(
  lat: number,
  lng: number,
  zoom: number
): { x: number; y: number } {
  const scale = TILE_SIZE * Math.pow(2, zoom);
  const clampedLat = clampLatitude(lat);
  const sinLat = Math.sin((clampedLat * Math.PI) / 180);
  const x = ((lng + 180) / 360) * scale;
  const y =
    (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * scale;
  return { x, y };
}

export function worldPxToLatLng(
  x: number,
  y: number,
  zoom: number
): { lat: number; lng: number } {
  const scale = TILE_SIZE * Math.pow(2, zoom);
  const lng = normalizeLongitude((x / scale) * 360 - 180);
  const n = Math.PI - (2 * Math.PI * y) / scale;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return { lat: clampLatitude(lat), lng };
}

export function computeFitBoundsView(
  points: Array<{ latitude: number; longitude: number }>,
  viewportWidth: number,
  viewportHeight: number
): { centerLat: number; centerLng: number; zoom: number } {
  if (points.length === 0) {
    return { centerLat: 20, centerLng: 0, zoom: 2 };
  }
  if (points.length === 1) {
    return {
      centerLat: points[0].latitude,
      centerLng: points[0].longitude,
      zoom: 14,
    };
  }

  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;

  for (const pt of points) {
    minLat = Math.min(minLat, pt.latitude);
    maxLat = Math.max(maxLat, pt.latitude);
    minLng = Math.min(minLng, pt.longitude);
    maxLng = Math.max(maxLng, pt.longitude);
  }

  const centerLat = (minLat + maxLat) / 2;
  const centerLng = (minLng + maxLng) / 2;

  const padW = Math.max(120, viewportWidth - 96);
  const padH = Math.max(120, viewportHeight - 96);

  for (let z = 16; z >= 2; z -= 1) {
    const sw = latLngToWorldPx(minLat, minLng, z);
    const ne = latLngToWorldPx(maxLat, maxLng, z);
    const spanX = Math.abs(ne.x - sw.x);
    const spanY = Math.abs(sw.y - ne.y);
    if (spanX <= padW && spanY <= padH) {
      return { centerLat, centerLng, zoom: z };
    }
  }

  return { centerLat, centerLng, zoom: 2 };
}
