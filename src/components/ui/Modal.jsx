import React, { useEffect, useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

// Tracks open modals so Escape only closes the topmost dialog and body scroll locks cleanly.
const openModalStack = [];
let previousBodyOverflow = '';

export function Modal({
  isOpen,
  onClose,
  title,
  description,
  children,
  maxWidth = 'max-w-lg',
  footer,
}) {
  const modalId = useId();
  const [stackIndex, setStackIndex] = useState(0);

  useEffect(() => {
    if (!isOpen) return;

    if (openModalStack.length === 0) {
      previousBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }

    openModalStack.push(modalId);
    setStackIndex(openModalStack.length - 1);

    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && openModalStack[openModalStack.length - 1] === modalId) {
        e.stopPropagation();
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      const idx = openModalStack.lastIndexOf(modalId);
      if (idx !== -1) openModalStack.splice(idx, 1);
      if (openModalStack.length === 0) {
        document.body.style.overflow = previousBodyOverflow;
      }
    };
  }, [isOpen, modalId, onClose]);

  if (!isOpen || typeof document === 'undefined') return null;

  const zIndex = 50 + stackIndex * 10;

  return createPortal(
    <div
      className="fixed inset-0 flex items-center justify-center p-3 sm:p-4"
      style={{ zIndex }}
    >
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-ink/45 backdrop-blur-[2px] transition-opacity animate-fade-in"
        onClick={(e) => {
          e.stopPropagation();
          onClose();
        }}
        aria-hidden="true"
      />

      {/* Dialog shell: fixed header & footer with a single smooth scrollable body */}
      <div
        role="dialog"
        aria-modal="true"
        className={`relative w-full ${maxWidth} max-h-[90vh] flex flex-col bg-surface border border-line-strong rounded-xl shadow-pop overflow-hidden z-10 animate-fade-in`}
      >
        <div className="shrink-0 flex items-start justify-between gap-4 px-5 sm:px-6 pt-5 pb-4 border-b border-line bg-surface">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-ink tracking-tight">{title}</h2>
            {description && (
              <p className="mt-1 text-xs text-ink-muted leading-relaxed">{description}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 p-1.5 -mr-1.5 -mt-1 text-ink-faint hover:text-ink hover:bg-sunken rounded-md transition-colors cursor-pointer"
            title="Close dialog"
            aria-label="Close dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 px-5 sm:px-6 py-4 sm:py-5 overflow-y-auto overscroll-contain">
          {children}
        </div>

        {footer && (
          <div className="shrink-0 flex items-center justify-end gap-2.5 px-5 sm:px-6 py-3.5 bg-sunken/60 border-t border-line">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
