"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Re-render the server components every `seconds` so live numbers stay current. */
export function AutoRefresh({ seconds = 60 }: { seconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    const id = setInterval(() => router.refresh(), seconds * 1000);
    return () => clearInterval(id);
  }, [router, seconds]);
  return null;
}
