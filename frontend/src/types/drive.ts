import type {
  BackendDamageClassName,
  BackendSeverityLevel,
  DetectionItem,
  SeverityAssessment,
} from './inspection';

export type DynamicRiskLevel = 'LOW' | 'MODERATE' | 'HIGH';

export interface DriveRiskFactor {
  key: string;
  label: string;
  contribution: number;
  detail: string;
}

export interface DriveRiskPersistenceInfo {
  confirmed: boolean;
  consecutive_frames: number;
  stability_applied: boolean;
}

export interface DriveRiskAssessment {
  risk_score: number;
  risk_level: DynamicRiskLevel;
  risk_factors: DriveRiskFactor[];
  explanation: string;
  hazard_type: BackendDamageClassName;
  confidence: number;
  persistence: DriveRiskPersistenceInfo;
  is_experimental_prototype: true;
}

export interface DriveDetectResponse {
  success: boolean;
  persisted: false;
  model_weights: string;
  confidence_threshold: number;
  image_width: number;
  image_height: number;
  total_detections: number;
  class_counts: Record<BackendDamageClassName, number>;
  detections: DetectionItem[];
  inference_time_ms: number;
  detected_at: string;
  severity_status: 'computed';
  severity: SeverityAssessment;
  risk_assessment?: DriveRiskAssessment | null;
  detection_risks?: DriveRiskAssessment[];
}

export interface DriveHazardEventCreateRequest {
  session_id: string;
  primary_class: BackendDamageClassName;
  hazard_classes: BackendDamageClassName[];
  detection_count: number;
  peak_confidence: number;
  severity_level: BackendSeverityLevel;
  risk_score: number;
  bbox_normalized?: [number, number, number, number];
  confirmed?: boolean;
  consecutive_frames?: number;
  latitude?: number | null;
  longitude?: number | null;
  location_accuracy_m?: number | null;
  location_captured_at?: string | null;
  location_source?: 'browser_geolocation' | null;
  detected_at?: string;
}

export interface DriveHazardEventResponse {
  event_id: string;
  session_id: string;
  primary_class: BackendDamageClassName;
  hazard_classes: BackendDamageClassName[];
  detection_count: number;
  peak_confidence: number;
  severity_level: BackendSeverityLevel;
  risk_score: number;
  risk_level: DynamicRiskLevel;
  risk_factors: DriveRiskFactor[];
  risk_explanation: string | null;
  consecutive_frames: number;
  latitude: number | null;
  longitude: number | null;
  location_accuracy_m: number | null;
  location_captured_at: string | null;
  location_source: string | null;
  detected_at: string;
  created_at: string;
}

export interface DriveHazardEventListResponse {
  items: DriveHazardEventResponse[];
  total: number;
}

export interface DriveHazardEventDeleteResponse {
  success: true;
  event_id: string;
  deleted: true;
}

export type DriveAiStatus =
  | 'idle'
  | 'connecting'
  | 'scanning'
  | 'unavailable'
  | 'unconfigured';

export type DriveGpsStatus =
  | 'idle'
  | 'requesting'
  | 'active'
  | 'weak'
  | 'denied'
  | 'unavailable';

export type DriveGpsHudLabel =
  | 'GPS OFF'
  | 'GPS ACQUIRING'
  | 'GPS ACTIVE'
  | 'GPS SIGNAL WEAK'
  | 'GPS UNAVAILABLE';

export interface DriveGpsSnapshot {
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
  capturedAt: string;
  receivedAtMs: number;
  source: 'browser_geolocation';
}

export interface DriveSessionStats {
  framesAnalyzed: number;
  framesSkippedOverlap: number;
  currentVisibleDetections: number;
  confirmedDetections: number;
  uniqueHazardEvents: number;
  potholesDetected: number;
  cracksDetected: number;
  otherDamageDetected: number;
  detectionFps: number;
  avgInferenceLatencyMs: number;
  lastInferenceLatencyMs: number | null;
  targetIntervalMs: number;
}
