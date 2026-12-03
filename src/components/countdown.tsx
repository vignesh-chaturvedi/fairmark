"use client";

import { useEffect, useState } from "react";
import { fmtCountdown } from "@/lib/hero";

/** Live countdown to `to`, ticking each second. `initial` is the server's text, so hydration matches. */
export function Countdown({ to, initial }: { to: string; initial: string }) {
  const [text, setText] = useState(initial);
  useEffect(() => {
    const target = Date.parse(to);
    const tick = () => setText(fmtCountdown(target - Date.now()));
    const raf = requestAnimationFrame(tick);
    const id = setInterval(tick, 1000);
    return () => {
      cancelAnimationFrame(raf);
      clearInterval(id);
    };
  }, [to]);
  return <span className="num">{text}</span>;
}
