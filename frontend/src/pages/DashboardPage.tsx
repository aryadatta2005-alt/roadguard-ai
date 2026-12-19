import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  ClipboardCheck,
  Gauge,
  Radar,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { DamageDistributionChart } from '../components/charts/DamageDistributionChart';
import { SeverityDistributionChart } from '../components/charts/SeverityDistributionChart';
import { KpiCard } from '../components/dashboard/KpiCard';
import { PriorityListCard } from '../components/dashboard/PriorityListCard';
import { RecentInspectionsCard } from '../components/dashboard/RecentInspectionsCard';
import { SystemStatusCard } from '../components/dashboard/SystemStatusCard';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import type { UseHealthCheckResult } from '../hooks/useHealthCheck';
import { getAnalyticsSummary } from '../services/analyticsService';
import { ApiError } from '../services/apiClient';
import type { AnalyticsSummaryResponse } from '../types/analytics';

interface DashboardPageProps {
  healthState: UseHealthCheckResult;
}

function DashboardSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading dashboard analytics">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, idx) => (
          <Card key={idx} className="animate-pulse space-y-3 p-5">
            <div className="h-3 w-28 rounded bg-[#1d222b]" />
            <div className="h-7 w-20 rounded bg-[#1d222b]" />
            <div className="h-3 w-36 rounded bg-[#1d222b]" />
          </Card>
        ))}
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="animate-pulse p-5">
          <div className="h-64 rounded-lg bg-[#12151b]" />
        </Card>
        <Card className="animate-pulse p-5">
          <div className="h-64 rounded-lg bg-[#12151b]" />
        </Card>
      </div>
      <div className="grid gap-6 xl:grid-cols-[2fr_1fr]">
        <Card className="animate-pulse p-5">
          <div className="h-56 rounded-lg bg-[#12151b]" />
        </Card>
        <Card className="animate-pulse p-5">
          <div className="h-56 rounded-lg bg-[#12151b]" />
        </Card>
      </div>
    </div>
  );
}

