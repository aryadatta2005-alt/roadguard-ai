import type {
  DriveDetectResponse,
  DriveHazardEventCreateRequest,
  DriveHazardEventDeleteResponse,
  DriveHazardEventListResponse,
  DriveHazardEventResponse,
} from '../types/drive';
import { apiDelete, apiGet, apiPost, apiPostFormData } from './apiClient.ts';

export function detectDriveFrame(
  frameBlob: Blob,
  options: {
    confidenceThreshold?: number;
    signal?: AbortSignal;
    timeoutMs?: number;
  } = {}
): Promise<DriveDetectResponse> {
  const formData = new FormData();
  formData.append('file', frameBlob, 'drive_frame.jpg');
  if (options.confidenceThreshold !== undefined) {
    formData.append('confidence_threshold', String(options.confidenceThreshold));
  }
  return apiPostFormData<DriveDetectResponse>('/drive/detect', formData, {
    signal: options.signal,
    timeoutMs: options.timeoutMs ?? 8000,
  });
}

export function createDriveHazardEvent(
  payload: DriveHazardEventCreateRequest,
  signal?: AbortSignal
): Promise<DriveHazardEventResponse> {
  return apiPost<DriveHazardEventResponse, DriveHazardEventCreateRequest>(
    '/drive/events',
    payload,
    { signal, timeoutMs: 8000 }
  );
}

export function listDriveHazardEvents(
  options: {
    sessionId?: string;
    startDate?: string;
    endDate?: string;
    limit?: number;
  } = {},
  signal?: AbortSignal
): Promise<DriveHazardEventListResponse> {
  const params = new URLSearchParams();
  if (options.sessionId) {
    params.set('session_id', options.sessionId);
  }
  if (options.startDate) {
    params.set('start_date', options.startDate);
  }
  if (options.endDate) {
    params.set('end_date', options.endDate);
  }
  if (options.limit !== undefined) {
    params.set('limit', String(options.limit));
  }
  const qs = params.toString();
  return apiGet<DriveHazardEventListResponse>(
    `/drive/events${qs ? `?${qs}` : ''}`,
    signal
  );
}

export function deleteDriveHazardEvent(
  eventId: string,
  signal?: AbortSignal
): Promise<DriveHazardEventDeleteResponse> {
  return apiDelete<DriveHazardEventDeleteResponse>(
    `/drive/events/${encodeURIComponent(eventId)}`,
    { signal }
  );
}
