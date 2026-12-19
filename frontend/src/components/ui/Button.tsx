import type { ButtonHTMLAttributes, ReactNode } from 'react';

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  children: ReactNode;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'bg-[#f59e0b] text-[#0f1115] font-semibold hover:bg-[#fbbf24] border border-amber-400/60',
  secondary:
    'bg-[#1d222b] text-[#f8fafc] font-medium hover:bg-[#232935] border border-[#3d4659]',
  ghost:
    'bg-transparent text-[#cbd5e1] font-medium hover:bg-[#1d222b] border border-transparent',
  danger:
    'bg-red-600 text-white font-semibold hover:bg-red-500 border border-red-400/60',
};

export function Button({
  variant = 'secondary',
  type = 'button',
  className = '',
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={`inline-flex min-h-9 min-w-9 items-center justify-center gap-2 rounded-lg px-3.5 py-2 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${VARIANT_CLASSES[variant]} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}
