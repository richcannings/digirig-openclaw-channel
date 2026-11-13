/**
 * Latency acknowledgment: sends at most one short tone per turn when the AI is
 * slow to answer, so the operator hears "working on it" instead of dead air.
 *
 * Fires `timeoutMs` after the operator's transmission ended, or as soon as a
 * tool call starts (lookups are the reliably slow case) — but never sooner than
 * `minDelayMs` after the transmission ended, so the tone can't key up on top of
 * the operator or the repeater tail. `cancel()` once the reply starts speaking.
 */
export type LatencyAck = {
  toolStarted(): void;
  cancel(): void;
  readonly fired: boolean;
};

export function startLatencyAck(opts: {
  timeoutMs: number;
  minDelayMs: number;
  /** Epoch ms when the operator's transmission ended. */
  rxEndAt: number;
  fire: () => void;
  now?: () => number;
}): LatencyAck {
  const now = opts.now ?? Date.now;
  let timer: NodeJS.Timeout | null = null;
  let fired = false;
  let cancelled = false;

  const clear = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };

  const scheduleAt = (msAfterRxEnd: number) => {
    clear();
    const delayMs = Math.max(0, opts.rxEndAt + Math.max(msAfterRxEnd, opts.minDelayMs) - now());
    timer = setTimeout(() => {
      timer = null;
      if (fired || cancelled) return;
      fired = true;
      opts.fire();
    }, delayMs);
  };

  scheduleAt(opts.timeoutMs);

  return {
    toolStarted() {
      if (!fired && !cancelled) scheduleAt(0);
    },
    cancel() {
      cancelled = true;
      clear();
    },
    get fired() {
      return fired;
    },
  };
}
