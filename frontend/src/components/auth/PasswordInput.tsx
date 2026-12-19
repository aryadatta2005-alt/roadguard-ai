import { type ChangeEventHandler, type FocusEventHandler, useId, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';

interface PasswordInputProps {
  id: string;
  name: string;
  label: string;
  value: string;
  onChange: ChangeEventHandler<HTMLInputElement>;
  onBlur?: FocusEventHandler<HTMLInputElement>;
  autoComplete: 'current-password' | 'new-password';
  enterKeyHint?: 'next' | 'done';
  minLength?: number;
  pattern?: string;
  required?: boolean;
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string;
  errorMessage?: string | null;
  errorId?: string;
  placeholder?: string;
  aboveInputSlot?: React.ReactNode;
}

export function PasswordInput({
  id,
  name,
  label,
  value,
  onChange,
  onBlur,
  autoComplete,
  enterKeyHint = 'done',
  minLength,
  pattern,
  required = true,
  disabled = false,
  invalid = false,
  describedBy,
  errorMessage,
  errorId,
  placeholder,
  aboveInputSlot,
}: PasswordInputProps) {
  const [visible, setVisible] = useState(false);
  const warningId = useId();

  const mergedDescribedBy = [
    describedBy,
    invalid && errorMessage && errorId ? errorId : null,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="block text-sm font-medium text-[#e2e8f0]">
          {label}
          {required ? (
            <span className="ms-1 text-amber-400" aria-hidden="true">
              *
            </span>
          ) : null}
        </label>
      </div>

      {aboveInputSlot}

      <div className="relative">
        <input
          id={id}
          name={name}
          type={visible ? 'text' : 'password'}
          value={value}
          onChange={onChange}
          onBlur={onBlur}
          autoComplete={autoComplete}
          enterKeyHint={enterKeyHint}
          minLength={minLength}
          pattern={pattern}
          required={required}
          disabled={disabled}
          placeholder={placeholder}
          aria-invalid={invalid ? 'true' : 'false'}
          aria-describedby={mergedDescribedBy || undefined}
          className={`rg-auth-input w-full rounded-xl border bg-[#12151b] py-2.5 pe-12 ps-3.5 text-[#f8fafc] placeholder-[#64748b] transition-colors focus:border-amber-400 ${
            invalid ? 'rg-user-invalid border-red-500' : 'border-[#2b3240]'
          }`}
        />

        <button
          type="button"
          onClick={() => setVisible((prev) => !prev)}
          aria-pressed={visible}
          aria-label={visible ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
          aria-describedby={warningId}
          disabled={disabled}
          className="absolute inset-y-1 end-1 inline-flex w-10 items-center justify-center rounded-lg text-[#94a3b8] transition-colors hover:bg-[#1d222b] hover:text-[#f8fafc] disabled:opacity-50"
        >
          {visible ? (
            <EyeOff className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Eye className="h-4 w-4" aria-hidden="true" />
          )}
        </button>
        <span id={warningId} className="sr-only">
          Toggling visibility displays your password characters on screen.
        </span>
      </div>

      {invalid && errorMessage ? (
        <p id={errorId} className="text-xs font-medium text-red-400">
          Error: {errorMessage}
        </p>
      ) : null}
    </div>
  );
}
