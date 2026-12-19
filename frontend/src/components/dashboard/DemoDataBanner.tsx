import { Info } from 'lucide-react';
import { Badge } from '../ui/Badge';

export function DemoDataBanner() {
  return (
    <div
      role="note"
      className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-sm"
    >
      <div className="flex items-start gap-2.5">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
        <p className="text-xs leading-relaxed text-[#f8fafc] sm:text-sm">
          <strong className="font-semibold text-amber-300">DEMO DATA:</strong>{' '}
          The KPIs, charts, and inspection rows below are sample placeholder records
          used to validate the Phase 1 dashboard layout. Live AI detections and
          SQLite-backed records will replace them in Phases 3–6.
        </p>
      </div>
      <Badge tone="amber">DEMO DATA</Badge>
    </div>
  );
}
