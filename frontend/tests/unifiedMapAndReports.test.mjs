import assert from 'node:assert/strict';
import test from 'node:test';
import { configureApiAuth } from '../src/services/apiClient.ts';
import { listDriveHazardEvents } from '../src/services/driveService.ts';
import { buildGoogleMapsUrl } from '../src/utils/driveGps.ts';
import {
  buildUnifiedGeoMarkersAndUnmapped,
  hasValidCoordinates,
  hasValidDriveCoordinates,
} from '../src/utils/geoUtils.ts';
import {
  buildSortedUnifiedReportRows,
  buildUnifiedReportSummary,
  generateUnifiedReportCsv,
} from '../src/utils/reportAnalytics.ts';

function makeInspection(overrides = {}) {
  return {
    inspection_id: 'INSP-001',
    upload_id: 'UPL-001',
    original_filename: 'main_st.jpg',
    analyzed_at: '2026-11-29T10:00:00Z',
    total_detections: 1,
    risk_score: 76.0,
    severity_level: 'CRITICAL',
    damage_summary: 'Pothole detected',
    class_counts: {
      longitudinal_crack: 0,
      transverse_crack: 0,
      alligator_crack: 0,
      pothole: 1,
    },
    is_heuristic: true,
    model_name: 'roadguard_yolo.pt',
    confidence_threshold: 0.25,
    inference_time_ms: 21.0,
    image_width: 640,
    image_height: 360,
    original_image_url: '/api/inspections/images/original/UPL-001',
    annotated_image_url: '/api/inspections/images/annotated/UPL-001',
    latitude: 12.9716,
    longitude: 77.5946,
    location_accuracy_m: 9.0,
    location_captured_at: '2026-11-29T10:00:00Z',
    location_source: 'browser_geolocation',
    ...overrides,
  };
}

function makeDriveEvent(overrides = {}) {
  return {
    event_id: 'HAZ-DRV001',
    session_id: 'DRV-SESS01',
    primary_class: 'alligator_crack',
    hazard_classes: ['alligator_crack'],
    detection_count: 1,
    peak_confidence: 0.81,
    severity_level: 'HIGH',
    risk_score: 64.5,
    risk_level: 'MODERATE',
    risk_factors: [],
    risk_explanation: 'Alligator crack in central driving zone',
    consecutive_frames: 3,
    latitude: 12.9752,
    longitude: 77.5991,
    location_accuracy_m: 14.0,
    location_captured_at: '2026-11-30T14:20:00Z',
    location_source: 'browser_geolocation',
    detected_at: '2026-11-30T14:20:01Z',
    created_at: '2026-11-30T14:20:01Z',
    ...overrides,
  };
}

test('Unified Damage Map: combines GPS-tagged inspections and Drive Mode events, excluding invalid coordinates', () => {
  const inspections = [
    makeInspection({ inspection_id: 'INSP-GPS' }),
    makeInspection({ inspection_id: 'INSP-NO-GPS', latitude: null, longitude: null }),
    makeInspection({ inspection_id: 'INSP-BAD-GPS', latitude: 95, longitude: 77 }),
  ];
  const driveEvents = [
    makeDriveEvent({ event_id: 'HAZ-GPS' }),
    makeDriveEvent({ event_id: 'HAZ-NO-GPS', latitude: null, longitude: null }),
    makeDriveEvent({ event_id: 'HAZ-BAD-GPS', latitude: 12.9, longitude: 210 }),
  ];

  assert.equal(hasValidCoordinates(inspections[0]), true);
  assert.equal(hasValidCoordinates(inspections[2]), false);
  assert.equal(hasValidDriveCoordinates(driveEvents[0]), true);
  assert.equal(hasValidDriveCoordinates(driveEvents[2]), false);

  // All sources -> 2 valid markers, 4 unmapped records
  const allResult = buildUnifiedGeoMarkersAndUnmapped({
    inspections,
    driveEvents,
    sourceFilter: 'all',
    severity: '',
    damageType: '',
    startDate: '',
    endDate: '',
  });
  assert.equal(allResult.markers.length, 2);
  assert.equal(allResult.inspectionMarkerCount, 1);
  assert.equal(allResult.driveMarkerCount, 1);
  assert.equal(allResult.unmapped.length, 4);

  // Source filters
  const inspOnly = buildUnifiedGeoMarkersAndUnmapped({
    inspections,
    driveEvents,
    sourceFilter: 'inspection',
    severity: '',
    damageType: '',
    startDate: '',
    endDate: '',
  });
  assert.equal(inspOnly.markers.length, 1);
  assert.equal(inspOnly.markers[0].kind, 'inspection');

  const driveOnly = buildUnifiedGeoMarkersAndUnmapped({
    inspections,
    driveEvents,
    sourceFilter: 'drive',
    severity: '',
    damageType: '',
    startDate: '',
    endDate: '',
  });
  assert.equal(driveOnly.markers.length, 1);
  assert.equal(driveOnly.markers[0].kind, 'drive');

  // Google Maps link matches exact Drive coordinates
  assert.equal(
    buildGoogleMapsUrl(
      driveOnly.markers[0].latitude,
      driveOnly.markers[0].longitude
    ),
    'https://www.google.com/maps/search/?api=1&query=12.975200%2C77.599100'
  );
});

