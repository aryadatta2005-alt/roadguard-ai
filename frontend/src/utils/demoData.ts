import type {
  DemoDamageCount,
  DemoInspectionRecord,
  DemoSeverityCount,
} from '../types/inspection';

/**
 * Clearly labeled DEMO DATA for Phase 1 dashboard layout visualization only.
 * Real inspections and database-backed analytics replace this in Phases 5 and 6.
 */
export const DEMO_DASHBOARD_KPIS = {
  totalInspections: 24,
  totalDetections: 68,
  highOrCriticalCount: 9,
  avgDetectionsPerImage: 2.8,
} as const;

export const DEMO_DAMAGE_DISTRIBUTION: DemoDamageCount[] = [
  { damageType: 'Longitudinal Crack', count: 22 },
  { damageType: 'Transverse Crack', count: 16 },
  { damageType: 'Alligator Crack', count: 14 },
  { damageType: 'Pothole', count: 16 },
];

export const DEMO_SEVERITY_DISTRIBUTION: DemoSeverityCount[] = [
  { severity: 'Low', count: 7, color: '#22c55e' },
  { severity: 'Moderate', count: 8, color: '#38bdf8' },
  { severity: 'High', count: 6, color: '#f59e0b' },
  { severity: 'Critical', count: 3, color: '#ef4444' },
];

export const DEMO_RECENT_INSPECTIONS: DemoInspectionRecord[] = [
  {
    id: 'DEMO-INSP-024',
    roadSegment: 'Sector 4 Arterial — Northbound Lane 2',
    timestamp: '2026-11-26 14:20',
    primaryDefect: 'Pothole',
    detectionCount: 4,
    maxConfidence: 0.91,
    severity: 'Critical',
    priorityScore: 92,
    status: 'Urgent',
    isDemo: true,
  },
  {
    id: 'DEMO-INSP-023',
    roadSegment: 'Industrial Ring Rd — Milepost 11.4',
    timestamp: '2026-11-26 11:05',
    primaryDefect: 'Alligator Crack',
    detectionCount: 5,
    maxConfidence: 0.87,
    severity: 'High',
    priorityScore: 78,
    status: 'Scheduled',
    isDemo: true,
  },
  {
    id: 'DEMO-INSP-022',
    roadSegment: 'Oakridge Collector — Westbound',
    timestamp: '2026-11-25 16:45',
    primaryDefect: 'Longitudinal Crack',
    detectionCount: 2,
    maxConfidence: 0.82,
    severity: 'Moderate',
    priorityScore: 54,
    status: 'Pending Review',
    isDemo: true,
  },
  {
    id: 'DEMO-INSP-021',
    roadSegment: 'Harbor Access Blvd — Junction B',
    timestamp: '2026-11-25 09:30',
    primaryDefect: 'Transverse Crack',
    detectionCount: 1,
    maxConfidence: 0.76,
    severity: 'Low',
    priorityScore: 28,
    status: 'Pending Review',
    isDemo: true,
  },
];
