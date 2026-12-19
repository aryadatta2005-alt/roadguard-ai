import type { DynamicRiskLevel } from './drive';
import type { BackendDamageClassName, BackendSeverityLevel } from './inspection';

export type ActivitySource = 'inspection' | 'drive';

export interface HazardClassDistributionItem {
  class_name: BackendDamageClassName;
  label: string;
  inspection_count: number;
  drive_event_count: number;
  total_count: number;
}

export interface RecentActivityItem {
  id: string;
  source: ActivitySource;
  title: string;
  primary_hazard: BackendDamageClassName | null;
  detection_count: number;
  severity_or_risk: string;
  risk_score: number;
  confidence: number | null;
  has_gps: boolean;
  timestamp: string;
  detail_path: string;
}

export interface PriorityHazardItem {
  id: string;
  source: ActivitySource;
  title: string;
  primary_hazard: BackendDamageClassName | null;
  severity_or_risk: string;
  risk_score: number;
  detection_count: number;
  has_gps: boolean;
  timestamp: string;
  detail_path: string;
}

export interface AnalyticsSummaryResponse {
  is_demo_data: false;
  has_any_data: boolean;
  total_inspections: number;
  total_drive_events: number;
  total_inspection_detections: number;
  high_risk_drive_events: number;
  high_or_critical_inspections: number;
  total_high_risk_hazards: number;
  average_confidence: number | null;
  confidence_sample_count: number;
  inspection_severity_distribution: Record<BackendSeverityLevel, number>;
  drive_risk_distribution: Record<DynamicRiskLevel, number>;
  hazard_class_distribution: HazardClassDistributionItem[];
  recent_activity: RecentActivityItem[];
  priority_hazards: PriorityHazardItem[];
  generated_at: string;
}
