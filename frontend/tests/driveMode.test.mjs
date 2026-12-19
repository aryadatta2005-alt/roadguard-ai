import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeNormalizedIoU,
  HazardStabilityTracker,
  smoothNormalizedBox,
} from '../src/utils/driveStability.ts';
import {
  computeRenderedVideoRect,
  mapDetectionBoxToCanvas,
} from '../src/utils/driveOverlayGeometry.ts';
import {
  buildGoogleMapsUrl,
  buildHazardEventLocationFields,
  DriveGeolocationController,
  evaluateGpsState,
  formatCoordinate,
  formatGpsAge,
  GPS_EXPIRED_ON_TIMEOUT_MS,
  GPS_STALE_THRESHOLD_MS,
} from '../src/utils/driveGps.ts';
import { DriverVoiceAlertController } from '../src/utils/voiceAlerts.ts';

function makeDet(className, confidence = 0.78, normBox = [0.5, 0.5, 0.2, 0.2]) {
  return {
    class_id: className === 'pothole' ? 3 : 0,
    class_name: className,
    confidence,
    bbox_xyxy: [200, 100, 320, 220],
    bbox_normalized: normBox,
  };
}

test('HazardStabilityTracker suppresses single-frame weak detections and confirms only after consecutive frames', () => {
  const tracker = new HazardStabilityTracker({
    minHitsToConfirm: 2,
    maxMissedFrames: 2,
    highRiskCooldownMs: 4500,
  });

  // Frame 1: single flicker pothole -> NOT confirmed, NO speech, 0 unique hazard count
  const f1 = tracker.processFrame({
    detections: [makeDet('pothole', 0.85, [0.5, 0.65, 0.4, 0.35])],
    nowMs: 1000,
  });
  assert.equal(f1.confirmedTracks.length, 0);
  assert.equal(f1.newlyConfirmedEvents.length, 0);
  assert.equal(f1.shouldSpeak, false);
  assert.equal(f1.alert.level, 'clear');
  assert.equal(f1.totals.uniqueHazardEvents, 0);

  // Frame 2: same central large pothole overlaps across consecutive frame -> HIGH risk + voice alert
  const f2 = tracker.processFrame({
    detections: [makeDet('pothole', 0.85, [0.52, 0.65, 0.4, 0.35])],
    nowMs: 1350,
  });
  assert.equal(f2.confirmedTracks.length, 1);
  assert.equal(f2.newlyConfirmedEvents.length, 1);
  assert.equal(f2.shouldSpeak, true);
  assert.equal(f2.alert.headline, 'POTHOLE DETECTED');
  assert.equal(f2.alert.riskLevel, 'HIGH');
  assert.equal(f2.spokenText, 'Warning. Significant road hazard detected.');
  assert.equal(f2.alert.level, 'critical');
  assert.equal(f2.totals.uniqueHazardEvents, 1);
  assert.equal(f2.totals.potholesDetected, 1);

  // Frame 3..10: continuing hazard never increases risk score or repeats speech during cooldown
  const scoreAtFrame2 = f2.alert.riskScore;
  let lastFrame = f2;
  for (let i = 0; i < 6; i += 1) {
    lastFrame = tracker.processFrame({
      detections: [makeDet('pothole', 0.85, [0.52, 0.65, 0.4, 0.35])],
      nowMs: 1700 + i * 350,
    });
    assert.equal(lastFrame.alert.riskScore, scoreAtFrame2);
    assert.equal(lastFrame.newlyConfirmedEvents.length, 0);
    assert.equal(lastFrame.shouldSpeak, false);
  }
  assert.equal(lastFrame.totals.uniqueHazardEvents, 1);

  // Frames clear -> resets back to ROAD CLEAR
  tracker.processFrame({ detections: [], nowMs: 4200 });
  tracker.processFrame({ detections: [], nowMs: 4550 });
  const cleared = tracker.processFrame({ detections: [], nowMs: 4900 });
  assert.equal(cleared.confirmedTracks.length, 0);
  assert.equal(cleared.alert.headline, 'ROAD CLEAR');
  assert.equal(cleared.alert.level, 'clear');
});

