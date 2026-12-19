import assert from 'node:assert/strict';
import test from 'node:test';
import { configureApiAuth } from '../src/services/apiClient.ts';
import { deleteDriveHazardEvent } from '../src/services/driveService.ts';
import { deleteInspection } from '../src/services/inspectionService.ts';
import { groupDriveEventsBySession } from '../src/utils/driveSessions.ts';

function makeDriveEvent(overrides = {}) {
  return {
    event_id: 'HAZ-EVT001',
    session_id: 'DRV-SESS001',
    primary_class: 'pothole',
    hazard_classes: ['pothole'],
    detection_count: 1,
    peak_confidence: 0.85,
    severity_level: 'HIGH',
    risk_score: 79.0,
    risk_level: 'HIGH',
    risk_factors: [],
    risk_explanation: 'Pothole in central driving zone',
    consecutive_frames: 3,
    latitude: 12.9716,
    longitude: 77.5946,
    location_accuracy_m: 10.0,
    location_captured_at: '2026-11-30T10:00:00Z',
    location_source: 'browser_geolocation',
    detected_at: '2026-11-30T10:00:00Z',
    created_at: '2026-11-30T10:00:00Z',
    ...overrides,
  };
}

test('deleteInspection and deleteDriveHazardEvent send authenticated DELETE requests', async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];

  configureApiAuth({
    getToken: async () => 'firebase-delete-token',
    onUnauthorized: async () => {},
  });

  globalThis.fetch = async (url, init) => {
    const method = init?.method ?? 'GET';
    const auth = new Headers(init?.headers).get('Authorization') ?? '';
    calls.push({ url: String(url), method, auth });

    if (String(url).includes('/inspections/')) {
      return new Response(
        JSON.stringify({
          success: true,
          inspection_id: 'INSP-1234',
          upload_id: 'UPL-1234',
          deleted: true,
          files_removed: 2,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    return new Response(
      JSON.stringify({
        success: true,
        event_id: 'HAZ-1234',
        deleted: true,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  try {
    const inspRes = await deleteInspection('INSP-1234');
    assert.equal(inspRes.deleted, true);
    assert.equal(inspRes.files_removed, 2);

    const drvRes = await deleteDriveHazardEvent('HAZ-1234');
    assert.equal(drvRes.deleted, true);

    assert.equal(calls.length, 2);
    assert.equal(calls[0].method, 'DELETE');
    assert.equal(calls[0].auth, 'Bearer firebase-delete-token');
    assert.ok(calls[0].url.endsWith('/inspections/INSP-1234'));

    assert.equal(calls[1].method, 'DELETE');
    assert.equal(calls[1].auth, 'Bearer firebase-delete-token');
    assert.ok(calls[1].url.endsWith('/drive/events/HAZ-1234'));
  } finally {
    globalThis.fetch = originalFetch;
    configureApiAuth({ getToken: null, onUnauthorized: null });
  }
});

test('groupDriveEventsBySession groups persisted hazards by session_id with risk, class, and GPS summaries', () => {
  const events = [
    makeDriveEvent({
      event_id: 'HAZ-1',
      session_id: 'DRV-OLDER',
      primary_class: 'longitudinal_crack',
      risk_score: 30.0,
      risk_level: 'LOW',
      latitude: null,
      longitude: null,
      detected_at: '2026-11-29T09:00:00Z',
    }),
    makeDriveEvent({
      event_id: 'HAZ-2',
      session_id: 'DRV-NEWER',
      primary_class: 'alligator_crack',
      risk_score: 54.0,
      risk_level: 'MODERATE',
      latitude: 12.9716,
      longitude: 77.5946,
      detected_at: '2026-11-30T11:00:00Z',
    }),
    makeDriveEvent({
      event_id: 'HAZ-3',
      session_id: 'DRV-NEWER',
      primary_class: 'pothole',
      risk_score: 84.0,
      risk_level: 'HIGH',
      latitude: null,
      longitude: null,
      detected_at: '2026-11-30T11:05:00Z',
    }),
  ];

  const sessions = groupDriveEventsBySession(events);
  assert.equal(sessions.length, 2);

  // Newest session first
  assert.equal(sessions[0].sessionId, 'DRV-NEWER');
  assert.equal(sessions[0].eventCount, 2);
  assert.equal(sessions[0].gpsTaggedCount, 1);
  assert.equal(sessions[0].highestRiskScore, 84.0);
  assert.equal(sessions[0].highestRiskLevel, 'HIGH');
  assert.deepEqual(sessions[0].hazardCounts, {
    pothole: 1,
    alligator_crack: 1,
  });
  assert.equal(sessions[0].events[0].event_id, 'HAZ-3');
  assert.equal(sessions[0].startedAt, '2026-11-30T11:00:00Z');
  assert.equal(sessions[0].latestDetectedAt, '2026-11-30T11:05:00Z');

  assert.equal(sessions[1].sessionId, 'DRV-OLDER');
  assert.equal(sessions[1].gpsTaggedCount, 0);
  assert.equal(sessions[1].highestRiskLevel, 'LOW');

  assert.deepEqual(groupDriveEventsBySession([]), []);
});
