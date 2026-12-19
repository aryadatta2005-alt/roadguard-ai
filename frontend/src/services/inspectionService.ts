import type {
  CapturedLocation,
  InferenceImgszOption,
  InspectionAnalyzeRequest,
  InspectionAnalyzeResponse,
  InspectionDeleteResponse,
  InspectionDetailResponse,
  InspectionHistoryListResponse,
  InspectionHistoryQuery,
  InspectionUploadResponse,
} from '../types/inspection';
import {
  apiDelete,
  apiGet,
  apiPost,
  apiUploadWithProgress,
  type UploadRequestOptions,
} from './apiClient.ts';

export const DEFAULT_CONFIDENCE_THRESHOLD = 0.25;

export function uploadInspectionImage(
  file: File,
  options?: UploadRequestOptions
): Promise<InspectionUploadResponse> {
  const formData = new FormData();
  formData.append('file', file, file.name);
  return apiUploadWithProgress<InspectionUploadResponse>(
    '/inspections/upload',
    formData,
    options
  );
}

export function analyzeInspectionImage(
  uploadId: string,
  options: {
    confidenceThreshold?: number | null;
    inferenceImgsz?: InferenceImgszOption | null;
    location?: CapturedLocation | null;
    signal?: AbortSignal;
  } = {}
): Promise<InspectionAnalyzeResponse> {
  const payload: InspectionAnalyzeRequest = {
    upload_id: uploadId,
  };
  if (
    options.confidenceThreshold !== undefined &&
    options.confidenceThreshold !== null
  ) {
    payload.confidence_threshold = options.confidenceThreshold;
  }
  if (options.inferenceImgsz) {
    payload.inference_imgsz = options.inferenceImgsz;
  }

  const loc = options.location;
  if (
    loc &&
    Number.isFinite(loc.latitude) &&
    Number.isFinite(loc.longitude)
  ) {
    payload.latitude = loc.latitude;
    payload.longitude = loc.longitude;
    if (loc.accuracyMeters !== null && Number.isFinite(loc.accuracyMeters)) {
      payload.location_accuracy_m = loc.accuracyMeters;
    }
    payload.location_captured_at = loc.capturedAt;
    payload.location_source = loc.source;
  }

  return apiPost<InspectionAnalyzeResponse, InspectionAnalyzeRequest>(
    '/inspections/analyze',
    payload,
    { signal: options.signal, timeoutMs: 60000 }
  );
}

export function listInspectionHistory(
  query: InspectionHistoryQuery = {},
  signal?: AbortSignal
): Promise<InspectionHistoryListResponse> {
  const params = new URLSearchParams();
  if (query.page !== undefined) {
    params.set('page', String(query.page));
  }
  if (query.page_size !== undefined) {
    params.set('page_size', String(query.page_size));
  }
  if (query.search && query.search.trim().length > 0) {
    params.set('search', query.search.trim());
  }
  if (query.severity) {
    params.set('severity', query.severity);
  }
  if (query.start_date) {
    params.set('start_date', query.start_date);
  }
  if (query.end_date) {
    params.set('end_date', query.end_date);
  }
  if (query.sort_by) {
    params.set('sort_by', query.sort_by);
  }
  if (query.sort_order) {
    params.set('sort_order', query.sort_order);
  }

  const qs = params.toString();
  const path = qs ? `/inspections?${qs}` : '/inspections';
  return apiGet<InspectionHistoryListResponse>(path, signal);
}

export function getInspectionDetail(
  inspectionId: string,
  signal?: AbortSignal
): Promise<InspectionDetailResponse> {
  return apiGet<InspectionDetailResponse>(
    `/inspections/${encodeURIComponent(inspectionId)}`,
    signal
  );
}

export function deleteInspection(
  inspectionId: string,
  signal?: AbortSignal
): Promise<InspectionDeleteResponse> {
  return apiDelete<InspectionDeleteResponse>(
    `/inspections/${encodeURIComponent(inspectionId)}`,
    { signal }
  );
}
