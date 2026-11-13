import { describe, expect, it } from "vitest";
import {
  formatLatencyReport,
  isLatencyReportRequest,
  parseLatencyMetrics,
  spokenModelName,
  summarizeLatency,
  type LatencyMetric,
} from "./latency-report.js";

const turn = (total: number, extra: Partial<LatencyMetric> = {}): LatencyMetric => ({
  unkeyToPttMs: total,
  rxSilenceMs: 500,
  sttMs: 400,
  agentStartMs: 200,
  firstTextMs: 900,
  llmMs: 1000,
  ttsMs: 150,
  txQueueMs: 0,
  keyWaitMs: 50,
  ...extra,
});

describe("isLatencyReportRequest", () => {
  it.each([
    "Seven, this is W6RGC, give me a latency report",
    "what's your response time looking like",
    "how fast are you responding today",
    "give me a turnaround report",
  ])("matches %j", (text) => expect(isLatencyReportRequest(text)).toBe(true));

  it.each(["radio check", "what's the weather", "send DTMF seven six seven"])(
    "ignores %j",
    (text) => expect(isLatencyReportRequest(text)).toBe(false),
  );
});

describe("parseLatencyMetrics", () => {
  it("keeps METRIC lines and skips others and torn lines", () => {
    const log = [
      JSON.stringify({ type: "RX", text: "hi" }),
      JSON.stringify({ type: "METRIC", unkeyToPttMs: 2500 }),
      '{"type":"METRIC","unkeyToPttMs":',
    ].join("\n");
    expect(parseLatencyMetrics(log)).toEqual([{ type: "METRIC", unkeyToPttMs: 2500 }]);
  });
});

describe("summarizeLatency", () => {
  it("averages totals and components over answered turns only", () => {
    const s = summarizeLatency([turn(2000), turn(4000), { unkeyToPttMs: null, sttMs: 9999 }])!;
    expect(s.turns).toBe(2);
    expect(s.avgMs).toBe(3000);
    expect(s.medianMs).toBe(3000);
    expect([s.minMs, s.maxMs]).toEqual([2000, 4000]);
    expect(s.components.map((c) => c.label)).toEqual([
      "end-of-speech detection",
      "speech to text",
      "agent setup",
      "model to first words",
      "rest of the reply",
      "text to speech",
      "transmit queue and channel wait",
    ]);
    expect(s.components.find((c) => c.label === "speech to text")!.avgMs).toBe(400);
    expect(s.components.find((c) => c.label === "rest of the reply")!.avgMs).toBe(100);
  });

  it("uses only the most recent maxTurns", () => {
    const s = summarizeLatency([turn(9000), turn(1000), turn(3000)], { maxTurns: 2 })!;
    expect(s.avgMs).toBe(2000);
  });

  it("drops turns older than sinceMs", () => {
    const old = turn(9000, { ts: "2026-10-19T00:00:00.000Z" });
    const recent = turn(2000, { ts: "2026-10-20T12:00:00.000Z" });
    const s = summarizeLatency([old, recent], { sinceMs: Date.parse("2026-10-20T00:00:00Z") })!;
    expect(s.turns).toBe(1);
  });

  it("counts turns per model, marking ones logged without a model", () => {
    const s = summarizeLatency([
      turn(2000, { model: "google/flash-lite", thinking: "low" }),
      turn(2000, { model: "google/flash-lite", thinking: "low" }),
      turn(5000),
    ])!;
    expect(s.models).toEqual({ "Flash Lite (thinking low)": 2, unrecorded: 1 });
  });

  it("prefers turns on the requested model and thinking level", () => {
    const metrics = [
      turn(6000, { model: "google/flash", thinking: "low" }),
      turn(2000, { model: "google/flash-lite", thinking: "low" }),
      turn(3000, { model: "google/flash-lite", thinking: "minimal" }),
    ];
    const s = summarizeLatency(metrics, { model: "google/flash-lite", thinking: "low" })!;
    expect([s.turns, s.avgMs, s.sameModel]).toEqual([1, 2000, true]);
  });

  it("falls back to all turns when none match the requested model", () => {
    const s = summarizeLatency([turn(2000), turn(4000)], { model: "google/flash-lite" })!;
    expect([s.turns, s.sameModel]).toEqual([2, false]);
  });

  it("returns null with no answered turns", () => {
    expect(summarizeLatency([{ unkeyToPttMs: null }])).toBeNull();
  });
});

describe("formatLatencyReport", () => {
  it("renders averages, components, and the current model", () => {
    const text = formatLatencyReport(summarizeLatency([turn(2500, { model: "m", thinking: "low" })]), {
      model: "google/gemini-3.5-flash-lite",
      thinking: "low",
    });
    expect(text).toContain("[Latency Report Data: last 1 answered turns.");
    expect(text).toContain("average 2.5s");
    expect(text).toContain("model to first words 0.9s");
    expect(text).toContain("Current model Gemini 3.5 Flash Lite, thinking level low.");
    expect(text).toContain("Models used: M (thinking low) x1.");
  });

  it("speaks model ids without provider, slashes, or dashes", () => {
    expect(spokenModelName("google/gemini-3.5-flash-lite")).toBe("Gemini 3.5 Flash Lite");
    expect(spokenModelName("ollama/gemma4:12b")).toBe("Gemma4:12b");
  });

  it("says so when there is nothing to report", () => {
    expect(formatLatencyReport(null, {})).toContain("no answered turns logged in the last 24 hours");
  });
});
