import { AlertOctagon, ChevronRight, MapPin } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { PriorityHazardItem } from '../../types/analytics';
import { formatTimestamp } from '../../utils/formatters';
import { Badge, type BadgeTone } from '../ui/Badge';
import { Card, CardHeader } from '../ui/Card';

interface PriorityListCardProps {
  hazards: PriorityHazardItem[];
}

function getTone(level: string): BadgeTone {
  switch (level.toUpperCase()) {
    case 'CRITICAL':
    case 'HIGH':
      return 'danger';
    case 'MODERATE':
      return 'amber';
    case 'MEDIUM':
      return 'info';
    default:
      return 'neutral';
  }
}

export function PriorityListCard({ hazards }: PriorityListCardProps) {
  return (
    <Card>
      <CardHeader
        title="Priority Hazards"
        subtitle="Highest risk-scored defects across your inspections and Drive sessions"
      />

      {hazards.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[#2b3240] bg-[#12151b] p-5 text-center text-xs text-[#94a3b8]">
          No high-priority hazards detected in your saved records yet.
        </div>
      ) : (
        <ul className="space-y-3">
          {hazards.map((item) => {
            const isCriticalOrHigh =
              item.severity_or_risk === 'CRITICAL' || item.severity_or_risk === 'HIGH';
            return (
              <li
                key={`${item.source}-${item.id}`}
                className="flex items-start justify-between gap-3 rounded-lg border border-[#2b3240] bg-[#12151b] p-3.5"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2">
                    <AlertOctagon
                      className={`h-4 w-4 shrink-0 ${
                        isCriticalOrHigh ? 'text-red-400' : 'text-amber-400'
                      }`}
                      aria-hidden="true"
                    />
                    <Link
                      to={item.detail_path}
                      className="truncate text-sm font-medium text-[#f8fafc] hover:text-amber-300"
                      title={item.title}
                    >
                      {item.title}
                    </Link>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#94a3b8]">
                    <Badge tone={getTone(item.severity_or_risk)}>
                      {item.severity_or_risk}
                    </Badge>
                    <span className="capitalize">
                      {item.primary_hazard
                        ? item.primary_hazard.replace(/_/g, ' ')
                        : 'Road defect'}
                    </span>
                    <span>·</span>
                    <span>
                      {item.detection_count} detection{item.detection_count === 1 ? '' : 's'}
                    </span>
                    {item.has_gps ? (
                      <MapPin
                        className="h-3 w-3 text-emerald-400"
                        aria-label="GPS tagged"
                      />
                    ) : null}
                  </div>

                  <div className="flex items-center justify-between text-[11px] text-[#94a3b8]">
                    <span>{formatTimestamp(item.timestamp)}</span>
                    <Link
                      to={item.detail_path}
                      className="inline-flex items-center gap-0.5 text-amber-400 hover:text-amber-300"
                    >
                      <span>View</span>
                      <ChevronRight className="h-3 w-3" aria-hidden="true" />
                    </Link>
                  </div>
                </div>

                <div className="shrink-0 text-right">
                  <div
                    className={`font-mono text-sm font-bold tabular-nums ${
                      isCriticalOrHigh ? 'text-red-300' : 'text-amber-300'
                    }`}
                  >
                    {item.risk_score.toFixed(1)}/100
                  </div>
                  <div className="text-[11px] text-[#94a3b8]">
                    {item.source === 'drive' ? 'Drive Risk' : 'Severity'}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
