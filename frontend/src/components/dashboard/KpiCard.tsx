import type { LucideIcon } from 'lucide-react';
import { Badge } from '../ui/Badge';

interface KpiCardProps {
  label: string;
  value: string | number;
  helperText: string;
  icon: LucideIcon;
  isDemo?: boolean;
  accent?: 'default' | 'amber' | 'danger' | 'success';
}

const ACCENT_ICON_BG: Record<NonNullable<KpiCardProps['accent']>, string> = {
  default: 'bg-[#232935] text-[#cbd5e1] border-[#3d4659]',
  amber: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
  danger: 'bg-red-500/15 text-red-300 border-red-500/40',
  success: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
};

export function KpiCard({
  label,
  value,
  helperText,
  icon: Icon,
  isDemo = false,
  accent = 'default',
}: KpiCardProps) {
  return (
    <article className="rg-card rounded-xl border border-[#2b3240] bg-[#161a21] p-4 sm:p-5">
      <div className="flex items-start justify-between gap-2">
        <span className="text-xs font-medium text-[#94a3b8]">{label}</span>
        <div
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${ACCENT_ICON_BG[accent]}`}
        >
          <Icon className="h-4 w-4" aria-hidden="true" />
        </div>
      </div>
      <div className="mt-3 flex items-baseline justify-between gap-2">
        <div className="text-2xl font-bold tracking-tight text-[#f8fafc]">{value}</div>
        {isDemo ? <Badge tone="amber">DEMO</Badge> : null}
      </div>
      <p className="mt-1.5 text-xs text-[#94a3b8]">{helperText}</p>
    </article>
  );
}
