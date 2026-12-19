import type {
  DriveRiskAssessment,
  DynamicRiskLevel,
} from '../types/drive';
import type {
  BackendDamageClassName,
  BackendSeverityLevel,
  DetectionItem,
  SeverityAssessment,
} from '../types/inspection';

export type TrackLifecycleState = 'TRACKING' | 'CONFIRMED' | 'LOST';

export interface TrackedHazard {
  trackId: string;
  className: BackendDamageClassName;
  bboxNormalized: [number, number, number, number];
  previousBboxNormalized: [number, number, number, number] | null;
  smoothedBboxNormalized: [number, number, number, number];
  bboxXyxy: [number, number, number, number];
  smoothedBboxXyxy: [number, number, number, number];
  hits: number;
  consecutiveDetections: number;
  missedFrames: number;
  firstSeenAt: number;
  lastSeenAt: number;
  confirmed: boolean;
  state: TrackLifecycleState;
  lastAlertAt: number | null;
  peakConfidence: number;
  latestConfidence: number;
  riskScore: number;
  riskLevel: DynamicRiskLevel;
  latestBackendRisk: DriveRiskAssessment | null;
}

export interface ConfirmedUniqueHazardEvent {
  trackId: string;
  primaryClass: BackendDamageClassName;
  hazardClasses: BackendDamageClassName[];
  bboxNormalized: [number, number, number, number];
  consecutiveFrames: number;
  detectionCount: number;
  peakConfidence: number;
  severityLevel: BackendSeverityLevel;
  riskScore: number;
  riskLevel: DynamicRiskLevel;
  riskExplanation: string;
  confirmedAt: number;
}

export type DriveHeadline =
  | 'ROAD CLEAR'
  | 'POTHOLE DETECTED'
  | 'ROAD DAMAGE DETECTED'
  | 'CRACK DETECTED'
  | 'MULTIPLE ROAD HAZARDS'
  | 'LOW RISK HAZARD';

export interface ActiveDriverAlert {
  level: 'clear' | 'low' | 'warning' | 'critical';
  headline: DriveHeadline;
  detail: string;
  spokenMessage: string | null;
  primaryClass: BackendDamageClassName | null;
  confirmedCount: number;
  riskLevel: DynamicRiskLevel | null;
  riskScore: number | null;
  confidence: number | null;
  explanation: string | null;
  trackingState: TrackLifecycleState | null;
  primaryTrackId: string | null;
}

export interface StabilityFrameOutput {
  confirmedTracks: TrackedHazard[];
  activeTracks: TrackedHazard[];
  newlyConfirmedEvents: ConfirmedUniqueHazardEvent[];
  alert: ActiveDriverAlert;
  shouldSpeak: boolean;
  spokenText: string | null;
  spokenPriority: 'normal' | 'high';
  totals: {
    uniqueHazardEvents: number;
    confirmedDetections: number;
    potholesDetected: number;
    cracksDetected: number;
    otherDamageDetected: number;
  };
}

export interface StabilityConfig {
  minHitsToConfirm?: number;
  maxMissedFrames?: number;
  trackExpiryMs?: number;
  matchIoUThreshold?: number;
  matchDistanceThreshold?: number;
  smoothingAlpha?: number;
  fastMoveAlpha?: number;
  fastMoveDistanceThreshold?: number;
  lowRiskCooldownMs?: number;
  moderateRiskCooldownMs?: number;
  highRiskCooldownMs?: number;
}

const CLASS_PRIORITY: Record<BackendDamageClassName, number> = {
  pothole: 4,
  alligator_crack: 3,
  transverse_crack: 2,
  longitudinal_crack: 1,
};

const FALLBACK_CLASS_BASE: Record<BackendDamageClassName, number> = {
  pothole: 35,
  alligator_crack: 22,
  transverse_crack: 15,
  longitudinal_crack: 10,
};

export function classifyDynamicRiskLevel(score: number): DynamicRiskLevel {
  if (score < 35) return 'LOW';
  if (score < 70) return 'MODERATE';
  return 'HIGH';
}