test('Unified Reports: aggregates mixed inspections and Drive Mode events cleanly and exports accurate CSV', () => {
  const inspections = [makeInspection()];
  const driveEvents = [
    makeDriveEvent({ event_id: 'HAZ-100', risk_level: 'HIGH', risk_score: 84.0 }),
    makeDriveEvent({
      event_id: 'HAZ-101',
      latitude: null,
      longitude: null,
      location_accuracy_m: null,
      risk_level: 'MODERATE',
      risk_score: 52.0,
    }),
  ];

  const detailsById = {
    'INSP-001': {
      ...inspections[0],
      detections: [
        {
          class_id: 3,
          class_name: 'pothole',
          confidence: 0.9,
          bbox_xyxy: [10, 10, 100, 100],
          bbox_normalized: [0.5, 0.5, 0.2, 0.2],
        },
      ],
      recommendation: 'Inspect',
      reasoning: [],
      class_breakdown: {},
      created_at: '2026-11-29T10:00:00Z',
      data_warnings: [],
    },
  };

  const summaryAll = buildUnifiedReportSummary({
    inspections,
    driveEvents,
    detailsById,
    sourceFilter: 'all',
    confidenceState: { loading: false, skippedDueToLimit: false, limit: 50 },
  });
  assert.equal(summaryAll.totalRecords, 3);
  assert.equal(summaryAll.totalInspections, 1);
  assert.equal(summaryAll.totalDriveEvents, 2);
  assert.equal(summaryAll.totalDetections, 3);
  assert.equal(summaryAll.highOrCriticalCount, 2); // 1 CRITICAL insp + 1 HIGH drive
  assert.equal(summaryAll.confidenceSampleBoxes, 3);
  // (0.90 + 0.81 + 0.81) / 3 = 0.84 -> 84.0%
  assert.equal(summaryAll.avgConfidencePct, 84.0);

  // Drive-only report metrics
  const summaryDrive = buildUnifiedReportSummary({
    inspections,
    driveEvents,
    detailsById,
    sourceFilter: 'drive',
    confidenceState: { loading: false, skippedDueToLimit: false, limit: 50 },
  });
  assert.equal(summaryDrive.totalRecords, 2);
  assert.equal(summaryDrive.totalInspections, 0);
  assert.equal(summaryDrive.totalDriveEvents, 2);
  assert.equal(summaryDrive.avgConfidencePct, 81.0);

  // Sorted rows & CSV output preserve coordinates without fabricating missing GPS
  const rows = buildSortedUnifiedReportRows({
    inspections,
    driveEvents,
    sourceFilter: 'all',
  });
  assert.equal(rows.length, 3);
  const csv = generateUnifiedReportCsv(rows, detailsById);
  assert.match(csv, /record_source,record_id/);
  assert.match(csv, /drive_mode,HAZ-100/);
  assert.match(csv, /12\.975200,77\.599100,14\.0/);
  assert.match(csv, /drive_mode,HAZ-101,.*,,,\r?\n/);
  assert.match(csv, /photo_inspection,INSP-001/);

  // Zero-N+1 mode: computes weighted avgConfidencePct without detailsById
  const noDetailInspections = [
    makeInspection({
      inspection_id: 'INSP-FAST1',
      total_detections: 2,
      avg_confidence: 0.75,
      confidence_sample_count: 2,
    }),
  ];
  const fastSummary = buildUnifiedReportSummary({
    inspections: noDetailInspections,
    driveEvents: [makeDriveEvent({ peak_confidence: 0.90 })],
    detailsById: {},
    sourceFilter: 'all',
    confidenceState: { loading: false, skippedDueToLimit: false, limit: 500 },
  });
  // (0.75 * 2 + 0.90) / 3 = 2.40 / 3 = 0.80 -> 80.0%
  assert.equal(fastSummary.confidenceSampleBoxes, 3);
  assert.equal(fastSummary.avgConfidencePct, 80.0);
});

test('listDriveHazardEvents sends Bearer token and date/limit query parameters', async () => {
  const originalFetch = globalThis.fetch;
  let requestedUrl = '';
  let authHeader = '';

  configureApiAuth({
    getToken: async () => 'firebase-map-token',
    onUnauthorized: async () => {},
  });

  globalThis.fetch = async (url, init) => {
    requestedUrl = String(url);
    authHeader = new Headers(init?.headers).get('Authorization') ?? '';
    return new Response(JSON.stringify({ items: [], total: 0 }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  try {
    const res = await listDriveHazardEvents({
      startDate: '2026-11-01',
      endDate: '2026-11-30',
      limit: 500,
    });
    assert.equal(res.total, 0);
    assert.equal(authHeader, 'Bearer firebase-map-token');
    assert.match(requestedUrl, /\/drive\/events\?/);
    assert.match(requestedUrl, /start_date=2026-11-01/);
    assert.match(requestedUrl, /end_date=2026-11-30/);
    assert.match(requestedUrl, /limit=500/);
  } finally {
    globalThis.fetch = originalFetch;
    configureApiAuth({ getToken: null, onUnauthorized: null });
  }
});
