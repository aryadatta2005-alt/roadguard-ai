import { Camera, ChevronRight, MapPin, Radar } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { RecentActivityItem } from '../../types/analytics';
import { formatConfidence, formatTimestamp } from '../../utils/formatters';
import { Badge, type BadgeTone } from '../ui/Badge';
import { Card, CardHeader } from '../ui/Card';

interface RecentInspectionsCardProps {
  activities: RecentActivityItem[];
}

function getLevelBadgeTone(level: string): BadgeTone {
  switch (level.toUpperCase()) {
    case 'CRITICAL':
    case 'HIGH':
      return 'danger';
    case 'MODERATE':
      return 'amber';
    case 'MEDIUM':
      return 'info';
    case 'LOW':
      return 'success';
    default:
      return 'neutral';
  }
}

function formatHazardLabel(className: string | null): string {
  if (!className) return 'No damage detected';
  return className.replace(/_/g, ' ');
}

export function RecentInspectionsCard({ activities }: RecentInspectionsCardProps) {
  return (
    <Card>
      <CardHeader
        title="Recent Activity"
        subtitle="Latest 5 photo inspections and confirmed Drive Mode hazard events"
        action={
          <Link
            to="/history"
            className="inline-flex items-center gap-1 text-xs font-medium text-amber-400 hover:text-amber-300"
          >
            <span>View History</span>
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        }
      />

      {activities.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[#2b3240] bg-[#12151b] p-6 text-center text-xs text-[#94a3b8]">
          No inspection or Drive Mode activity recorded for your account yet.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[38rem] border-collapse text-left text-xs sm:text-sm">
            <caption className="sr-only">
              Five most recent photo inspections and Drive Mode hazards
            </caption>
            <thead>
              <tr className="border-b border-[#2b3240] text-xs font-semibold uppercase tracking-wider text-[#94a3b8]">
                <th scope="col" className="pb-3 pr-4">Source</th>
                <th scope="col" className="pb-3 pr-4">Record</th>
                <th scope="col" className="pb-3 pr-4">Primary Hazard</th>
                <th scope="col" className="pb-3 pr-4">Conf.</th>
                <th scope="col" className="pb-3 pr-4">Severity / Risk</th>
                <th scope="col" className="pb-3 text-right">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#2b3240]/70">
              {activities.map((item) => {
                const isDrive = item.source === 'drive';
                return (
                  <tr key={`${item.source}-${item.id}`} className="hover:bg-[#1d222b]/70">
                    <td className="py-3 pr-4">
                      <Badge tone={isDrive ? 'amber' : 'neutral'}>
                        {isDrive ? (
                          <Radar className="h-3 w-3" aria-hidden="true" />
                        ) : (
                          <Camera className="h-3 w-3" aria-hidden="true" />
                        )}
                        <span>{isDrive ? 'Drive' : 'Photo'}</span>
                      </Badge>
                    </td>
                    <td className="py-3 pr-4">
                      <div className="flex items-center gap-1.5 font-medium text-[#f8fafc]">
                        <span className="max-w-[14rem] truncate" title={item.title}>
                          {item.title}
                        </span>
                        {item.has_gps ? (
                          <MapPin
                            className="h-3.5 w-3.5 shrink-0 text-emerald-400"
                            aria-label="GPS tagged"
                          />
                        ) : null}
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] text-[#94a3b8]">
                        {item.id} · {formatTimestamp(item.timestamp)}
                      </div>
                    </td>
                    <td className="py-3 pr-4 capitalize text-[#cbd5e1]">
                      <div>{formatHazardLabel(item.primary_hazard)}</div>
                      <div className="text-[11px] text-[#94a3b8]">
                        {item.detection_count} detection{item.detection_count === 1 ? '' : 's'}
                      </div>
                    </td>
                    <td className="py-3 pr-4 font-mono tabular-nums text-[#cbd5e1]">
                      {item.confidence !== null ? formatConfidence(item.confidence) : '—'}
                    </td>
                    <td className="py-3 pr-4">
                      <Badge tone={getLevelBadgeTone(item.severity_or_risk)}>
                        {item.severity_or_risk} ({item.risk_score.toFixed(0)})
                      </Badge>
                    </td>
                    <td className="py-3 text-right">
                      <Link
                        to={item.detail_path}
                        className="inline-flex items-center gap-1 text-xs font-medium text-amber-400 hover:text-amber-300"
                      >
                        <span>Open</span>
                        <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