export function smoothNormalizedBox(
  prevSmoothed: [number, number, number, number],
  nextRaw: [number, number, number, number],
  options: {
    baseAlpha?: number;
    fastAlpha?: number;
    fastMoveThreshold?: number;
  } = {}
): [number, number, number, number] {
  const baseAlpha = options.baseAlpha ?? 0.45;
  const fastAlpha = options.fastAlpha ?? 0.8;
  const fastThreshold = options.fastMoveThreshold ?? 0.08;

  const centerDist = Math.hypot(nextRaw[0] - prevSmoothed[0], nextRaw[1] - prevSmoothed[1]);
  const sizeDelta = Math.max(
    Math.abs(nextRaw[2] - prevSmoothed[2]),
    Math.abs(nextRaw[3] - prevSmoothed[3])
  );
  const alpha =
    centerDist >= fastThreshold || sizeDelta >= fastThreshold ? fastAlpha : baseAlpha;

  return [
    Math.max(0, Math.min(1, alpha * nextRaw[0] + (1 - alpha) * prevSmoothed[0])),
    Math.max(0, Math.min(1, alpha * nextRaw[1] + (1 - alpha) * prevSmoothed[1])),
    Math.max(0, Math.min(1, alpha * nextRaw[2] + (1 - alpha) * prevSmoothed[2])),
    Math.max(0, Math.min(1, alpha * nextRaw[3] + (1 - alpha) * prevSmoothed[3])),
  ];
}

export function normalizedToPixelXyxy(
  normBox: [number, number, number, number],
  imageWidth: number,
  imageHeight: number
): [number, number, number, number] {
  const [xc, yc, w, h] = normBox;
  const x1 = Math.max(0, (xc - w / 2) * imageWidth);
  const y1 = Math.max(0, (yc - h / 2) * imageHeight);
  const x2 = Math.min(imageWidth, (xc + w / 2) * imageWidth);
  const y2 = Math.min(imageHeight, (yc + h / 2) * imageHeight);
  return [x1, y1, x2, y2];
}

export function applyBoundedConfirmationRisk(params: {
  backendRisk: DriveRiskAssessment | null | undefined;
  track: TrackedHazard;
}): {
  riskScore: number;
  riskLevel: DynamicRiskLevel;
  confidence: number;
  explanation: string;
} {
  const { backendRisk, track } = params;
  const conf = Math.max(0, Math.min(1, track.latestConfidence));

  if (backendRisk) {
    let score = backendRisk.risk_score;
    // Apply bounded +6.0 stability confirmation bonus at most once (never grows with duration).
    if (!backendRisk.persistence.stability_applied && track.confirmed) {
      score += 6.0;
      if (conf < 0.25 && score > 34.0) {
        score = 34.0;
      } else if (conf < 0.4 && score > 55.0) {
        score = 55.0;
      }
      score = Math.round(Math.max(0, Math.min(100, score)) * 10) / 10;
    }

    const level = classifyDynamicRiskLevel(score);
    const hasConfirmedNote = backendRisk.explanation.includes('confirmed across frames');
    const explanation =
      track.confirmed && !hasConfirmedNote
        ? backendRisk.explanation.replace(/\.$/, ', confirmed across frames.')
        : backendRisk.explanation;

    return {
      riskScore: score,
      riskLevel: level,
      confidence: conf,
      explanation,
    };
  }

  // Fallback mirror when backend risk_assessment is absent (e.g. unit test fixtures)
  const [xc, yc, w, h] = track.bboxNormalized;
  const area = Math.max(0, Math.min(1, w * h));
  const sizeScore = 20 * Math.min(1, Math.sqrt(area / 0.2));
  const hx = Math.max(0, 1 - Math.abs(xc - 0.5) / 0.5);
  const vy =
    yc >= 0.35 && yc <= 0.9
      ? 1
      : yc < 0.35
        ? Math.max(0.35, yc / 0.35)
        : Math.max(0.7, 1 - (yc - 0.9) * 3);
  const posScore = 17 * hx * vy;
  const stabilityScore = track.confirmed ? 6 : 0;
  let score =
    FALLBACK_CLASS_BASE[track.className] +
    18 * conf +
    sizeScore +
    posScore +
    stabilityScore;

  if (conf < 0.25 && score > 34) score = 34;
  else if (conf < 0.4 && score > 55) score = 55;

  const finalScore = Math.round(Math.max(0, Math.min(100, score)) * 10) / 10;
  const riskLevel = classifyDynamicRiskLevel(finalScore);
  const readableClass = track.className.replace('_', ' ');
  return {
    riskScore: finalScore,
    riskLevel,
    confidence: conf,
    explanation: `${readableClass.charAt(0).toUpperCase()}${readableClass.slice(1)} (${Math.round(conf * 100)}% confidence), confirmed across frames.`,
  };
}

