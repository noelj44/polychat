"use client";

import { useEffect } from "react";

/**
 * iOS Safari keeps the layout viewport when the keyboard opens and scrolls the
 * page instead – the header would slide out of view. We pin the app shell to the
 * *visual* viewport via CSS variables (--app-height / --app-top) and flag an open
 * keyboard so the bottom safe-area padding can be dropped.
 */
export function useVisualViewport() {
  useEffect(() => {
    const vv = window.visualViewport;
    const root = document.documentElement;
    if (!vv) return;
    let maxHeight = vv.height;
    let frame = 0;

    const apply = () => {
      frame = 0;
      maxHeight = Math.max(maxHeight, vv.height);
      root.style.setProperty("--app-height", `${Math.round(vv.height)}px`);
      root.style.setProperty("--app-top", `${Math.round(vv.offsetTop)}px`);
      root.dataset.keyboard = maxHeight - vv.height > 150 ? "open" : "closed";
      // Undo the page scroll iOS performs when focusing an input.
      if (window.scrollY !== 0 && vv.offsetTop === 0) window.scrollTo(0, 0);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(apply);
    };
    const onOrientation = () => {
      maxHeight = 0;
      schedule();
    };

    apply();
    vv.addEventListener("resize", schedule);
    vv.addEventListener("scroll", schedule);
    window.addEventListener("orientationchange", onOrientation);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      vv.removeEventListener("resize", schedule);
      vv.removeEventListener("scroll", schedule);
      window.removeEventListener("orientationchange", onOrientation);
    };
  }, []);
}
