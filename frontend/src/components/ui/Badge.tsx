import type { ReactNode } from 'react';

export type BadgeTone = 'neutral' | 'amber' | 'success' | 'danger' | 'info';

interface BadgeProps {
  tone?: BadgeTone;
  children: ReactNode;
  className?: string;
}

const TONE_CLASSES: Record<BadgeTone, string> = {
  neutral: 'bg-[#232935] text-[#cbd5e1] border-[#3d4659]',
  amber: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
  success: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
  danger: 'bg-red-500/15 text-red-300 border-red-500/40',
  info: 'bg-sky-500/15 text-sky-300 border-sky-500/40',
};

export function Badge({ tone = 'neutral', children, className = '' }: BadgeProps) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium tracking-wide ${TONE_CLASSES[tone]} ${className}`}
    >
      {children}
    </span>
  );
}