export function computeNormalizedIoU(
  a: [number, number, number, number],
  b: [number, number, number, number]
): number {
  const ax1 = a[0] - a[2] / 2;
  const ay1 = a[1] - a[3] / 2;
  const ax2 = a[0] + a[2] / 2;
  const ay2 = a[1] + a[3] / 2;

  const bx1 = b[0] - b[2] / 2;
  const by1 = b[1] - b[3] / 2;
  const bx2 = b[0] + b[2] / 2;
  const by2 = b[1] + b[3] / 2;

  const interX1 = Math.max(ax1, bx1);
  const interY1 = Math.max(ay1, by1);
  const interX2 = Math.min(ax2, bx2);
  const interY2 = Math.min(ay2, by2);

  const interArea = Math.max(0, interX2 - interX1) * Math.max(0, interY2 - interY1);
  if (interArea <= 0) return 0;

  const areaA = Math.max(0, a[2]) * Math.max(0, a[3]);
  const areaB = Math.max(0, b[2]) * Math.max(0, b[3]);
  const union = areaA + areaB - interArea;
  return union > 0 ? interArea / union : 0;
}

export function computeNormalizedCenterDistance(
  a: [number, number, number, number],
  b: [number, number, number, number]
): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

function classifyTrackBucket(
  className: BackendDamageClassName
): 'pothole' | 'crack' | 'other' {
  if (className === 'pothole') return 'pothole';
  if (className === 'longitudinal_crack' || className === 'transverse_crack') {
    return 'crack';
  }
  return 'other';
}

function inferImageDimensions(det: DetectionItem): { width: number; height: number } {
  const nw = det.bbox_normalized[2];
  const nh = det.bbox_normalized[3];
  const pw = det.bbox_xyxy[2] - det.bbox_xyxy[0];
  const ph = det.bbox_xyxy[3] - det.bbox_xyxy[1];
  const width = nw > 0.001 && pw > 0 ? Math.round(pw / nw) : 640;
  const height = nh > 0.001 && ph > 0 ? Math.round(ph / nh) : 360;
  return { width: Math.max(1, width), height: Math.max(1, height) };
}

export class HazardStabilityTracker {
  private readonly minHitsToConfirm: number;
  private readonly maxMissedFrames: number;
  private readonly trackExpiryMs: number;
  private readonly matchIoUThreshold: number;
  private readonly matchDistanceThreshold: number;
  private readonly smoothingAlpha: number;
  private readonly fastMoveAlpha: number;
  private readonly fastMoveDistanceThreshold: number;
  private readonly lowRiskCooldownMs: number;
  private readonly moderateRiskCooldownMs: number;
  private readonly highRiskCooldownMs: number;

  private tracks: TrackedHazard[] = [];
  private nextTrackSeq = 1;
  private lastLevelSpokenAt: Record<string, number> = {};

  private uniqueHazardEvents = 0;
  private confirmedDetections = 0;
  private potholesDetected = 0;
  private cracksDetected = 0;
  private otherDamageDetected = 0;

  constructor(config: StabilityConfig = {}) {
    this.minHitsToConfirm = config.minHitsToConfirm ?? 2;
    this.maxMissedFrames = config.maxMissedFrames ?? 2;
    this.trackExpiryMs = config.trackExpiryMs ?? 1800;
    this.matchIoUThreshold = config.matchIoUThreshold ?? 0.2;
    this.matchDistanceThreshold = config.matchDistanceThreshold ?? 0.18;
    this.smoothingAlpha = config.smoothingAlpha ?? 0.45;
    this.fastMoveAlpha = config.fastMoveAlpha ?? 0.8;
    this.fastMoveDistanceThreshold = config.fastMoveDistanceThreshold ?? 0.08;
    this.lowRiskCooldownMs = config.lowRiskCooldownMs ?? 8000;
    this.moderateRiskCooldownMs = config.moderateRiskCooldownMs ?? 6000;
    this.highRiskCooldownMs = config.highRiskCooldownMs ?? 4500;
  }