test('HazardStabilityTracker applies risk-level voice alerts without misleading distance claims', () => {
  const tracker = new HazardStabilityTracker({ minHitsToConfirm: 2 });

  // Small edge longitudinal crack -> LOW risk
  const edgeDet = [makeDet('longitudinal_crack', 0.65, [0.08, 0.45, 0.05, 0.08])];
  tracker.processFrame({ detections: edgeDet, nowMs: 1000 });
  const lowConfirmed = tracker.processFrame({ detections: edgeDet, nowMs: 1350 });
  assert.equal(lowConfirmed.alert.riskLevel, 'LOW');
  assert.equal(lowConfirmed.spokenText, 'Road hazard detected.');
  assert.doesNotMatch(lowConfirmed.spokenText ?? '', /ahead|\d+\s*(m|meters|ft|feet)/i);

  // Clear and verify MODERATE risk crack
  tracker.reset();
  const modDet = [makeDet('alligator_crack', 0.72, [0.5, 0.6, 0.25, 0.25])];
  tracker.processFrame({ detections: modDet, nowMs: 2000 });
  const modConfirmed = tracker.processFrame({ detections: modDet, nowMs: 2350 });
  assert.equal(modConfirmed.alert.riskLevel, 'MODERATE');
  assert.equal(modConfirmed.spokenText, 'Caution. Road damage detected.');
  assert.doesNotMatch(modConfirmed.spokenText ?? '', /ahead|\d+\s*(m|meters|ft|feet)/i);
});

test('HazardStabilityTracker prioritizes multiple hazards and never includes invented distance strings', () => {
  const tracker = new HazardStabilityTracker({ minHitsToConfirm: 2 });
  const multiDets = [
    makeDet('longitudinal_crack', 0.65, [0.25, 0.5, 0.12, 0.3]),
    makeDet('pothole', 0.88, [0.52, 0.65, 0.35, 0.35]),
  ];

  tracker.processFrame({ detections: multiDets, nowMs: 1000 });
  const confirmed = tracker.processFrame({ detections: multiDets, nowMs: 1350 });

  assert.equal(confirmed.alert.headline, 'MULTIPLE ROAD HAZARDS');
  assert.equal(confirmed.alert.riskLevel, 'HIGH');
  assert.equal(confirmed.alert.level, 'critical');
  assert.equal(confirmed.totals.uniqueHazardEvents, 2);
  assert.equal(confirmed.totals.potholesDetected, 1);
  assert.equal(confirmed.totals.cracksDetected, 1);
  assert.doesNotMatch(confirmed.spokenText ?? '', /ahead|\d+\s*(m|meters|ft|feet)/i);
});

test('computeNormalizedIoU accurately measures overlap', () => {
  const iou = computeNormalizedIoU([0.5, 0.5, 0.2, 0.2], [0.5, 0.5, 0.2, 0.2]);
  assert.ok(Math.abs(iou - 1.0) < 1e-6);
  const disjoint = computeNormalizedIoU([0.1, 0.1, 0.1, 0.1], [0.9, 0.9, 0.1, 0.1]);
  assert.equal(disjoint, 0);
});

