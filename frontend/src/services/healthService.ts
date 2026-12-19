import type { HealthResponse } from '../types/health';
import { apiGet } from './apiClient';

export function fetchHealthStatus(signal?: AbortSignal): Promise<HealthResponse> {
  return apiGet<HealthResponse>('/health', signal, { requiresAuth: false });
}
