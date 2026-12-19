import type { LucideIcon } from 'lucide-react';
import { Badge } from '../ui/Badge';
import { Card } from '../ui/Card';

interface EmptyModuleStateProps {
  icon: LucideIcon;
  title: string;
  phaseLabel: string;
  description: string;
  plannedCapabilities: string[];
}

export function EmptyModuleState({
  icon: Icon,
  title,
  phaseLabel,
  description,
  plannedCapabilities,
}: EmptyModuleStateProps) {
  return (
    <Card className="mx-auto max-w-3xl">
      <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-amber-500/40 bg-amber-500/15 text-amber-300">
            <Icon className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-[#f8fafc]">{title}</h2>
            <p className="text-xs text-[#94a3b8]">Module scaffold ready</p>
          </div>
        </div>
        <Badge tone="amber">{phaseLabel}</Badge>
      </div>

      <p className="mt-4 text-sm leading-relaxed text-[#cbd5e1]">{description}</p>

      <div className="mt-5 rounded-lg border border-[#2b3240] bg-[#12151b] p-4">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-[#94a3b8]">
          Planned Capabilities
        </h3>
        <ul className="mt-2.5 space-y-2 text-sm text-[#cbd5e1]">
          {plannedCapabilities.map((item) => (
            <li key={item} className="flex items-start gap-2">
              <span
                aria-hidden="true"
                className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400"
              />
              <span>{item}</span>
            </li>
          ))}
        </ul>
      </div>
    </Card>
  );
}