test('DriverVoiceAlertController enforces cooldowns, mute, and non-overlapping speech', () => {
  const spoken = [];
  let cancelCount = 0;
  const fakeSynth = {
    speaking: false,
    pending: false,
    speak(utt) {
      spoken.push(utt.text);
    },
    cancel() {
      cancelCount += 1;
    },
  };

  const controller = new DriverVoiceAlertController({
    minIntervalMs: 3500,
    samePhraseCooldownMs: 6000,
    synthesis: fakeSynth,
  });

  assert.equal(controller.isSupported(), true);
  assert.equal(controller.speak('Warning. Pothole detected.', { nowMs: 1000 }), true);
  // Blocked by minIntervalMs
  assert.equal(controller.speak('Caution. Road crack detected.', { nowMs: 2500 }), false);
  // Same phrase blocked by samePhraseCooldownMs even after minIntervalMs
  assert.equal(controller.speak('Warning. Pothole detected.', { nowMs: 5000 }), false);
  // Allowed once cooldown elapses
  assert.equal(controller.speak('Warning. Pothole detected.', { nowMs: 7500 }), true);

  // Normal priority skips while synth is speaking; muted blocks & cancels
  fakeSynth.speaking = true;
  assert.equal(
    controller.speak('Caution. Road crack detected.', { nowMs: 12000, priority: 'normal' }),
    false
  );
  controller.setMuted(true);
  assert.equal(
    controller.speak('Warning. Pothole detected.', { nowMs: 20000, priority: 'high' }),
    false
  );
  assert.equal(spoken.length, 2);
  assert.ok(cancelCount >= 1);
});

test('computeRenderedVideoRect and mapDetectionBoxToCanvas map object-cover coordinates accurately', () => {
  // 16:9 (1280x720) video rendered in a narrow portrait 360x640 container with object-cover
  const rect = computeRenderedVideoRect({
    videoWidth: 1280,
    videoHeight: 720,
    containerWidth: 360,
    containerHeight: 640,
    objectFit: 'cover',
  });
  // Scale = 640/720 = 0.8889 -> renderedWidth = 1137.78, centered offsetX = -388.89
  assert.ok(Math.abs(rect.renderedHeight - 640) < 0.01);
  assert.ok(rect.offsetX < 0);

  // Center box in 640x360 frame ([240, 90, 400, 270]) should map cleanly near center of 360x640
  const mapped = mapDetectionBoxToCanvas({
    bboxXyxy: [240, 90, 400, 270],
    sourceWidth: 640,
    sourceHeight: 360,
    containerWidth: 360,
    containerHeight: 640,
    videoRect: rect,
  });
  assert.ok(mapped !== null);
  assert.ok(mapped.x > 0 && mapped.x < 360);
  assert.ok(mapped.y > 100 && mapped.y < 300);
  assert.ok(mapped.width > 50 && mapped.height > 200);
});

test('Phase 2.2: brief detection gap keeps track in LOST state and reacquires without duplicate alerts', () => {
  const tracker = new HazardStabilityTracker({
    minHitsToConfirm: 2,
    maxMissedFrames: 2,
    trackExpiryMs: 1800,
    highRiskCooldownMs: 4500,
  });

  const det = makeDet('pothole', 0.86, [0.5, 0.65, 0.35, 0.3]);
  tracker.processFrame({ detections: [det], nowMs: 1000 });
  const confirmed = tracker.processFrame({ detections: [det], nowMs: 1350 });
  const trackId = confirmed.confirmedTracks[0].trackId;
  assert.equal(confirmed.confirmedTracks[0].state, 'CONFIRMED');
  assert.equal(confirmed.newlyConfirmedEvents.length, 1);

  // Frame 3: momentary missed detection -> LOST state held briefly, NO duplicate event or speech
  const missed = tracker.processFrame({ detections: [], nowMs: 1700 });
  assert.equal(missed.activeTracks.length, 1);
  assert.equal(missed.activeTracks[0].trackId, trackId);
  assert.equal(missed.activeTracks[0].state, 'LOST');
  assert.equal(missed.activeTracks[0].missedFrames, 1);
  assert.equal(missed.alert.trackingState, 'LOST');
  assert.equal(missed.newlyConfirmedEvents.length, 0);
  assert.equal(missed.shouldSpeak, false);

  // Frame 4: reacquired -> same trackId, back to CONFIRMED, still 1 unique event total
  const reacquired = tracker.processFrame({
    detections: [makeDet('pothole', 0.87, [0.51, 0.66, 0.35, 0.3])],
    nowMs: 2050,
  });
  assert.equal(reacquired.confirmedTracks.length, 1);
  assert.equal(reacquired.confirmedTracks[0].trackId, trackId);
  assert.equal(reacquired.confirmedTracks[0].state, 'CONFIRMED');
  assert.equal(reacquired.totals.uniqueHazardEvents, 1);
  assert.equal(reacquired.newlyConfirmedEvents.length, 0);
  assert.equal(reacquired.shouldSpeak, false);
});

