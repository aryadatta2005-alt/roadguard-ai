import type { DriveHazardEventResponse, DynamicRiskLevel } from '../types/drive';
import type { BackendDamageClassName } from '../types/inspection';
import { hasValidDriveCoordinates } from './geoUtils.ts';

export interface DriveSessionSummary {
  sessionId: string;
  startedAt: string;
  latestDetectedAt: string;
  eventCount: number;
  gpsTaggedCount: number;
  highestRiskScore: number;
  highestRiskLevel: DynamicRiskLevel;
  hazardCounts: Partial<Record<BackendDamageClassName, number>>;
  events: DriveHazardEventResponse[];
}

const RISK_RANK: Record<DynamicRiskLevel, number> = {
  LOW: 1,
  MODERATE: 2,
  HIGH: 3,
};

/**
 * Group persisted Drive Mode hazard events by session_id, sorted newest-first.
 */
export function groupDriveEventsBySession(
  events: DriveHazardEventResponse[]
): DriveSessionSummary[] {
  const grouped = new Map<string, DriveHazardEventResponse[]>();

  for (const ev of events) {
    const bucket = grouped.get(ev.session_id) ?? [];
    bucket.push(ev);
    grouped.set(ev.session_id, bucket);
  }

  const summaries: DriveSessionSummary[] = [];

  for (const [sessionId, sessionEvents] of grouped.entries()) {
    const sortedEvents = [...sessionEvents].sort(
      (a, b) => Date.parse(b.detected_at) - Date.parse(a.detected_at)
    );
    const latestDetectedAt = sortedEvents[0].detected_at;
    const startedAt = sortedEvents[sortedEvents.length - 1].detected_at;

    let gpsTaggedCount = 0;
    let highestRiskScore = 0;
    let highestRiskLevel: DynamicRiskLevel = 'LOW';
    const hazardCounts: Partial<Record<BackendDamageClassName, number>> = {};

    for (const ev of sortedEvents) {
      if (hasValidDriveCoordinates(ev)) {
        gpsTaggedCount += 1;
      }
      if (Number.isFinite(ev.risk_score) && ev.risk_score > highestRiskScore) {
        highestRiskScore = ev.risk_score;
      }
      if ((RISK_RANK[ev.risk_level] ?? 0) > RISK_RANK[highestRiskLevel]) {
        highestRiskLevel = ev.risk_level;
      }
      hazardCounts[ev.primary_class] = (hazardCounts[ev.primary_class] ?? 0) + 1;
    }

    summaries.push({
      sessionId,
      startedAt,
      latestDetectedAt,
      eventCount: sortedEvents.length,
      gpsTaggedCount,
      highestRiskScore,
      highestRiskLevel,
      hazardCounts,
      events: sortedEvents,
    });
  }

  summaries.sort(
    (a, b) => Date.parse(b.latestDetectedAt) - Date.parse(a.latestDetectedAt)
  );
  return summaries;
}
