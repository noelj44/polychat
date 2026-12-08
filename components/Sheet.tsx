"use client";

import { useEffect, type ReactNode } from "react";
import { X } from "lucide-react";

/** Bottom sheet (dialog) used for small flows on top of the chat list. */
export default function Sheet({
  title,
  closeLabel,
  onClose,
  children,
  testId,
}: {
  title: string;
  closeLabel: string;
  onClose: () => void;
  children: ReactNode;
  testId?: string;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label={title}>
      <button type="button" aria-label={closeLabel} className="absolute inset-0 cursor-default" onClick={onClose} tabIndex={-1} />
      <div
        className="relative max-h-[92%] w-full max-w-md overflow-y-auto overscroll-contain rounded-t-3xl bg-bar px-[max(1rem,env(safe-area-inset-left))] pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-4 shadow-2xl ring-1 ring-white/10"
        data-testid={testId}
      >
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-[17px] font-semibold">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={closeLabel}
            className="flex h-8 w-8 items-center justify-center rounded-full bg-white/[0.08] text-white/80"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
