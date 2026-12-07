'use client';

import {
  forwardRef,
  type InputHTMLAttributes,
  type TextareaHTMLAttributes,
  type ReactNode,
} from 'react';
import { AlertCircle } from 'lucide-react';
import { Input as ShadcnInput } from '@/components/ui/input';
import { Textarea as ShadcnTextarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';

interface BaseProps {
  label?: string;
  error?: string;
  helperText?: string;
  leadingIcon?: ReactNode;
  trailingIcon?: ReactNode;
  required?: boolean;
  maxLength?: number;
  currentLength?: number;
}

type InputProps = BaseProps & Omit<InputHTMLAttributes<HTMLInputElement>, 'prefix'> & { as?: 'input' };
type TextareaProps = BaseProps & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'prefix'> & { as: 'textarea' };
type Props = InputProps | TextareaProps;

export const Input = forwardRef<HTMLInputElement | HTMLTextAreaElement, Props>(
  function Input(
    {
      label,
      error,
      helperText,
      leadingIcon,
      trailingIcon,
      required,
      maxLength,
      currentLength,
      as = 'input',
      className = '',
      id,
      ...props
    },
    ref,
  ) {
    const inputId = id ?? label?.toLowerCase().replace(/\s+/g, '-');
    const hasError = Boolean(error);
    const showCharCount = maxLength !== undefined && currentLength !== undefined;
    const charRatio = showCharCount ? currentLength! / maxLength! : 0;

    const charCountCls = cn(
      'text-xs text-right',
      charRatio >= 1 ? 'text-error' : charRatio >= 0.8 ? 'text-warning' : 'text-text-muted',
    );

    const sharedFieldCls = cn(
      leadingIcon && 'pl-10',
      trailingIcon && 'pr-10',
      hasError && 'border-error focus-visible:ring-error/20',
      className,
    );

    return (
      <div className="flex flex-col gap-2 w-full">
        {label && (
          <Label htmlFor={inputId} className="text-text-secondary flex items-center gap-1">
            {label}
            {required && <span className="text-error" aria-hidden="true">*</span>}
          </Label>
        )}

        <div className="relative flex items-center">
          {leadingIcon && (
            <span className="absolute left-0 text-text-muted pointer-events-none flex items-center justify-center w-10 h-full" aria-hidden="true">
              {leadingIcon}
            </span>
          )}

          {as === 'textarea' ? (
            <ShadcnTextarea
              ref={ref as React.Ref<HTMLTextAreaElement>}
              id={inputId}
              className={cn('resize-y min-h-25 max-h-100 field-sizing-content', sharedFieldCls)}
              aria-invalid={hasError}
              aria-describedby={[error && `${inputId}-error`, helperText && `${inputId}-helper`].filter(Boolean).join(' ') || undefined}
              required={required}
              maxLength={maxLength}
              {...(props as TextareaHTMLAttributes<HTMLTextAreaElement>)}
            />
          ) : (
            <ShadcnInput
              ref={ref as React.Ref<HTMLInputElement>}
              id={inputId}
              className={sharedFieldCls}
              aria-invalid={hasError}
              aria-describedby={[error && `${inputId}-error`, helperText && `${inputId}-helper`].filter(Boolean).join(' ') || undefined}
              required={required}
              maxLength={maxLength}
              {...(props as InputHTMLAttributes<HTMLInputElement>)}
            />
          )}

          {trailingIcon && (
            <span className="absolute right-0 text-text-muted flex items-center justify-center w-10 h-full cursor-pointer" aria-hidden="true">
              {trailingIcon}
            </span>
          )}
        </div>

        {error && (
          <p id={`${inputId}-error`} className="text-xs text-error flex items-center gap-1" role="alert">
            <AlertCircle size={12} aria-hidden="true" />
            {error}
          </p>
        )}

        <div className="flex justify-between">
          {helperText && !error && (
            <p id={`${inputId}-helper`} className="text-xs text-text-muted">{helperText}</p>
          )}
          {showCharCount && (
            <p className={charCountCls} aria-live="polite">
              {currentLength}/{maxLength}
            </p>
          )}
        </div>
      </div>
    );
  },
);
