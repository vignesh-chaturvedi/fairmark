"use client";

import { useEffect, useState } from "react";

/**
 * What the server is doing while a page streams in: the real steps, in the order
 * they run, advancing on a timer and stopping on the last (slowest) one.
 */
export function LoadingStatus({ steps, every = 1500 }: { steps: string[]; every?: number }) {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (steps.length < 2) return;
    const id = setInterval(() => setI((x) => Math.min(x + 1, steps.length - 1)), every);
    return () => clearInterval(id);
  }, [steps.length, every]);

  return (
    <p role="status" aria-live="polite" className="flex min-h-6 items-center gap-2.5 text-sm text-muted">
      <span aria-hidden className="relative flex size-2.5 shrink-0">
        <span className="absolute inline-flex size-full rounded-full bg-[#2f6cc9] opacity-60 motion-safe:animate-ping" />
        <span className="relative inline-flex size-2.5 rounded-full bg-[#2f6cc9]" />
      </span>
      <span key={i} className="motion-safe:animate-[fade-up_300ms_ease-out]">
        {steps[i]}
      </span>
    </p>
  );
}
