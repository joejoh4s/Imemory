'use client';

import { CheckCircle, AlertCircle, AlertTriangle, Info, X } from 'lucide-react';
import { useUIStore } from '@/stores/uiStore';

const ICONS = {
  success: CheckCircle,
  error: AlertCircle,
  warning: AlertTriangle,
  info: Info,
} as const;

const TYPE_CLS = {
  success: 'border-l-[3px] border-l-success [&_.toast-icon]:text-success',
  error:   'border-l-[3px] border-l-error   [&_.toast-icon]:text-error',
  warning: 'border-l-[3px] border-l-warning [&_.toast-icon]:text-warning',
  info:    'border-l-[3px] border-l-info    [&_.toast-icon]:text-info',
} as const;

export function ToastRegion() {
  const { toasts, removeToast } = useUIStore();

  if (toasts.length === 0) return null;

  return (
    <div
      className="fixed bottom-[calc(var(--bottom-nav-height)+1rem)] right-4 lg:bottom-6 lg:right-6 z-500 flex flex-col-reverse gap-2 w-[min(360px,calc(100vw-2rem))] pointer-events-none"
      role="region"
      aria-label="Notifications"
      aria-live="polite"
    >
      {toasts.map((toast) => {
        const Icon = ICONS[toast.type];
        return (
          <div
            key={toast.id}
            className={`flex items-start gap-3 px-4 py-3 rounded-lg bg-bg-elevated border border-border shadow-lg pointer-events-auto cursor-pointer transition-all duration-300 ${TYPE_CLS[toast.type]}`}
            role="status"
            onClick={() => removeToast(toast.id)}
          >
            <Icon className="toast-icon shrink-0 mt-px size-[18px]" size={18} aria-hidden="true" />
            <p className="flex-1 min-w-0 text-sm text-text-primary leading-normal">{toast.message}</p>
            <button
              className="text-text-muted cursor-pointer p-0.5 rounded-xs shrink-0 leading-none hover:text-text-primary transition-colors duration-150"
              onClick={(e) => { e.stopPropagation(); removeToast(toast.id); }}
              aria-label="Dismiss"
              type="button"
            >
              <X size={14} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