  reset(): void {
    this.tracks = [];
    this.nextTrackSeq = 1;
    this.lastLevelSpokenAt = {};
    this.uniqueHazardEvents = 0;
    this.confirmedDetections = 0;
    this.potholesDetected = 0;
    this.cracksDetected = 0;
    this.otherDamageDetected = 0;
  }

  processFrame(params: {
    detections: DetectionItem[];
    detectionRisks?: DriveRiskAssessment[];
    severity?: SeverityAssessment | null;
    imageWidth?: number;
    imageHeight?: number;
    nowMs: number;
  }): StabilityFrameOutput {
    const {
      detections,
      detectionRisks = [],
      severity,
      imageWidth,
      imageHeight,
      nowMs,
    } = params;

    // Step 1: Prune tracks that exceeded expiry timeout or missed-frame limit
    this.tracks = this.tracks.filter(
      (track) =>
        track.missedFrames <= this.maxMissedFrames &&
        nowMs - track.lastSeenAt <= this.trackExpiryMs
    );

    // Step 2: Global sorted best-pair bipartite association across same-class tracks
    interface CandidateMatch {
      detIdx: number;
      trackIdx: number;
      score: number;
    }

    const candidates: CandidateMatch[] = [];
    detections.forEach((det, detIdx) => {
      this.tracks.forEach((track, trackIdx) => {
        if (track.className !== det.class_name) return;

        // Predict gentle center offset from recent motion if available
        let refBox = track.bboxNormalized;
        if (track.previousBboxNormalized && track.missedFrames === 0) {
          const dx = track.bboxNormalized[0] - track.previousBboxNormalized[0];
          const dy = track.bboxNormalized[1] - track.previousBboxNormalized[1];
          refBox = [
            Math.max(0, Math.min(1, track.bboxNormalized[0] + dx * 0.5)),
            Math.max(0, Math.min(1, track.bboxNormalized[1] + dy * 0.5)),
            track.bboxNormalized[2],
            track.bboxNormalized[3],
          ];
        }

        const iouDirect = computeNormalizedIoU(track.bboxNormalized, det.bbox_normalized);
        const iouPred = computeNormalizedIoU(refBox, det.bbox_normalized);
        const iou = Math.max(iouDirect, iouPred);

        const distDirect = computeNormalizedCenterDistance(
          track.bboxNormalized,
          det.bbox_normalized
        );
        const distPred = computeNormalizedCenterDistance(refBox, det.bbox_normalized);
        const dist = Math.min(distDirect, distPred);

        if (iou >= this.matchIoUThreshold || dist <= this.matchDistanceThreshold) {
          const distNorm = Math.max(0, 1 - dist / this.matchDistanceThreshold);
          const score =
            iou * 2.5 +
            distNorm * 1.2 +
            det.confidence * 0.25 +
            (track.confirmed ? 0.15 : 0) -
            track.missedFrames * 0.12;
          candidates.push({ detIdx, trackIdx, score });
        }
      });
    });

    candidates.sort((a, b) => b.score - a.score);

    const matchedDetIndices = new Set<number>();
    const matchedTrackIndices = new Set<number>();
    const detToTrackMap = new Map<number, number>();

    for (const pair of candidates) {
      if (
        matchedDetIndices.has(pair.detIdx) ||
        matchedTrackIndices.has(pair.trackIdx)
      ) {
        continue;
      }
      matchedDetIndices.add(pair.detIdx);
      matchedTrackIndices.add(pair.trackIdx);
      detToTrackMap.set(pair.detIdx, pair.trackIdx);
    }

    const newlyConfirmedTracks: TrackedHazard[] = [];

    // Step 3: Update matched tracks or spawn new tracks
    detections.forEach((det, detIdx) => {
      const detRisk = detectionRisks[detIdx] ?? null;
      const dims =
        imageWidth && imageHeight
          ? { width: imageWidth, height: imageHeight }
          : inferImageDimensions(det);

      const matchedIdx = detToTrackMap.get(detIdx);
      if (matchedIdx !== undefined) {
        const track = this.tracks[matchedIdx];
        track.previousBboxNormalized = [...track.bboxNormalized];
        track.bboxNormalized = [...det.bbox_normalized];
        track.smoothedBboxNormalized = smoothNormalizedBox(
          track.smoothedBboxNormalized,
          det.bbox_normalized,
          {
            baseAlpha: this.smoothingAlpha,
            fastAlpha: this.fastMoveAlpha,
            fastMoveThreshold: this.fastMoveDistanceThreshold,
          }
        );
        track.bboxXyxy = [...det.bbox_xyxy];
        track.smoothedBboxXyxy = normalizedToPixelXyxy(
          track.smoothedBboxNormalized,
          dims.width,
          dims.height
        );
        track.hits += 1;
        track.consecutiveDetections =
          track.missedFrames === 0 ? track.consecutiveDetections + 1 : 1;
        track.missedFrames = 0;
        track.lastSeenAt = nowMs;
        track.latestConfidence = det.confidence;
        track.peakConfidence = Math.max(track.peakConfidence, det.confidence);
        track.latestBackendRisk = detRisk;

        const wasConfirmed = track.confirmed;
        if (!wasConfirmed && track.hits >= this.minHitsToConfirm) {
          track.confirmed = true;
          newlyConfirmedTracks.push(track);
        }
        track.state = track.confirmed ? 'CONFIRMED' : 'TRACKING';

        const evaluated = applyBoundedConfirmationRisk({
          backendRisk: detRisk,
          track,
        });
        track.riskScore = evaluated.riskScore;
        track.riskLevel = evaluated.riskLevel;
      } else {
        const confirmed = this.minHitsToConfirm <= 1;
        const rawNorm: [number, number, number, number] = [...det.bbox_normalized];
        const created: TrackedHazard = {
          trackId: `TRK-${this.nextTrackSeq++}`,
          className: det.class_name,
          bboxNormalized: rawNorm,
          previousBboxNormalized: null,
          smoothedBboxNormalized: [...rawNorm],
          bboxXyxy: [...det.bbox_xyxy],
          smoothedBboxXyxy: [...det.bbox_xyxy],
          hits: 1,
          consecutiveDetections: 1,
          missedFrames: 0,
          firstSeenAt: nowMs,
          lastSeenAt: nowMs,
          confirmed,
          state: confirmed ? 'CONFIRMED' : 'TRACKING',
          lastAlertAt: null,
          peakConfidence: det.confidence,
          latestConfidence: det.confidence,
          riskScore: 0,
          riskLevel: 'LOW',
          latestBackendRisk: detRisk,
        };
        const evaluated = applyBoundedConfirmationRisk({
          backendRisk: detRisk,
          track: created,
        });
        created.riskScore = evaluated.riskScore;
        created.riskLevel = evaluated.riskLevel;

        this.tracks.push(created);
        if (confirmed) {
          newlyConfirmedTracks.push(created);
        }
      }
    });

    // Step 4: Mark unmatched tracks as LOST (brief gap tolerance) and prune stale ones
    this.tracks.forEach((track, idx) => {
      if (!matchedTrackIndices.has(idx) && track.lastSeenAt !== nowMs) {
        track.missedFrames += 1;
        track.consecutiveDetections = 0;
        track.state = 'LOST';
      }
    });
    this.tracks = this.tracks.filter(
      (track) =>
        track.missedFrames <= this.maxMissedFrames &&
        nowMs - track.lastSeenAt <= this.trackExpiryMs
    );

    const activeConfirmed = this.tracks.filter(
      (track) => track.confirmed && track.missedFrames === 0
    );
    const lostConfirmed = this.tracks.filter(
      (track) => track.confirmed && track.missedFrames > 0
    );

    // Step 5: Emit unique hazard event records ONCE per newly confirmed track
    const newlyConfirmedEvents: ConfirmedUniqueHazardEvent[] = [];
    for (const track of newlyConfirmedTracks) {
      this.uniqueHazardEvents += 1;
      this.confirmedDetections += 1;
      const bucket = classifyTrackBucket(track.className);
      if (bucket === 'pothole') this.potholesDetected += 1;
      else if (bucket === 'crack') this.cracksDetected += 1;
      else this.otherDamageDetected += 1;

      const distinctClasses = Array.from(
        new Set(activeConfirmed.map((item) => item.className))
      );
      if (!distinctClasses.includes(track.className)) {
        distinctClasses.unshift(track.className);
      }

      const evaluated = applyBoundedConfirmationRisk({
        backendRisk: track.latestBackendRisk,
        track,
      });

      newlyConfirmedEvents.push({
        trackId: track.trackId,
        primaryClass: track.className,
        hazardClasses: distinctClasses,
        bboxNormalized: [...track.bboxNormalized],
        consecutiveFrames: track.hits,
        detectionCount: Math.max(1, activeConfirmed.length),
        peakConfidence: track.peakConfidence,
        severityLevel:
          severity?.severity_level ??
          (evaluated.riskLevel === 'HIGH'
            ? 'HIGH'
            : evaluated.riskLevel === 'MODERATE'
              ? 'MEDIUM'
              : 'LOW'),
        riskScore: evaluated.riskScore,
        riskLevel: evaluated.riskLevel,
        riskExplanation: evaluated.explanation,
        confirmedAt: nowMs,
      });
    }

    // Check candidate TRACKING status when nothing is confirmed yet
    const candidateTracking = this.tracks.filter((track) => !track.confirmed);

    if (activeConfirmed.length === 0) {
      // Hold reacquisition warning briefly without firing new voice alerts if a confirmed hazard just blinked
      if (lostConfirmed.length > 0) {
        const topLost = [...lostConfirmed].sort((a, b) => b.riskScore - a.riskScore)[0];
        return {
          confirmedTracks: [],
          activeTracks: [...this.tracks],
          newlyConfirmedEvents,
          alert: {
            level:
              topLost.riskLevel === 'HIGH'
                ? 'critical'
                : topLost.riskLevel === 'MODERATE'
                  ? 'warning'
                  : 'low',
            headline:
              topLost.riskLevel === 'LOW'
                ? 'LOW RISK HAZARD'
                : topLost.className === 'pothole'
                  ? 'POTHOLE DETECTED'
                  : topLost.className === 'alligator_crack'
                    ? 'ROAD DAMAGE DETECTED'
                    : 'CRACK DETECTED',
            detail: `Reacquiring ${topLost.className.replace('_', ' ')} (${topLost.trackId})`,
            spokenMessage: null,
            primaryClass: topLost.className,
            confirmedCount: 0,
            riskLevel: topLost.riskLevel,
            riskScore: topLost.riskScore,
            confidence: topLost.latestConfidence,
            explanation: `Holding track ${topLost.trackId} briefly across missed frame.`,
            trackingState: 'LOST',
            primaryTrackId: topLost.trackId,
          },
          shouldSpeak: false,
          spokenText: null,
          spokenPriority: 'normal',
          totals: this.getTotals(),
        };
      }

      return {
        confirmedTracks: [],
        activeTracks: [...this.tracks],
        newlyConfirmedEvents,
        alert: {
          level: 'clear',
          headline: 'ROAD CLEAR',
          detail:
            candidateTracking.length > 0
              ? `Tracking ${candidateTracking.length} unconfirmed candidate detection${
                  candidateTracking.length === 1 ? '' : 's'
                }…`
              : 'Live scan active — no confirmed road hazards in view.',
          spokenMessage: null,
          primaryClass: null,
          confirmedCount: 0,
          riskLevel: null,
          riskScore: null,
          confidence: null,
          explanation: null,
          trackingState: candidateTracking.length > 0 ? 'TRACKING' : null,
          primaryTrackId: candidateTracking[0]?.trackId ?? null,
        },
        shouldSpeak: false,
        spokenText: null,
        spokenPriority: 'normal',
        totals: this.getTotals(),
      };
    }

    // Step 6: Rank confirmed active hazards by dynamic risk score, then class priority
    const evaluatedTracks = activeConfirmed.map((track) => ({
      track,
      risk: applyBoundedConfirmationRisk({
        backendRisk: track.latestBackendRisk,
        track,
      }),
    }));

    evaluatedTracks.sort(
      (a, b) =>
        b.risk.riskScore - a.risk.riskScore ||
        CLASS_PRIORITY[b.track.className] - CLASS_PRIORITY[a.track.className]
    );

    const top = evaluatedTracks[0];
    const uniqueClasses = Array.from(
      new Set(evaluatedTracks.map((entry) => entry.track.className))
    );
    const isMultiple =
      evaluatedTracks.length >= 2 &&
      (uniqueClasses.length >= 2 || evaluatedTracks.length >= 3);

    const riskLevel = top.risk.riskLevel;
    const riskScore = top.risk.riskScore;

    let headline: DriveHeadline;
    if (riskLevel === 'LOW') {
      headline = 'LOW RISK HAZARD';
    } else if (isMultiple) {
      headline = 'MULTIPLE ROAD HAZARDS';
    } else if (top.track.className === 'pothole') {
      headline = 'POTHOLE DETECTED';
    } else if (top.track.className === 'alligator_crack') {
      headline = 'ROAD DAMAGE DETECTED';
    } else {
      headline = 'CRACK DETECTED';
    }

    let spokenMessage: string;
    let cooldownMs: number;
    let level: ActiveDriverAlert['level'];

    if (riskLevel === 'HIGH') {
      spokenMessage = 'Warning. Significant road hazard detected.';
      cooldownMs = this.highRiskCooldownMs;
      level = 'critical';
    } else if (riskLevel === 'MODERATE') {
      spokenMessage = 'Caution. Road damage detected.';
      cooldownMs = this.moderateRiskCooldownMs;
      level = 'warning';
    } else {
      spokenMessage = 'Road hazard detected.';
      cooldownMs = this.lowRiskCooldownMs;
      level = 'low';
    }

    const hasFreshTrackForAlert = evaluatedTracks.some(
      ({ track }) =>
        track.lastAlertAt === null || nowMs - track.lastAlertAt >= cooldownMs
    );
    const lastLevelSpoken = this.lastLevelSpokenAt[riskLevel] ?? null;
    const categoryCooldownElapsed =
      lastLevelSpoken === null || nowMs - lastLevelSpoken >= cooldownMs;

    const shouldSpeak = hasFreshTrackForAlert && categoryCooldownElapsed;
    if (shouldSpeak) {
      this.lastLevelSpokenAt[riskLevel] = nowMs;
      for (const { track } of evaluatedTracks) {
        track.lastAlertAt = nowMs;
      }
    }

    return {
      confirmedTracks: evaluatedTracks.map((entry) => entry.track),
      activeTracks: [...this.tracks],
      newlyConfirmedEvents,
      alert: {
        level,
        headline,
        detail: `${evaluatedTracks.length} confirmed hazard${evaluatedTracks.length === 1 ? '' : 's'} (${uniqueClasses
          .map((cls) => cls.replace('_', ' '))
          .join(', ')})`,
        spokenMessage,
        primaryClass: top.track.className,
        confirmedCount: evaluatedTracks.length,
        riskLevel,
        riskScore,
        confidence: top.risk.confidence,
        explanation: top.risk.explanation,
        trackingState: 'CONFIRMED',
        primaryTrackId: top.track.trackId,
      },
      shouldSpeak,
      spokenText: shouldSpeak ? spokenMessage : null,
      spokenPriority: riskLevel === 'HIGH' ? 'high' : 'normal',
      totals: this.getTotals(),
    };
  }

  private getTotals() {
    return {
      uniqueHazardEvents: this.uniqueHazardEvents,
      confirmedDetections: this.confirmedDetections,
      potholesDetected: this.potholesDetected,
      cracksDetected: this.cracksDetected,
      otherDamageDetected: this.otherDamageDetected,
    };
  }
}
