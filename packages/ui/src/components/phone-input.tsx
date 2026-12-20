'use client';

import * as React from 'react';

function formatRuLocalDigits(localDigits: string): string {
  const d = localDigits.slice(0, 10);
  if (d.length === 0) return '+7';
  if (d.length <= 3) return `+7 (${d}`;
  if (d.length <= 6) return `+7 (${d.slice(0, 3)}) ${d.slice(3)}`;
  if (d.length <= 8) return `+7 (${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
  return `+7 (${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6, 8)}-${d.slice(8, 10)}`;
}

function formatPhoneInputValue(raw: string): string {
  if (!raw) return '';
  const trimmed = raw.trimStart();
  if (!trimmed) return '';
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length === 0) return trimmed === '+' ? '+' : '';
  if (trimmed.startsWith('+7') || digits.startsWith('7') || digits.startsWith('8')) {
    return formatRuLocalDigits(digits.slice(1));
  }
  if (digits.startsWith('9') && !trimmed.startsWith('+')) {
    return formatRuLocalDigits(digits);
  }
  return trimmed;
}

export interface PhoneInputProps extends Omit<
  React.InputHTMLAttributes<HTMLInputElement>,
  'type' | 'value' | 'onChange'
> {
  value: string;
  onChange?: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onValueChange?: (formatted: string) => void;
}

/**
 * Masked phone input component for Russian mobile numbers (`+7 (999) 123-45-67`).
 * Drop-in replacement for `<input type="tel" />` — formats both initial value and user edits,
 * and handles Backspace over mask punctuation gracefully.
 */
export const PhoneInput = React.forwardRef<HTMLInputElement, PhoneInputProps>(function PhoneInput(
  { value, onChange, onValueChange, placeholder = '+7 (999) 000-00-00', onKeyDown, ...props },
  ref,
) {
  const displayValue = React.useMemo(() => formatPhoneInputValue(value ?? ''), [value]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    const formatted = formatPhoneInputValue(raw);

    if (formatted !== raw) {
      e.target.value = formatted;
    }

    onValueChange?.(formatted);
    onChange?.(e);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    // Allow deleting past trailing mask characters like ") ", "-", " (" cleanly
    if (e.key === 'Backspace') {
      const input = e.currentTarget;
      const start = input.selectionStart ?? 0;
      const end = input.selectionEnd ?? 0;
      if (start === end && start > 0 && start === displayValue.length) {
        const prevChar = displayValue[start - 1];
        if (prevChar && !/\d/.test(prevChar)) {
          const digits = displayValue.replace(/\D/g, '');
          if (digits.length <= 1) {
            e.preventDefault();
            const synthetic = {
              ...e,
              target: { ...input, value: '' },
              currentTarget: { ...input, value: '' },
            } as unknown as React.ChangeEvent<HTMLInputElement>;
            onValueChange?.('');
            onChange?.(synthetic);
            return;
          }
        }
      }
    }
    onKeyDown?.(e);
  };

  return (
    <input
      ref={ref}
      type="tel"
      inputMode="tel"
      autoComplete="tel"
      placeholder={placeholder}
      value={displayValue}
      onChange={handleChange}
      onKeyDown={handleKeyDown}
      {...props}
    />
  );
});
