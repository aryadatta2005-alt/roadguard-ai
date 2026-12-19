import assert from 'node:assert/strict';
import test from 'node:test';
import { getAnalyticsSummary } from '../src/services/analyticsService.ts';
import { configureApiAuth } from '../src/services/apiClient.ts';

test('getAnalyticsSummary calls /api/analytics/summary with authenticated Bearer header', async () => {
  const originalFetch = globalThis.fetch;
  let capturedUrl = '';
  let capturedAuth = '';

  configureApiAuth({
    getToken: async () => 'firebase-dashboard-token',
    onUnauthorized: async () => {},
  });

  globalThis.fetch = async (url, init) => {
    capturedUrl = String(url);
    const headers = new Headers(init?.headers);
    capturedAuth = headers.get('Authorization') ?? '';
    return new Response(
      JSON.stringify({
        is_demo_data: false,
        has_any_data: true,
        total_inspections: 2,
        total_drive_events: 1,
        total_inspection_detections: 4,
        high_risk_drive_events: 1,
        high_or_critical_inspections: 1,
        total_high_risk_hazards: 2,
        average_confidence: 0.81,
        confidence_sample_count: 5,
        inspection_severity_distribution: {
          LOW: 0,
          MEDIUM: 1,
          HIGH: 1,
          CRITICAL: 0,
        },
        drive_risk_distribution: {
          LOW: 0,
          MODERATE: 0,
          HIGH: 1,
        },
        hazard_class_distribution: [],
        recent_activity: [],
        priority_hazards: [],
        generated_at: '2026-11-30T16:30:00Z',
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  try {
    const result = await getAnalyticsSummary();
    assert.ok(capturedUrl.endsWith('/analytics/summary'));
    assert.equal(capturedAuth, 'Bearer firebase-dashboard-token');
    assert.equal(result.is_demo_data, false);
    assert.equal(result.total_inspections, 2);
    assert.equal(result.total_drive_events, 1);
    assert.equal(result.average_confidence, 0.81);
  } finally {
    globalThis.fetch = originalFetch;
    configureApiAuth({ getToken: null, onUnauthorized: null });
  }
});