test('Phase 2.2: overlapping hazards of different classes never merge tracks', () => {
  const tracker = new HazardStabilityTracker({ minHitsToConfirm: 2 });

  const sameSpotPothole = makeDet('pothole', 0.84, [0.5, 0.6, 0.25, 0.25]);
  const sameSpotCrack = makeDet('alligator_crack', 0.79, [0.5, 0.6, 0.25, 0.25]);

  tracker.processFrame({ detections: [sameSpotPothole, sameSpotCrack], nowMs: 1000 });
  const f2 = tracker.processFrame({ detections: [sameSpotPothole, sameSpotCrack], nowMs: 1350 });

  assert.equal(f2.confirmedTracks.length, 2);
  assert.notEqual(f2.confirmedTracks[0].trackId, f2.confirmedTracks[1].trackId);
  assert.deepEqual(
    f2.confirmedTracks.map((t) => t.className).sort(),
    ['alligator_crack', 'pothole']
  );
});

test('Phase 2.2: two nearby same-class hazards retain stable IDs via global matching even when array order swaps', () => {
  const tracker = new HazardStabilityTracker({ minHitsToConfirm: 2 });

  const leftPothole = makeDet('pothole', 0.82, [0.25, 0.65, 0.16, 0.16]);
  const rightPothole = makeDet('pothole', 0.81, [0.75, 0.65, 0.16, 0.16]);

  tracker.processFrame({ detections: [leftPothole, rightPothole], nowMs: 1000 });
  const f2 = tracker.processFrame({ detections: [leftPothole, rightPothole], nowMs: 1350 });

  const leftId = f2.confirmedTracks.find((t) => t.bboxNormalized[0] < 0.5)?.trackId;
  const rightId = f2.confirmedTracks.find((t) => t.bboxNormalized[0] > 0.5)?.trackId;
  assert.ok(leftId && rightId && leftId !== rightId);

  // Swap detection array order & nudge boxes slightly
  const f3 = tracker.processFrame({
    detections: [
      makeDet('pothole', 0.83, [0.76, 0.66, 0.16, 0.16]),
      makeDet('pothole', 0.84, [0.26, 0.66, 0.16, 0.16]),
    ],
    nowMs: 1700,
  });

  assert.equal(f3.confirmedTracks.find((t) => t.bboxNormalized[0] < 0.5)?.trackId, leftId);
  assert.equal(f3.confirmedTracks.find((t) => t.bboxNormalized[0] > 0.5)?.trackId, rightId);
  assert.equal(f3.totals.uniqueHazardEvents, 2);
});

test('Phase 2.2: stale tracks expire cleanly and newly appearing hazards get distinct IDs and alerts', () => {
  const tracker = new HazardStabilityTracker({
    minHitsToConfirm: 2,
    maxMissedFrames: 1,
    trackExpiryMs: 1000,
    highRiskCooldownMs: 3000,
  });

  const det1 = makeDet('pothole', 0.88, [0.5, 0.65, 0.35, 0.35]);
  tracker.processFrame({ detections: [det1], nowMs: 1000 });
  const firstConfirmed = tracker.processFrame({ detections: [det1], nowMs: 1350 });
  const firstId = firstConfirmed.confirmedTracks[0].trackId;

  // Miss 2 frames -> expired & cleared
  tracker.processFrame({ detections: [], nowMs: 1700 });
  const expired = tracker.processFrame({ detections: [], nowMs: 2500 });
  assert.equal(expired.activeTracks.length, 0);
  assert.equal(expired.alert.headline, 'ROAD CLEAR');

  // New hazard appears much later -> fresh track ID + fresh event & voice alert
  const det2 = makeDet('pothole', 0.89, [0.5, 0.65, 0.35, 0.35]);
  tracker.processFrame({ detections: [det2], nowMs: 5000 });
  const secondConfirmed = tracker.processFrame({ detections: [det2], nowMs: 5350 });
  assert.equal(secondConfirmed.confirmedTracks.length, 1);
  assert.notEqual(secondConfirmed.confirmedTracks[0].trackId, firstId);
  assert.equal(secondConfirmed.newlyConfirmedEvents.length, 1);
  assert.equal(secondConfirmed.shouldSpeak, true);
});

