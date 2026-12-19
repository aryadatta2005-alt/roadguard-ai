import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  History,
  Map as MapIcon,
  MapPin,
  Radar,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { ApiError } from '../../services/apiClient';
import {
  deleteDriveHazardEvent,
  listDriveHazardEvents,
} from '../../services/driveService';
import type { DriveHazardEventResponse, DynamicRiskLevel } from '../../types/drive';
import type { BackendDamageClassName } from '../../types/inspection';
import { buildGoogleMapsUrl, formatCoordinate } from '../../utils/driveGps';
import { groupDriveEventsBySession } from '../../utils/driveSessions';
import { formatTimestamp } from '../../utils/formatters';
import { DAMAGE_CLASS_LABELS, hasValidDriveCoordinates } from '../../utils/geoUtils';
import { Badge, type BadgeTone } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Card, CardHeader } from '../ui/Card';
import { ConfirmDialog } from '../ui/ConfirmDialog';

interface DriveSessionHistoryPanelProps {
  refreshTrigger: number;
}

const RISK_TONE: Record<DynamicRiskLevel, BadgeTone> = {
  LOW: 'success',
  MODERATE: 'amber',
  HIGH: 'danger',
};

export function DriveSessionHistoryPanel({
  refreshTrigger,
}: DriveSessionHistoryPanelProps) {
  const [events, setEvents] = useState<DriveHazardEventResponse[]>([]);
  const [totalCount, setTotalCount] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [localRefreshTick, setLocalRefreshTick] = useState(0);
  const [expandedSessions, setExpandedSessions] = useState<Record<string, boolean>>({});

  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DriveHazardEventResponse | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const requestSeqRef = useRef(0);

  const loadPersistedEvents = useCallback(() => {
    setLocalRefreshTick((t) => t + 1);
  }, []);

  useEffect(() => {
    const seq = ++requestSeqRef.current;
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    listDriveHazardEvents({ limit: 500 }, controller.signal)
      .then((res) => {
        if (seq !== requestSeqRef.current) return;
        setEvents(res.items);
        setTotalCount(res.total);
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (seq !== requestSeqRef.current) return;
        setError(
          err instanceof ApiError
            ? err.message
            : 'Unable to load saved Drive Mode session history.'
        );
      })
      .finally(() => {
        if (seq === requestSeqRef.current) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [refreshTrigger, localRefreshTick]);

  const sessions = useMemo(() => groupDriveEventsBySession(events), [events]);

  // Expand the newest session automatically when sessions load
  useEffect(() => {
    if (sessions.length === 0) return;
    const newestId = sessions[0].sessionId;
    setExpandedSessions((prev) =>
      Object.keys(prev).length === 0 ? { [newestId]: true } : prev
    );
  }, [sessions]);

  const toggleSession = useCallback((sessionId: string) => {
    setExpandedSessions((prev) => ({
      ...prev,
      [sessionId]: !prev[sessionId],
    }));
  }, []);

  const handleConfirmDelete = useCallback(async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteDriveHazardEvent(deleteTarget.event_id);
      const removedId = deleteTarget.event_id;
      setDeleteTarget(null);
      setActionNotice(`Confirmed Drive Mode hazard ${removedId} deleted.`);
      setEvents((prev) => prev.filter((ev) => ev.event_id !== removedId));
      setTotalCount((prev) => (prev !== null ? Math.max(0, prev - 1) : prev));
    } catch (err: unknown) {
      setDeleteError(
        err instanceof ApiError
          ? err.message
          : 'Failed to delete Drive Mode hazard event.'
      );
    } finally {
      setDeleting(false);
    }
  }, [deleteTarget, deleting]);

  return (
    <Card>
      <CardHeader
        title="Saved Drive Mode Sessions & Hazards"
        subtitle="Persisted hazards grouped by Drive session for post-drive review, map inspection, and cleanup"
        action={
          <div className="flex flex-wrap items-center gap-2">
            {totalCount !== null && !error ? (
              <Badge tone="neutral" className="tabular-nums">
                {sessions.length} {sessions.length === 1 ? 'Session' : 'Sessions'} ·{' '}
                {events.length} {events.length === 1 ? 'Hazard' : 'Hazards'}
              </Badge>
            ) : null}
            <Button
              variant="secondary"
              onClick={loadPersistedEvents}
              disabled={loading}
              className="min-h-8 px-3 py-1 text-xs"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              Refresh
            </Button>
          </div>
        }
      />

      {actionNotice ? (
        <div
          role="status"
          className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-100"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
            <span>{actionNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionNotice(null)}
            aria-label="Dismiss notification"
            className="text-emerald-200 hover:text-white"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-xl border border-red-500/40 bg-red-500/10 p-4 text-xs text-red-100 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" aria-hidden="true" />
            <div>
              <p className="font-semibold">Unable to load saved Drive Mode sessions</p>
              <p className="mt-0.5 text-red-200/90">{error}</p>
            </div>
          </div>
          <Button variant="secondary" onClick={loadPersistedEvents} className="shrink-0 text-xs">
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Retry
          </Button>
        </div>
      ) : loading && events.length === 0 ? (
        <div className="space-y-3" aria-busy="true" aria-label="Loading saved Drive sessions">
          {Array.from({ length: 2 }).map((_, idx) => (
            <div
              key={idx}
              className="animate-pulse rounded-xl border border-[#2b3240] bg-[#12151b] p-4"
            >
              <div className="h-4 w-48 rounded bg-[#1d222b]" />
              <div className="mt-2 h-3 w-72 rounded bg-[#1d222b]" />
            </div>
          ))}
        </div>
      ) : sessions.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#2b3240] bg-[#12151b] p-8 text-center">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-[#3d4659] bg-[#1d222b] text-[#94a3b8]">
            <History className="h-5 w-5" aria-hidden="true" />
          </div>
          <h3 className="mt-3 text-sm font-semibold text-[#f8fafc]">
            No Saved Drive Mode Sessions Yet
          </h3>
          <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-[#94a3b8]">
            Press Start Drive Mode to scan the road. Confirmed hazards from each session are automatically saved here for post-drive review.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {sessions.map((session) => {
            const isExpanded = Boolean(expandedSessions[session.sessionId]);
            const classEntries = Object.entries(session.hazardCounts) as Array<
              [BackendDamageClassName, number]
            >;
            const firstGpsEvent = session.events.find(hasValidDriveCoordinates) ?? null;
            const sessionMapsUrl = firstGpsEvent
              ? buildGoogleMapsUrl(firstGpsEvent.latitude, firstGpsEvent.longitude)
              : null;

            return (
              <div
                key={session.sessionId}
                className="overflow-hidden rounded-xl border border-[#2b3240] bg-[#12151b]"
              >
                {/* Session Header Row */}
                <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 font-mono text-xs font-bold text-amber-300">
                        <Radar className="h-3.5 w-3.5" aria-hidden="true" />
                        {session.sessionId}
                      </span>
                      <Badge tone={RISK_TONE[session.highestRiskLevel]}>
                        Peak: {session.highestRiskLevel} ({session.highestRiskScore.toFixed(0)}/100)
                      </Badge>
                      <Badge tone="neutral" className="tabular-nums">
                        {session.eventCount} {session.eventCount === 1 ? 'Hazard' : 'Hazards'}
                      </Badge>
                      <Badge
                        tone={session.gpsTaggedCount > 0 ? 'success' : 'neutral'}
                        className="tabular-nums"
                      >
                        <MapPin className="h-3 w-3" aria-hidden="true" />
                        {session.gpsTaggedCount > 0
                          ? `${session.gpsTaggedCount}/${session.eventCount} GPS`
                          : 'No GPS'}
                      </Badge>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#94a3b8]">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{formatTimestamp(session.latestDetectedAt)}</span>
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {classEntries.map(([clsName, count]) => (
                          <span
                            key={clsName}
                            className="rounded border border-[#2b3240] bg-[#161a21] px-2 py-0.5 text-[11px] text-[#cbd5e1]"
                          >
                            {DAMAGE_CLASS_LABELS[clsName] ?? clsName}: {count}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {session.gpsTaggedCount > 0 ? (
                      <Link
                        to="/map"
                        className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-[#3d4659] bg-[#1d222b] px-2.5 py-1 text-xs font-medium text-[#f8fafc] transition-colors hover:bg-[#232935]"
                      >
                        <MapIcon className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                        <span>Damage Map</span>
                      </Link>
                    ) : null}
                    {sessionMapsUrl ? (
                      <a
                        href={sessionMapsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-xs font-semibold text-amber-300 transition-colors hover:bg-amber-500/20"
                      >
                        <span>Google Maps</span>
                        <ExternalLink className="h-3 w-3" aria-hidden="true" />
                      </a>
                    ) : null}
                    <Button
                      variant="secondary"
                      onClick={() => toggleSession(session.sessionId)}
                      aria-expanded={isExpanded}
                      className="min-h-8 px-3 py-1 text-xs"
                    >
                      <span>{isExpanded ? 'Hide Hazards' : 'Review Hazards'}</span>
                      {isExpanded ? (
                        <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                    </Button>
                  </div>
                </div>

                {/* Expanded Session Hazard List */}
                {isExpanded ? (
                  <div className="border-t border-[#2b3240] bg-[#0f1115]/65 p-3">
                    <div className="hidden overflow-x-auto md:block">
                      <table className="w-full min-w-[48rem] border-collapse text-left text-xs">
                        <thead>
                          <tr className="border-b border-[#2b3240] text-[11px] uppercase tracking-wider text-[#94a3b8]">
                            <th scope="col" className="py-2 pe-3">Event ID</th>
                            <th scope="col" className="py-2 pe-3">Hazard Class</th>
                            <th scope="col" className="py-2 pe-3">Risk Level</th>
                            <th scope="col" className="py-2 pe-3 text-right">Confidence</th>
                            <th scope="col" className="py-2 pe-3">Location &amp; Accuracy</th>
                            <th scope="col" className="py-2 pe-3">Detected</th>
                            <th scope="col" className="py-2 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#2b3240]/60">
                          {session.events.map((ev) => {
                            const hasGps = hasValidDriveCoordinates(ev);
                            const mapsUrl = hasGps
                              ? buildGoogleMapsUrl(ev.latitude, ev.longitude)
                              : null;

                            return (
                              <tr key={ev.event_id} className="hover:bg-[#161a21]/80">
                                <td className="py-2.5 pe-3 font-mono text-amber-300">
                                  {ev.event_id}
                                </td>
                                <td className="py-2.5 pe-3 font-medium text-[#f8fafc]">
                                  {DAMAGE_CLASS_LABELS[ev.primary_class] ?? ev.primary_class}
                                </td>
                                <td className="py-2.5 pe-3">
                                  <Badge tone={RISK_TONE[ev.risk_level]}>
                                    {ev.risk_level} ({ev.risk_score.toFixed(0)})
                                  </Badge>
                                </td>
                                <td className="py-2.5 pe-3 text-right font-mono tabular-nums text-[#cbd5e1]">
                                  {(ev.peak_confidence * 100).toFixed(0)}%
                                </td>
                                <td className="py-2.5 pe-3 font-mono text-[#cbd5e1]">
                                  {hasGps ? (
                                    <div>
                                      {formatCoordinate(ev.latitude, 5)},{' '}
                                      {formatCoordinate(ev.longitude, 5)}
                                      {ev.location_accuracy_m !== null ? (
                                        <span className="ml-1.5 text-[11px] text-[#94a3b8]">
                                          (±{Math.round(ev.location_accuracy_m)} m)
                                        </span>
                                      ) : null}
                                    </div>
                                  ) : (
                                    <span className="font-sans text-[#94a3b8]">No GPS</span>
                                  )}
                                </td>
                                <td className="py-2.5 pe-3 text-[#94a3b8]">
                                  {formatTimestamp(ev.detected_at)}
                                </td>
                                <td className="py-2.5 text-right">
                                  <div className="inline-flex items-center gap-1.5">
                                    {mapsUrl ? (
                                      <a
                                        href={mapsUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex min-h-8 items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[11px] font-semibold text-amber-300 hover:bg-amber-500/20"
                                      >
                                        <span>View on Map</span>
                                        <ExternalLink className="h-3 w-3" aria-hidden="true" />
                                      </a>
                                    ) : null}
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setDeleteError(null);
                                        setDeleteTarget(ev);
                                      }}
                                      aria-label={`Delete hazard event ${ev.event_id}`}
                                      className="inline-flex min-h-8 items-center justify-center rounded-md border border-red-500/35 bg-red-500/10 px-2 py-1 text-red-300 transition-colors hover:bg-red-500/20"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {/* Mobile hazard cards */}
                    <ul className="space-y-2 md:hidden">
                      {session.events.map((ev) => {
                        const hasGps = hasValidDriveCoordinates(ev);
                        const mapsUrl = hasGps
                          ? buildGoogleMapsUrl(ev.latitude, ev.longitude)
                          : null;

                        return (
                          <li
                            key={`m-${ev.event_id}`}
                            className="flex flex-col gap-2 rounded-lg border border-[#2b3240] bg-[#161a21] p-3 text-xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div>
                                <div className="font-semibold text-[#f8fafc]">
                                  {DAMAGE_CLASS_LABELS[ev.primary_class] ?? ev.primary_class}
                                </div>
                                <div className="font-mono text-[11px] text-amber-300">
                                  {ev.event_id} · {(ev.peak_confidence * 100).toFixed(0)}% conf
                                </div>
                              </div>
                              <Badge tone={RISK_TONE[ev.risk_level]}>
                                {ev.risk_level} ({ev.risk_score.toFixed(0)})
                              </Badge>
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#94a3b8]">
                              <span>{formatTimestamp(ev.detected_at)}</span>
                              <div className="flex items-center gap-2">
                                {mapsUrl ? (
                                  <a
                                    href={mapsUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 font-semibold text-amber-300"
                                  >
                                    <span>Map</span>
                                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                                  </a>
                                ) : null}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDeleteError(null);
                                    setDeleteTarget(ev);
                                  }}
                                  aria-label={`Delete hazard event ${ev.event_id}`}
                                  className="inline-flex items-center gap-1 rounded border border-red-500/35 bg-red-500/10 px-2 py-1 text-red-300"
                                >
                                  <Trash2 className="h-3 w-3" aria-hidden="true" />
                                  <span>Delete</span>
                                </button>
                              </div>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete Drive Mode hazard event?"
        description={
          deleteTarget
            ? `This permanently deletes confirmed hazard event ${deleteTarget.event_id} (${
                DAMAGE_CLASS_LABELS[deleteTarget.primary_class] ?? deleteTarget.primary_class
              }) from session ${deleteTarget.session_id}.`
            : ''
        }
        confirmLabel="Delete Hazard"
        busy={deleting}
        errorMessage={deleteError}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => {
          if (!deleting) setDeleteTarget(null);
        }}
      />
    </Card>
  );
}
