import { useId } from 'react';
import { Camera, FilterX, Layers, Radar } from 'lucide-react';
import type { BackendDamageClassName } from '../../types/inspection';
import {
  DAMAGE_CLASS_LABELS,
  type DataSourceFilter,
  type UnifiedSeverityFilter,
} from '../../utils/geoUtils';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';

interface MapFiltersBarProps {
  sourceFilter?: DataSourceFilter;
  onSourceFilterChange?: (value: DataSourceFilter) => void;
  severity: UnifiedSeverityFilter;
  onSeverityChange: (value: UnifiedSeverityFilter) => void;
  damageType: BackendDamageClassName | '';
  onDamageTypeChange: (value: BackendDamageClassName | '') => void;
  startDate: string;
  onStartDateChange: (value: string) => void;
  endDate: string;
  onEndDateChange: (value: string) => void;
  dateRangeError: string | null;
  onClearDates: () => void;
  activeFilterCount: number;
  onClearAll: () => void;
}

const SOURCE_OPTIONS: Array<{
  value: DataSourceFilter;
  label: string;
  Icon: typeof Layers;
}> = [
  { value: 'all', label: 'All Sources', Icon: Layers },
  { value: 'inspection', label: 'Photo Inspections', Icon: Camera },
  { value: 'drive', label: 'Drive Mode Hazards', Icon: Radar },
];

const SEVERITY_OPTIONS: Array<{ value: UnifiedSeverityFilter; label: string }> = [
  { value: '', label: 'All severity & risk levels' },
  { value: 'LOW', label: 'LOW' },
  { value: 'MEDIUM', label: 'MEDIUM (Inspections)' },
  { value: 'MODERATE', label: 'MODERATE (Drive Mode)' },
  { value: 'HIGH', label: 'HIGH' },
  { value: 'CRITICAL', label: 'CRITICAL (Inspections)' },
];

const DAMAGE_OPTIONS: Array<{ value: BackendDamageClassName | ''; label: string }> = [
  { value: '', label: 'All damage types' },
  { value: 'longitudinal_crack', label: DAMAGE_CLASS_LABELS.longitudinal_crack },
  { value: 'transverse_crack', label: DAMAGE_CLASS_LABELS.transverse_crack },
  { value: 'alligator_crack', label: DAMAGE_CLASS_LABELS.alligator_crack },
  { value: 'pothole', label: DAMAGE_CLASS_LABELS.pothole },
];

export function MapFiltersBar({
  sourceFilter = 'all',
  onSourceFilterChange,
  severity,
  onSeverityChange,
  damageType,
  onDamageTypeChange,
  startDate,
  onStartDateChange,
  endDate,
  onEndDateChange,
  dateRangeError,
  onClearDates,
  activeFilterCount,
  onClearAll,
}: MapFiltersBarProps) {
  const severityId = useId();
  const damageId = useId();
  const startDateId = useId();
  const endDateId = useId();
  const dateErrorId = useId();

  const hasDateValues = startDate.length > 0 || endDate.length > 0;

  return (
    <Card className="space-y-3 p-4">
      {onSourceFilterChange ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#2b3240] pb-3">
          <span className="text-xs font-medium text-[#cbd5e1]">Data Source</span>
          <div
            role="group"
            aria-label="Filter by road damage data source"
            className="inline-flex flex-wrap gap-1 rounded-lg border border-[#2b3240] bg-[#12151b] p-1"
          >
            {SOURCE_OPTIONS.map((opt) => {
              const Icon = opt.Icon;
              const active = sourceFilter === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onSourceFilterChange(opt.value)}
                  aria-pressed={active}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                    active
                      ? 'bg-amber-500 text-[#0f1115]'
                      : 'text-[#cbd5e1] hover:bg-[#1d222b] hover:text-[#f8fafc]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-12">
        <div className="xl:col-span-3">
          <label
            htmlFor={severityId}
            className="mb-1.5 block text-xs font-medium text-[#cbd5e1]"
          >
            Severity / Risk Level
          </label>
          <select
            id={severityId}
            value={severity}
            onChange={(event) =>
              onSeverityChange(event.target.value as UnifiedSeverityFilter)
            }
            className="min-h-10 w-full rounded-lg border border-[#3d4659] bg-[#12151b] px-3 py-2 text-sm text-[#f8fafc] hover:border-[#4b556a]"
          >
            {SEVERITY_OPTIONS.map((opt) => (
              <option key={opt.label} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <div className="xl:col-span-3">
          <label
            htmlFor={damageId}
            className="mb-1.5 block text-xs font-medium text-[#cbd5e1]"
          >
            Damage Type
          </label>
          <select
            id={damageId}
            value={damageType}
            onChange={(event) =>
              onDamageTypeChange(event.target.value as BackendDamageClassName | '')
            }
            className="min-h-10 w-full rounded-lg border border-[#3d4659] bg-[#12151b] px-3 py-2 text-sm text-[#f8fafc] hover:border-[#4b556a]"
          >
            {DAMAGE_OPTIONS.map((opt) => (
              <option key={opt.label} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <div className="md:col-span-2 xl:col-span-4">
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[#cbd5e1]">
              Date Range
            </span>
            {hasDateValues ? (
              <button
                type="button"
                onClick={onClearDates}
                className="text-xs font-medium text-amber-300 hover:text-amber-200"
              >
                Clear dates
              </button>
            ) : null}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor={startDateId} className="sr-only">
                Start date
              </label>
              <input
                id={startDateId}
                type="date"
                value={startDate}
                max={endDate || undefined}
                aria-invalid={dateRangeError ? 'true' : undefined}
                aria-describedby={dateRangeError ? dateErrorId : undefined}
                onChange={(event) => onStartDateChange(event.target.value)}
                className="min-h-10 w-full rounded-lg border border-[#3d4659] bg-[#12151b] px-2.5 py-2 text-xs text-[#f8fafc] hover:border-[#4b556a] sm:text-sm"
              />
            </div>
            <div>
              <label htmlFor={endDateId} className="sr-only">
                End date
              </label>
              <input
                id={endDateId}
                type="date"
                value={endDate}
                min={startDate || undefined}
                aria-invalid={dateRangeError ? 'true' : undefined}
                aria-describedby={dateRangeError ? dateErrorId : undefined}
                onChange={(event) => onEndDateChange(event.target.value)}
                className="min-h-10 w-full rounded-lg border border-[#3d4659] bg-[#12151b] px-2.5 py-2 text-xs text-[#f8fafc] hover:border-[#4b556a] sm:text-sm"
              />
            </div>
          </div>
          {dateRangeError ? (
            <p id={dateErrorId} role="alert" className="mt-1.5 text-xs text-red-300">
              {dateRangeError}
            </p>
          ) : null}
        </div>

        <div className="flex items-end xl:col-span-2">
          <Button
            variant="secondary"
            disabled={activeFilterCount === 0}
            onClick={onClearAll}
            className="min-h-10 w-full text-xs"
          >
            <FilterX className="h-3.5 w-3.5" aria-hidden="true" />
            Clear Filters
            {activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
          </Button>
        </div>
      </div>
    </Card>
  );
}