test('Phase 2.2: adaptive box smoothing dampens visual jitter without altering raw bboxNormalized or escalating risk over age', () => {
  // Small jitter: smoothed change should be attenuated (~0.45 alpha)
  const damped = smoothNormalizedBox([0.5, 0.6, 0.2, 0.2], [0.52, 0.61, 0.21, 0.2]);
  assert.ok(damped[0] > 0.5 && damped[0] < 0.515);

  // Large rapid shift (>= 0.08): fast adaptation (~0.8 alpha) avoids visual lag
  const responsive = smoothNormalizedBox([0.3, 0.5, 0.2, 0.2], [0.45, 0.5, 0.2, 0.2]);
  assert.ok(responsive[0] >= 0.41);

  const tracker = new HazardStabilityTracker({ minHitsToConfirm: 2 });
  const baseRaw = [0.5, 0.62, 0.3, 0.28];
  tracker.processFrame({
    detections: [makeDet('pothole', 0.85, baseRaw)],
    imageWidth: 640,
    imageHeight: 360,
    nowMs: 1000,
  });
  const f2 = tracker.processFrame({
    detections: [makeDet('pothole', 0.85, [0.52, 0.62, 0.3, 0.28])],
    imageWidth: 640,
    imageHeight: 360,
    nowMs: 1350,
  });

  // Raw detection coordinate preserved exactly on event & track, while smoothed visual box is damped
  assert.deepEqual(f2.confirmedTracks[0].bboxNormalized, [0.52, 0.62, 0.3, 0.28]);
  assert.deepEqual(f2.newlyConfirmedEvents[0].bboxNormalized, [0.52, 0.62, 0.3, 0.28]);
  assert.ok(f2.confirmedTracks[0].smoothedBboxNormalized[0] < 0.52);

  // Risk score stays bounded over 30+ frames of tracking
  const initialScore = f2.alert.riskScore;
  let finalFrame = f2;
  for (let frame = 0; frame < 30; frame += 1) {
    finalFrame = tracker.processFrame({
      detections: [makeDet('pothole', 0.85, [0.52, 0.62, 0.3, 0.28])],
      imageWidth: 640,
      imageHeight: 360,
      nowMs: 1700 + frame * 350,
    });
  }
  assert.equal(finalFrame.confirmedTracks[0].hits, 32);
  assert.equal(finalFrame.alert.riskScore, initialScore);
  assert.equal(finalFrame.totals.uniqueHazardEvents, 1);
});

function createFakeGeolocation() {
  let nextId = 1;
  let watchCount = 0;
  let clearedIds = [];
  let onSuccess = null;
  let onError = null;
  return {
    provider: {
      watchPosition(successCb, errorCb) {
        watchCount += 1;
        onSuccess = successCb;
        onError = errorCb ?? null;
        return nextId++;
      },
      clearWatch(id) {
        clearedIds.push(id);
      },
    },
    emitPosition(coords, timestamp = 1_700_000_000_000) {
      onSuccess?.({ coords, timestamp });
    },
    emitError(code, message = 'geo error') {
      onError?.({ code, message });
    },
    get watchCalls() {
      return watchCount;
    },
    get cleared() {
      return clearedIds;
    },
  };
}

