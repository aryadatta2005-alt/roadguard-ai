export type SeverityLevel = 'Low' | 'Moderate' | 'High' | 'Critical';

export type DamageClass =
  | 'Longitudinal Crack'
  | 'Transverse Crack'
  | 'Alligator Crack'
  | 'Pothole';

export interface DemoInspectionRecord {
  id: string;
  roadSegment: string;
  timestamp: string;
  primaryDefect: DamageClass;
  detectionCount: number;
  maxConfidence: number;
  severity: SeverityLevel;
  priorityScore: number;
  status: 'Pending Review' | 'Scheduled' | 'Urgent';
  isDemo: true;
}

export interface DemoDamageCount {
  damageType: DamageClass;
  count: number;
}

export interface DemoSeverityCount {
  severity: SeverityLevel;
  count: number;
  color: string;
}

export type ImageSourceType = 'upload' | 'camera';

export interface SelectedImageFile {
  file: File;
  previewUrl: string;
  source: ImageSourceType;
  width: number | null;
  height: number | null;
}

export interface InspectionUploadResponse {
  success: boolean;
  upload_id: string;
  filename: string;
  original_filename: string;
  content_type: string;
  size_bytes: number;
  image_width: number | null;
  image_height: number | null;
  uploaded_at: string;
  status: 'uploaded';
  analysis_status: string;
}

export type BackendDamageClassName =
  | 'longitudinal_crack'
  | 'transverse_crack'
  | 'alligator_crack'
  | 'pothole';

export type LocationSource = 'browser_geolocation' | 'upload_geolocation';

export interface CapturedLocation {
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
  capturedAt: string;
  source: LocationSource;
}

export type InferenceImgszOption = 640 | 960 | 1280;
export type PhotoResolutionPreset = 'auto' | InferenceImgszOption;

export interface InspectionAnalyzeRequest {
  upload_id: string;
  confidence_threshold?: number;
  inference_imgsz?: InferenceImgszOption;
  latitude?: number;
  longitude?: number;
  location_accuracy_m?: number | null;
  location_captured_at?: string;
  location_source?: LocationSource;
}

export interface DetectionItem {
  class_id: number;
  class_name: BackendDamageClassName;
  confidence: number;
  bbox_xyxy: [number, number, number, number];
  bbox_normalized: [number, number, number, number];
}

export type BackendSeverityLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export type AssessmentStatus =
  | 'confirmed_damage'
  | 'no_damage_detected'
  | 'low_confidence_candidates';

export interface ClassSeverityBreakdown {
  count: number;
  max_confidence: number | null;
  weighted_contribution: number;
}

export interface SeverityAssessment {
  risk_score: number;
  severity_level: BackendSeverityLevel;
  damage_summary: string;
  class_breakdown: Record<BackendDamageClassName, ClassSeverityBreakdown>;
  reasoning: string[];
  recommendation: string;
  is_heuristic: boolean;
  assessment_status?: AssessmentStatus;
  subthreshold_candidate_count?: number;
}

export interface InspectionAnalyzeResponse {
  success: boolean;
  upload_id: string;
  inspection_id?: string | null;
  persisted?: boolean;
  model_weights: string;
  confidence_threshold: number;
  inference_imgsz?: number | null;
  image_width: number;
  image_height: number;
  total_detections: number;
  class_counts: Record<BackendDamageClassName, number>;
  detections: DetectionItem[];
  subthreshold_candidates?: DetectionItem[];
  original_image_url: string;
  annotated_image_url: string;
  inference_time_ms: number;
  analyzed_at: string;
  severity_status: 'not_computed' | 'computed';
  severity?: SeverityAssessment | null;
  latitude?: number | null;
  longitude?: number | null;
  location_accuracy_m?: number | null;
  location_captured_at?: string | null;
  location_source?: string | null;
}

export type SortByField =
  | 'analyzed_at'
  | 'risk_score'
  | 'severity_level'
  | 'total_detections';

export type SortOrder = 'asc' | 'desc';

export interface InspectionHistoryQuery {
  page?: number;
  page_size?: number;
  search?: string;
  severity?: BackendSeverityLevel;
  start_date?: string;
  end_date?: string;
  sort_by?: SortByField;
  sort_order?: SortOrder;
}

export interface InspectionHistoryItem {
  inspection_id: string;
  upload_id: string;
  original_filename: string;
  analyzed_at: string;
  total_detections: number;
  risk_score: number;
  severity_level: BackendSeverityLevel;
  model_name: string;
  image_width: number;
  image_height: number;
  inference_time_ms: number;
  is_heuristic: boolean;
  class_counts: Record<BackendDamageClassName, number>;
  original_image_url: string;
  annotated_image_url: string;
  avg_confidence?: number | null;
  peak_confidence?: number | null;
  confidence_sample_count?: number;
  latitude?: number | null;
  longitude?: number | null;
  location_accuracy_m?: number | null;
  location_captured_at?: string | null;
  location_source?: string | null;
  location_label?: string | null;
  status?: string | null;
}

export interface InspectionDeleteResponse {
  success: true;
  inspection_id: string;
  upload_id: string;
  deleted: true;
  files_removed: number;
}

export interface InspectionHistoryListResponse {
  items: InspectionHistoryItem[];
  page: number;
  page_size: number;
  total: number;
  total_pages: number;
  has_next: boolean;
  has_previous: boolean;
}

export interface InspectionDetailResponse {
  inspection_id: string;
  upload_id: string;
  original_filename: string;
  analyzed_at: string;
  uploaded_at: string | null;
  created_at: string;
  updated_at: string;
  model_name: string;
  model_weights: string;
  confidence_threshold: number;
  inference_imgsz?: number | null;
  inference_time_ms: number;
  image_width: number;
  image_height: number;
  total_detections: number;
  risk_score: number;
  severity_level: BackendSeverityLevel;
  damage_summary: string;
  recommendation: string;
  is_heuristic: boolean;
  class_counts: Record<BackendDamageClassName, number>;
  detections: DetectionItem[];
  subthreshold_candidates?: DetectionItem[];
  severity_status: 'not_computed' | 'computed';
  severity?: SeverityAssessment | null;
  original_image_url: string;
  annotated_image_url: string;
  data_warnings: string[];
  latitude?: number | null;
  longitude?: number | null;
  location_accuracy_m?: number | null;
  location_captured_at?: string | null;
  location_source?: string | null;
  location_label?: string | null;
  status?: string | null;
}

export interface InspectionDeleteResponse {
  success: true;
  inspection_id: string;
  upload_id: string;
  deleted: true;
  files_removed: number;
}