export function DashboardPage({ healthState }: DashboardPageProps) {
  const [summary, setSummary] = useState<AnalyticsSummaryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const requestSeqRef = useRef(0);

  const handleRefresh = useCallback(() => {
    setRefreshTick((t) => t + 1);
  }, []);

  useEffect(() => {
    const seq = ++requestSeqRef.current;
    const controller = new AbortController();

    setLoading(true);
    setError(null);

    getAnalyticsSummary(controller.signal)
      .then((response) => {
        if (seq !== requestSeqRef.current) return;
        setSummary(response);
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (seq !== requestSeqRef.current) return;
        setError(
          err instanceof ApiError
            ? err.message
            : 'Unable to load dashboard analytics from the backend.'
        );
      })
      .finally(() => {
        if (seq === requestSeqRef.current) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [refreshTick]);

  const hasValidConfidence =
    summary !== null &&
    summary.average_confidence !== null &&
    summary.confidence_sample_count > 0;

  return (
    <div className="space-y-6">
      <SystemStatusCard healthState={healthState} />

      {/* Action Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold tracking-tight text-[#f8fafc]">
            Road Intelligence Overview
          </h2>
          <p className="text-xs text-[#94a3b8]">
            Aggregated telemetry across your authenticated photo inspections and Drive Mode sessions.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Link
            to="/inspect"
            className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-[#3d4659] bg-[#1d222b] px-3.5 py-2 text-xs font-semibold text-[#f8fafc] transition-colors hover:bg-[#232935]"
          >
            <Camera className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
            New Inspection
          </Link>
          <Link
            to="/drive"
            className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-amber-400/60 bg-[#f59e0b] px-3.5 py-2 text-xs font-semibold text-[#0f1115] transition-colors hover:bg-[#fbbf24]"
          >
            <Radar className="h-3.5 w-3.5" aria-hidden="true" />
            Start Drive Mode
          </Link>
          <Button
            variant="secondary"
            onClick={handleRefresh}
            disabled={loading}
            className="min-h-9 px-3 py-2 text-xs"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            Refresh
          </Button>
        </div>
      </div>

      {/* API Error State */}
      {error ? (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-xl border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-100 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle
              className="mt-0.5 h-5 w-5 shrink-0 text-red-400"
              aria-hidden="true"
            />
            <div>
              <p className="font-semibold">Failed to load your dashboard analytics</p>
              <p className="mt-0.5 text-xs text-red-200/90">{error}</p>
            </div>
          </div>
          <Button variant="secondary" onClick={handleRefresh} className="shrink-0 text-xs">
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Retry
          </Button>
        </div>
      ) : null}

      {/* Initial Loading Skeleton */}
      {loading && !summary ? <DashboardSkeleton /> : null}

      {/* Empty State for New Users (No Zero-Filled Charts) */}
      {!loading && !error && summary && !summary.has_any_data ? (
        <Card className="border-dashed border-[#3d4659] py-12 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-amber-500/40 bg-amber-500/15 text-amber-400">
            <ShieldAlert className="h-7 w-7" aria-hidden="true" />
          </div>
          <h3 className="mt-4 text-lg font-semibold text-[#f8fafc]">
            Welcome to RoadGuard AI
          </h3>
          <p className="mx-auto mt-2 max-w-lg text-xs leading-relaxed text-[#94a3b8]">
            You do not have any persisted photo inspections or Drive Mode hazard events yet.
            Analyze a road photograph or start live camera scanning to populate your personal analytics dashboard.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Link
              to="/inspect"
              className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-amber-400/60 bg-[#f59e0b] px-4 py-2 text-sm font-semibold text-[#0f1115] transition-colors hover:bg-[#fbbf24]"
            >
              <Camera className="h-4 w-4" aria-hidden="true" />
              Start your first inspection
            </Link>
            <Link
              to="/drive"
              className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-[#3d4659] bg-[#1d222b] px-4 py-2 text-sm font-semibold text-[#f8fafc] transition-colors hover:bg-[#232935]"
            >
              <Radar className="h-4 w-4 text-amber-400" aria-hidden="true" />
              Start Drive Mode
            </Link>
          </div>
        </Card>
      ) : null}

      {/* Real Database-Backed Analytics */}
      {summary && summary.has_any_data ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <KpiCard
              label="Photo Inspections"
              value={summary.total_inspections}
              helperText={`${summary.total_inspection_detections} total defect${
                summary.total_inspection_detections === 1 ? '' : 's'
              } detected`}
              icon={ClipboardCheck}
              accent="default"
            />
            <KpiCard
              label="Drive Mode Hazards"
              value={summary.total_drive_events}
              helperText="Confirmed unique route hazard events"
              icon={Radar}
              accent="amber"
            />
            <KpiCard
              label="High-Risk Hazards"
              value={summary.total_high_risk_hazards}
              helperText={`${summary.high_or_critical_inspections} inspection HIGH/CRITICAL · ${summary.high_risk_drive_events} Drive HIGH`}
              icon={AlertTriangle}
              accent={summary.total_high_risk_hazards > 0 ? 'danger' : 'success'}
            />
            <KpiCard
              label="Average Confidence"
              value={
                hasValidConfidence && summary.average_confidence !== null
                  ? `${(summary.average_confidence * 100).toFixed(1)}%`
                  : 'Unavailable'
              }
              helperText={
                hasValidConfidence
                  ? `Across ${summary.confidence_sample_count} detection sample${
                      summary.confidence_sample_count === 1 ? '' : 's'
                    }`
                  : 'No detection confidence samples recorded yet'
              }
              icon={Gauge}
              accent="success"
            />
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <DamageDistributionChart data={summary.hazard_class_distribution} />
            <SeverityDistributionChart
              inspectionDistribution={summary.inspection_severity_distribution}
              driveDistribution={summary.drive_risk_distribution}
              totalInspections={summary.total_inspections}
              totalDriveEvents={summary.total_drive_events}
            />
          </div>

          <div className="grid gap-6 xl:grid-cols-[2fr_1fr]">
            <RecentInspectionsCard activities={summary.recent_activity} />
            <PriorityListCard hazards={summary.priority_hazards} />
          </div>
        </>
      ) : null}
    </div>
  );
}
