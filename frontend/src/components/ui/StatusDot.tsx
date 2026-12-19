interface StatusDotProps {
  tone: 'success' | 'warning' | 'danger' | 'neutral';
  label: string;
}

const DOT_STYLES: Record<StatusDotProps['tone'], string> = {
  success: 'bg-emerald-400',
  warning: 'bg-amber-400',
  danger: 'bg-red-400',
  neutral: 'bg-slate-400',
};

export function StatusDot({ tone, label }: StatusDotProps) {
  return (
    <span className="inline-flex items-center gap-2 text-xs font-medium text-[#cbd5e1]">
      <span
        aria-hidden="true"
        className={`inline-block h-2 w-2 rounded-full ${DOT_STYLES[tone]}`}
      />
      <span>{label}</span>
    </span>
  );
}
