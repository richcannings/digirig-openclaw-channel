/**
 * Per-turn latency breakdown: where the time goes between the operator
 * unkeying and our PTT keying up. Checkpoints are epoch ms; any that didn't
 * happen (no streamed text, TX dropped, …) are left undefined and their
 * interval merges into the next one, so the segments always sum to the total.
 */
export type TurnTimestamps = {
  /** Silence detector closed the RX session. */
  rxEndAt: number;
  /** Trailing silence the detector waited for: the operator unkeyed this long before rxEndAt. */
  rxSilenceMs: number;
  sttMs?: number | null;
  dispatchAt?: number;
  agentRunAt?: number;
  firstTextAt?: number;
  replyReadyAt?: number;
  ttsStartAt?: number;
  ttsDoneAt?: number;
  pttAt?: number;
  ackToneAt?: number;
};

export type LatencySegment = { label: string; ms: number };

export type LatencyBreakdown = {
  /** Operator unkey → our PTT, or null if we never keyed. */
  totalMs: number | null;
  segments: LatencySegment[];
  /** When the standby tone was queued, relative to the operator unkeying. */
  ackToneAtMs: number | null;
};

export function computeLatencyBreakdown(t: TurnTimestamps): LatencyBreakdown {
  const unkeyAt = t.rxEndAt - Math.max(0, t.rxSilenceMs || 0);
  const sttDoneAt = t.sttMs != null ? t.rxEndAt + t.sttMs : undefined;
  const checkpoints: Array<[string, number | undefined]> = [
    ["detect", t.rxEndAt],
    ["stt", sttDoneAt],
    ["prep", t.dispatchAt],
    ["agent start", t.agentRunAt],
    ["first text", t.firstTextAt],
    ["rest of reply", t.replyReadyAt],
    ["tx queue", t.ttsStartAt],
    ["tts", t.ttsDoneAt],
    ["key wait", t.pttAt],
  ];

  const segments: LatencySegment[] = [];
  let prevAt = unkeyAt;
  let pending: string[] = [];
  for (const [label, at] of checkpoints) {
    pending.push(label);
    if (at == null) continue;
    segments.push({ label: pending.join("+"), ms: Math.max(0, at - prevAt) });
    prevAt = Math.max(prevAt, at);
    pending = [];
  }

  return {
    totalMs: t.pttAt != null ? Math.max(0, t.pttAt - unkeyAt) : null,
    segments,
    ackToneAtMs: t.ackToneAt != null ? Math.max(0, t.ackToneAt - unkeyAt) : null,
  };
}

const sec = (ms: number) => (ms / 1000).toFixed(2);

export function formatLatencyBreakdown(b: LatencyBreakdown): string {
  const parts = b.segments.map((s) => `${s.label} ${sec(s.ms)}`).join(" + ");
  const head = b.totalMs != null ? `unkey→PTT ${sec(b.totalMs)}s` : "unkey→PTT n/a (no TX)";
  const tone = b.ackToneAtMs != null ? ` (standby tone queued at ${sec(b.ackToneAtMs)}s)` : "";
  return `${head} = ${parts}${tone}`;
}
