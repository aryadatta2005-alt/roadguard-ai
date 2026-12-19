import { useId } from 'react';
import {
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  FilterX,
  Search,
  X,
} from 'lucide-react';
import type {
  BackendSeverityLevel,
  SortByField,
  SortOrder,
} from '../../types/inspection';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';

interface HistoryFiltersBarProps {
  searchInput: string;
  onSearchChange: (value: string) => void;
  severity: BackendSeverityLevel | '';
  onSeverityChange: (value: BackendSeverityLevel | '') => void;
  startDate: string;
  onStartDateChange: (value: string) => void;
  endDate: string;
  onEndDateChange: (value: string) => void;
  dateRangeError: string | null;
  onClearDates: () => void;
  sortBy: SortByField;
  onSortByChange: (value: SortByField) => void;
  sortOrder: SortOrder;
  onToggleSortOrder: () => void;
  activeFilterCount: number;
  hasCustomSort: boolean;
  onClearAll: () => void;
}

const SEVERITY_OPTIONS: Array<{ value: BackendSeverityLevel | ''; label: string }> = [
  { value: '', label: 'All severities' },
  { value: 'LOW', label: 'LOW' },
  { value: 'MEDIUM', label: 'MEDIUM' },
  { value: 'HIGH', label: 'HIGH' },
  { value: 'CRITICAL', label: 'CRITICAL' },
];

const SORT_OPTIONS: Array<{ value: SortByField; label: string }> = [
  { value: 'analyzed_at', label: 'Analyzed Date' },
  { value: 'risk_score', label: 'Risk Score' },
  { value: 'severity_level', label: 'Severity' },
  { value: 'total_detections', label: 'Detection Count' },
];

export function HistoryFiltersBar({
  searchInput,
  onSearchChange,
  severity,
  onSeverityChange,
  startDate,
  onStartDateChange,
  endDate,
  onEndDateChange,
  dateRangeError,
  onClearDates,
  sortBy,
  onSortByChange,
  sortOrder,
  onToggleSortOrder,
  activeFilterCount,
  hasCustomSort,
  onClearAll,
}: HistoryFiltersBarProps) {
  const searchId = useId();
  const severityId = useId();
  const startDateId = useId();
  const endDateId = useId();
  const dateErrorId = useId();
  const sortById = useId();

  const hasDateValues = startDate.length > 0 || endDate.length > 0;
  const showResetAll = activeFilterCount > 0 || hasCustomSort;

  return (
    <Card className="p-4">
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-12">
        {/* Search */}
        <div className="xl:col-span-4">
          <label
            htmlFor={searchId}
            className="mb-1.5 block text-xs font-medium text-[#cbd5e1]"
          >
            Search Inspection ID, Upload ID, or Filename
          </label>
          <div className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#94a3b8]"
              aria-hidden="true"
            />
            <input
              id={searchId}
              type="search"
              value={searchInput}
              onChange={(event) => onSearchChange(event.target.value)}
              placeholder="e.g. INSP-, UPL-, or highway.jpg"
              className="min-h-10 w-full rounded-lg border border-[#3d4659] bg-[#12151b] py-2 pr-9 pl-9 text-sm text-[#f8fafc] placeholder:text-[#64748b] hover:border-[#4b556a]"
            />
            {searchInput.length > 0 ? (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                aria-label="Clear search text"
                className="absolute top-1/2 right-1.5 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-[#94a3b8] hover:bg-[#1d222b] hover:text-[#f8fafc]"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : null}
          </div>
        </div>

        {/* Severity */}
        <div className="xl:col-span-2">
          <label
            htmlFor={severityId}
            className="mb-1.5 block text-xs font-medium text-[#cbd5e1]"
          >
            Severity Level
          </label>
          <select
            id={severityId}
            value={severity}
            onChange={(event) =>
              onSeverityChange(event.target.value as BackendSeverityLevel | '')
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

        {/* Date range */}
        <div className="md:col-span-2 xl:col-span-3">
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[#cbd5e1]">
              Analyzed Date Range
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

        {/* Sort controls */}
        <div className="md:col-span-2 xl:col-span-3">
          <label
            htmlFor={sortById}
            className="mb-1.5 block text-xs font-medium text-[#cbd5e1]"
          >
            Sort Order
          </label>
          <div className="flex gap-2">
            <select
              id={sortById}
              value={sortBy}
              onChange={(event) => onSortByChange(event.target.value as SortByField)}
              className="min-h-10 min-w-0 flex-1 rounded-lg border border-[#3d4659] bg-[#12151b] px-3 py-2 text-sm text-[#f8fafc] hover:border-[#4b556a]"
            >
              {SORT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <Button
              variant="secondary"
              onClick={onToggleSortOrder}
              aria-label={`Sort order: ${sortOrder === 'desc' ? 'Descending' : 'Ascending'}. Click to toggle.`}
              className="shrink-0 px-3 text-xs"
            >
              {sortOrder === 'desc' ? (
                <>
                  <ArrowDownWideNarrow className="h-4 w-4 text-amber-400" aria-hidden="true" />
                  <span>Desc</span>
                </>
              ) : (
                <>
                  <ArrowUpNarrowWide className="h-4 w-4 text-amber-400" aria-hidden="true" />
                  <span>Asc</span>
                </>
              )}
            </Button>
          </div>
        </div>
      </div>

      {/* Active filter strip */}
      {showResetAll ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#2b3240] pt-3 text-xs">
          <div className="flex flex-wrap items-center gap-2 text-[#cbd5e1]">
            <span className="font-medium text-[#94a3b8]">Active controls:</span>
            {searchInput.trim() ? (
              <span className="rounded-md border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 text-amber-200">
                Search: &ldquo;{searchInput.trim()}&rdquo;
              </span>
            ) : null}
            {severity ? (
              <span className="rounded-md border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 text-amber-200">
                Severity: {severity}
              </span>
            ) : null}
            {startDate ? (
              <span className="rounded-md border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 text-amber-200">
                From: {startDate}
              </span>
            ) : null}
            {endDate ? (
              <span className="rounded-md border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 text-amber-200">
                To: {endDate}
              </span>
            ) : null}
            {hasCustomSort ? (
              <span className="rounded-md border border-[#3d4659] bg-[#1d222b] px-2 py-0.5 text-[#cbd5e1]">
                Sort: {SORT_OPTIONS.find((o) => o.value === sortBy)?.label} ({sortOrder})
              </span>
            ) : null}
          </div>

          <Button variant="ghost" onClick={onClearAll} className="min-h-8 px-2.5 py-1 text-xs text-amber-300 hover:text-amber-200">
            <FilterX className="h-3.5 w-3.5" aria-hidden="true" />
            Clear All Filters
          </Button>
        </div>
      ) : null}
    </Card>
  );
}