test('Drive Mode GPS: permission granted, coordinate updates, weak accuracy, and single watcher cleanup', () => {
  let nowMs = 10_000;
  const fakeGeo = createFakeGeolocation();
  const controller = new DriveGeolocationController({
    provider: fakeGeo.provider,
    nowFn: () => nowMs,
  });

  // Initial OFF state
  assert.equal(
    evaluateGpsState({
      status: controller.getState().status,
      location: controller.getState().location,
      nowMs,
    }).hudLabel,
    'GPS OFF'
  );

  // Start watching -> GPS ACQUIRING; duplicate start does NOT create second watcher
  controller.start();
  controller.start();
  assert.equal(fakeGeo.watchCalls, 1);
  assert.equal(controller.hasActiveWatcher(), true);
  assert.equal(
    evaluateGpsState({
      status: controller.getState().status,
      location: controller.getState().location,
      nowMs,
    }).hudLabel,
    'GPS ACQUIRING'
  );

  // Fresh high-accuracy fix -> GPS ACTIVE + attaches valid location fields
  nowMs = 11_500;
  fakeGeo.emitPosition(
    { latitude: 12.971612, longitude: 77.594562, accuracy: 11.4 },
    1_700_000_001_500
  );
  let state = controller.getState();
  let evalState = evaluateGpsState({
    status: state.status,
    location: state.location,
    updatesStopped: state.updatesStopped,
    nowMs,
  });
  assert.equal(evalState.hudLabel, 'GPS ACTIVE');
  assert.equal(evalState.tone, 'success');
  assert.equal(formatCoordinate(state.location.latitude), '12.971612');

  // Coordinates update cleanly on subsequent position reading
  nowMs = 15_000;
  fakeGeo.emitPosition(
    { latitude: 12.972105, longitude: 77.595001, accuracy: 8.2 },
    1_700_000_005_000
  );
  state = controller.getState();
  assert.equal(state.location.latitude, 12.972105);
  assert.equal(state.location.longitude, 77.595001);

  const attached = buildHazardEventLocationFields(controller.getLatestUsableLocation(), {
    status: state.status,
    updatesStopped: state.updatesStopped,
    nowMs,
  });
  assert.equal(attached.latitude, 12.972105);
  assert.equal(attached.longitude, 77.595001);
  assert.equal(attached.location_accuracy_m, 8.2);
  assert.equal(attached.location_source, 'browser_geolocation');
  assert.ok(attached.location_captured_at);

  // Weak accuracy reading (> 50 m) -> GPS SIGNAL WEAK (amber)
  nowMs = 18_000;
  fakeGeo.emitPosition(
    { latitude: 12.9722, longitude: 77.5951, accuracy: 88.0 },
    1_700_000_008_000
  );
  state = controller.getState();
  evalState = evaluateGpsState({
    status: state.status,
    location: state.location,
    updatesStopped: state.updatesStopped,
    nowMs,
  });
  assert.equal(evalState.hudLabel, 'GPS SIGNAL WEAK');
  assert.equal(evalState.tone, 'amber');
  assert.equal(evalState.isWeakSignal, true);

  // Stopping Drive Mode cleans up watch and resets to GPS OFF
  controller.stop();
  assert.deepEqual(fakeGeo.cleared, [1]);
  assert.equal(controller.hasActiveWatcher(), false);
  assert.equal(controller.getLatestUsableLocation(), null);
  assert.equal(
    evaluateGpsState({
      status: controller.getState().status,
      location: controller.getState().location,
      nowMs,
    }).hudLabel,
    'GPS OFF'
  );
});

