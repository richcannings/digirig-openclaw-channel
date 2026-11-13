import { describe, it, expect } from "vitest";
import { computeLatencyBreakdown, formatLatencyBreakdown } from "./latency.js";

const T0 = 1_000_000;

describe("computeLatencyBreakdown", () => {
  it("splits unkey→PTT into segments that sum to the total", () => {
    const b = computeLatencyBreakdown({
      rxEndAt: T0,
      rxSilenceMs: 500,
      sttMs: 600,
      dispatchAt: T0 + 650,
      agentRunAt: T0 + 850,
      firstTextAt: T0 + 3850,
      replyReadyAt: T0 + 4650,
      ttsStartAt: T0 + 4660,
      ttsDoneAt: T0 + 4830,
      pttAt: T0 + 4900,
    });
    expect(b.totalMs).toBe(5400);
    expect(b.segments).toEqual([
      { label: "detect", ms: 500 },
      { label: "stt", ms: 600 },
      { label: "prep", ms: 50 },
      { label: "agent start", ms: 200 },
      { label: "first text", ms: 3000 },
      { label: "rest of reply", ms: 800 },
      { label: "tx queue", ms: 10 },
      { label: "tts", ms: 170 },
      { label: "key wait", ms: 70 },
    ]);
    expect(b.segments.reduce((n, s) => n + s.ms, 0)).toBe(b.totalMs);
    expect(b.ackToneAtMs).toBeNull();
  });

  it("merges intervals for missing checkpoints so the sum still holds", () => {
    const b = computeLatencyBreakdown({
      rxEndAt: T0,
      rxSilenceMs: 500,
      sttMs: 600,
      dispatchAt: T0 + 650,
      agentRunAt: T0 + 850,
      // no streamed text
      replyReadyAt: T0 + 4650,
      ttsStartAt: T0 + 7000, // waited behind the standby tone
      ttsDoneAt: T0 + 7170,
      pttAt: T0 + 7300,
      ackToneAt: T0 + 2000,
    });
    expect(b.segments.map((s) => s.label)).toContain("first text+rest of reply");
    expect(b.segments.find((s) => s.label === "tx queue")!.ms).toBe(2350);
    expect(b.segments.reduce((n, s) => n + s.ms, 0)).toBe(b.totalMs);
    expect(b.ackToneAtMs).toBe(2500);
  });

  it("reports no total when we never keyed", () => {
    const b = computeLatencyBreakdown({ rxEndAt: T0, rxSilenceMs: 500, sttMs: 600, dispatchAt: T0 + 650 });
    expect(b.totalMs).toBeNull();
    expect(formatLatencyBreakdown(b)).toMatch(/^unkey→PTT n\/a \(no TX\) = detect 0\.50 \+ stt 0\.60 \+ prep 0\.05$/);
  });
});

describe("formatLatencyBreakdown", () => {
  it("renders seconds and the tone time", () => {
    const line = formatLatencyBreakdown({
      totalMs: 5400,
      segments: [{ label: "detect", ms: 500 }, { label: "stt", ms: 4900 }],
      ackToneAtMs: 2500,
    });
    expect(line).toBe("unkey→PTT 5.40s = detect 0.50 + stt 4.90 (standby tone queued at 2.50s)");
  });
});
