"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

const FAST_MS = 1500;
const SLOW_MS = 10_000;
/** A run takes seconds. After this many quick looks, something is down. */
const FAST_TRIES = 20;

/**
 * Renders the page again until the run has ended, when the page stops
 * including this. Quick at first, then slow: a run waits for as long as a
 * worker is down.
 */
export function BacktestPoller() {
  const router = useRouter();

  useEffect(() => {
    let tries = 0;
    let timer: ReturnType<typeof setTimeout>;
    const next = () => {
      timer = setTimeout(
        () => {
          // A hidden tab doesn't look, so it doesn't use up the quick tries.
          if (!document.hidden) {
            tries += 1;
            router.refresh();
          }
          next();
        },
        tries < FAST_TRIES ? FAST_MS : SLOW_MS
      );
    };
    next();
    return () => clearTimeout(timer);
  }, [router]);

  return null;
}
