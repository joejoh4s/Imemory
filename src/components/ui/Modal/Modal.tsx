'use client';

import type { ReactNode } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogClose,
} from '@/components/ui/dialog';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
  footer?: ReactNode;
  /** Allow clicking backdrop to close (light-dismiss) */
  lightDismiss?: boolean;
  className?: string;
}

/**
 * Modal — wraps shadcn Dialog with Imemory styling.
 * 
 * Features:
 * - Focus trap and keyboard Escape (via shadcn Dialog / Radix base-ui)
 * - Optional backdrop click to close (lightDismiss)
 * - Animated entry/exit via shadcn's data-state classes
 */
export function Modal({
  open,
  onClose,
  title,
  children,
  footer,
  lightDismiss = true,
  className,
}: ModalProps) {
  return (
    <Dialog
      open={open}
      disablePointerDismissal={!lightDismiss}
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
    >

      <DialogContent
        showCloseButton={false}
        className={cn(
          'max-w-[min(560px,calc(100vw-2rem))] bg-bg-elevated border-border shadow-lg rounded-xl p-0 overflow-hidden',
          className,
        )}
      >
        {title && (
          <DialogHeader className="flex-row items-center justify-between px-6 py-5 border-b border-border">
            <DialogTitle className="font-display text-lg font-semibold text-text-primary text-balance">
              {title}
            </DialogTitle>
            <DialogClose
              className="flex items-center justify-center rounded-full bg-bg-card text-text-muted border-none cursor-pointer transition-colors duration-150 shrink-0 hover:bg-bg-card-hover hover:text-text-primary size-8"
              aria-label="Close"
            >
              <X size={16} aria-hidden="true" />
            </DialogClose>
          </DialogHeader>
        )}

        <div className="p-6">{children}</div>

        {footer && (
          <DialogFooter className="flex items-center justify-end gap-3 px-6 py-4 border-t border-border">
            {footer}
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
