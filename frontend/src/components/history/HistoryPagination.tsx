import { useId } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '../ui/Button';

interface HistoryPaginationProps {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  hasPrevious: boolean;
  hasNext: boolean;
  loading: boolean;
  onPageChange: (nextPage: number) => void;
  onPageSizeChange: (nextPageSize: number) => void;
}

const PAGE_SIZE_OPTIONS = [10, 20, 50] as const;

export function HistoryPagination({
  page,
  pageSize,
  total,
  totalPages,
  hasPrevious,
  hasNext,
  loading,
  onPageChange,
  onPageSizeChange,
}: HistoryPaginationProps) {
  const pageSizeId = useId();

  const startItem = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const endItem = total === 0 ? 0 : Math.min(page * pageSize, total);

  return (
    <nav
      aria-label="Inspection history pagination"
      className="flex flex-col gap-3 rounded-xl border border-[#2b3240] bg-[#161a21] px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex flex-wrap items-center gap-3 text-[#cbd5e1]">
        <span className="tabular-nums">
          Showing <strong className="font-semibold text-[#f8fafc]">{startItem}</strong>–
          <strong className="font-semibold text-[#f8fafc]">{endItem}</strong> of{' '}
          <strong className="font-semibold text-[#f8fafc]">{total}</strong>{' '}
          {total === 1 ? 'record' : 'records'}
        </span>

        <div className="flex items-center gap-2">
          <label htmlFor={pageSizeId} className="text-[#94a3b8]">
            Per page
          </label>
          <select
            id={pageSizeId}
            value={pageSize}
            disabled={loading}
            onChange={(event) => onPageSizeChange(Number(event.target.value))}
            className="min-h-8 rounded-md border border-[#3d4659] bg-[#12151b] px-2 py-1 text-xs text-[#f8fafc] disabled:opacity-50"
          >
            {PAGE_SIZE_OPTIONS.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 sm:justify-end">
        <span className="tabular-nums text-[#94a3b8]">
          Page <strong className="font-semibold text-[#f8fafc]">{totalPages === 0 ? 0 : page}</strong> of{' '}
          <strong className="font-semibold text-[#f8fafc]">{totalPages}</strong>
        </span>

        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            disabled={!hasPrevious || loading}
            onClick={() => onPageChange(Math.max(1, page - 1))}
            className="min-h-9 px-3 py-1.5 text-xs"
          >
            <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Previous
          </Button>
          <Button
            variant="secondary"
            disabled={!hasNext || loading}
            onClick={() => onPageChange(page + 1)}
            className="min-h-9 px-3 py-1.5 text-xs"
          >
            Next
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </div>
      </div>
    </nav>
  );
}
