import type { AnalyticsSummaryResponse } from '../types/analytics';
import { apiGet } from './apiClient.ts';

export function getAnalyticsSummary(
  signal?: AbortSignal
): Promise<AnalyticsSummaryResponse> {
  return apiGet<AnalyticsSummaryResponse>('/analytics/summary', signal);
}