test('Drive Mode GPS: permission denied, unavailable provider/error, and stale timeout handling', () => {
  let nowMs = 20_000;
  const fakeGeo = createFakeGeolocation();
  const controller = new DriveGeolocationController({
    provider: fakeGeo.provider,
    nowFn: () => nowMs,
  });

  // Permission denied clears watch and yields null event location fields
  controller.start();
  fakeGeo.emitError(1, 'User denied Geolocation');
  let state = controller.getState();
  assert.equal(state.status, 'denied');
  assert.equal(fakeGeo.cleared.length, 1);
  assert.equal(
    evaluateGpsState({
      status: state.status,
      location: state.location,
      errorMessage: state.errorMessage,
      errorCode: state.errorCode,
      nowMs,
    }).hudLabel,
    'GPS UNAVAILABLE'
  );
  const noLocFields = buildHazardEventLocationFields(controller.getLatestUsableLocation(), {
    nowMs,
  });
  assert.deepEqual(noLocFields, {
    latitude: null,
    longitude: null,
    location_accuracy_m: null,
    location_captured_at: null,
    location_source: null,
  });

  // Position unavailable (code 2) after an active fix clears stale coordinates immediately
  controller.start();
  fakeGeo.emitPosition({ latitude: 12.9716, longitude: 77.5946, accuracy: 12 }, nowMs);
  assert.ok(controller.getLatestUsableLocation() !== null);

  nowMs += 2000;
  fakeGeo.emitError(2, 'Position unavailable');
  state = controller.getState();
  const unavailEval = evaluateGpsState({
    status: state.status,
    location: state.location,
    errorMessage: state.errorMessage,
    errorCode: state.errorCode,
    updatesStopped: state.updatesStopped,
    nowMs,
  });
  assert.equal(unavailEval.hudLabel, 'GPS UNAVAILABLE');
  assert.equal(unavailEval.shouldShowCoordinates, false);
  assert.equal(controller.getLatestUsableLocation(), null);

  // Updates stop / timeout (code 3) marks fix stale (never shown as live) and expires after cutoff
  controller.start();
  fakeGeo.emitPosition({ latitude: 12.975, longitude: 77.599, accuracy: 10 }, nowMs);
  nowMs += GPS_STALE_THRESHOLD_MS + 1000;
  fakeGeo.emitError(3, 'Timeout');
  state = controller.getState();
  const staleEval = evaluateGpsState({
    status: state.status,
    location: state.location,
    errorMessage: state.errorMessage,
    errorCode: state.errorCode,
    updatesStopped: state.updatesStopped,
    nowMs,
  });
  assert.equal(staleEval.hudLabel, 'GPS SIGNAL WEAK');
  assert.equal(staleEval.isStale, true);
  assert.equal(staleEval.usableLocation, null);
  assert.equal(formatGpsAge(staleEval.ageSeconds), '21s ago');

  // Beyond expiration timeout -> drops to GPS UNAVAILABLE & hides expired coordinates
  nowMs += GPS_EXPIRED_ON_TIMEOUT_MS;
  const expiredEval = evaluateGpsState({
    status: state.status,
    location: state.location,
    errorMessage: state.errorMessage,
    errorCode: state.errorCode,
    updatesStopped: state.updatesStopped,
    nowMs,
  });
  assert.equal(expiredEval.hudLabel, 'GPS UNAVAILABLE');
  assert.equal(expiredEval.shouldShowCoordinates, false);

  // Unsupported browser environment (provider === null)
  const unsupported = new DriveGeolocationController({ provider: null, nowFn: () => nowMs });
  unsupported.start();
  assert.equal(
    evaluateGpsState({
      status: unsupported.getState().status,
      location: unsupported.getState().location,
      errorMessage: unsupported.getState().errorMessage,
      nowMs,
    }).hudLabel,
    'GPS UNAVAILABLE'
  );
});

test('Drive Mode GPS: buildGoogleMapsUrl uses exact saved coordinates without navigation claims', () => {
  const url = buildGoogleMapsUrl(12.971612, 77.594562);
  assert.equal(
    url,
    'https://www.google.com/maps/search/?api=1&query=12.971612%2C77.594562'
  );
  assert.equal(buildGoogleMapsUrl(null, 77.594562), null);
  assert.equal(buildGoogleMapsUrl(12.971612, null), null);
  assert.equal(buildGoogleMapsUrl(95, 77.594562), null);
  assert.equal(buildGoogleMapsUrl(12.9, 190), null);
});
