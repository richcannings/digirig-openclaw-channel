/**
 * On-air latency report: when the operator asks for one, the runtime averages
 * recent turns from the METRIC lines in the digirig transcript log and appends
 * a [Latency Report Data] block to that message for the model to speak, the
 * same way formatSignalReport() feeds RST reports.
 */

/** The METRIC fields the report reads (see the `timing` object in runtime.ts). */
export type LatencyMetric = {
  ts?: string;
  unkeyToPttMs?: number | null;
  rxSilenceMs?: number | null;
  sttMs?: number | null;
  agentStartMs?: number | null;
  firstTextMs?: number | null;
  llmMs?: number | null;
  ttsMs?: number | null;
  txQueueMs?: number | null;
  keyWaitMs?: number | null;
  model?: string;
  thinking?: string;
};

export type LatencySummary = {
  turns: number;
  /** True when only turns on the requested model and thinking level were used. */
  sameModel: boolean;
  avgMs: number;
  medianMs: number;
  minMs: number;
  maxMs: number;
  /** Average per component, in pipeline order, over the turns that recorded it. */
  components: Array<{ label: string; avgMs: number }>;
  /** Turns per spoken model name + thinking ("unrecorded" for turns logged before models were). */
  models: Record<string, number>;
};

const LATENCY_REQUEST =
  /\b(latency|latencies|response times?|turn ?around|how (fast|quick(ly)?) (are|is|do)|speed report)\b/i;

/** Does this transcription ask for a latency report? */
export function isLatencyReportRequest(text: string): boolean {
  return LATENCY_REQUEST.test(text);
}

const num = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;

// Operator-facing components, in pipeline order. Each maps one turn's METRIC
// to milliseconds, or undefined when that turn didn't record it.
const COMPONENTS: Array<[string, (m: LatencyMetric) => number | undefined]> = [
  ["end-of-speech detection", (m) => num(m.rxSilenceMs)],
  ["speech to text", (m) => num(m.sttMs)],
  ["agent setup", (m) => num(m.agentStartMs)],
  ["model to first words", (m) => num(m.firstTextMs)],
  ["rest of the reply", (m) => {
    const llm = num(m.llmMs), first = num(m.firstTextMs);
    return llm != null && first != null ? Math.max(0, llm - first) : undefined;
  }],
  ["text to speech", (m) => num(m.ttsMs)],
  ["transmit queue and channel wait", (m) => {
    const queue = num(m.txQueueMs), wait = num(m.keyWaitMs);
    return queue == null && wait == null ? undefined : (queue ?? 0) + (wait ?? 0);
  }],
];

/** Parse METRIC entries out of digirig JSONL log text; other lines are skipped. */
export function parseLatencyMetrics(logText: string): LatencyMetric[] {
  const out: LatencyMetric[] = [];
  for (const line of logText.split("\n")) {
    if (!line.includes('"type":"METRIC"')) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      // A partially written last line; skip it.
    }
  }
  return out;
}

/**
 * Summarize the most recent `maxTurns` answered turns (those that keyed up)
 * logged at or after `sinceMs`. With `model`, only turns logged on that model
 * and thinking level count, so a model change doesn't skew the numbers;
 * if none were, all turns count. Returns null when there are none.
 */
export function summarizeLatency(
  metrics: LatencyMetric[],
  opts: { maxTurns?: number; sinceMs?: number; model?: string; thinking?: string } = {},
): LatencySummary | null {
  const maxTurns = opts.maxTurns ?? 10;
  const recent = metrics
    .filter((m) => num(m.unkeyToPttMs) != null)
    .filter((m) => opts.sinceMs == null || !m.ts || Date.parse(m.ts) >= opts.sinceMs!);
  const sameModel = opts.model
    ? recent.filter((m) => m.model === opts.model && (opts.thinking == null || m.thinking === opts.thinking))
    : [];
  const answered = (sameModel.length ? sameModel : recent).slice(-maxTurns);
  if (!answered.length) return null;

  const totals = answered.map((m) => m.unkeyToPttMs as number).sort((a, b) => a - b);
  const mid = Math.floor(totals.length / 2);
  const average = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

  const components = COMPONENTS.flatMap(([label, get]) => {
    const values = answered.map(get).filter((v): v is number => v != null);
    return values.length ? [{ label, avgMs: average(values) }] : [];
  });

  const models: Record<string, number> = {};
  for (const m of answered) {
    const key = m.model ? `${spokenModelName(m.model)} (thinking ${m.thinking ?? "default"})` : "unrecorded";
    models[key] = (models[key] ?? 0) + 1;
  }

  return {
    turns: answered.length,
    sameModel: sameModel.length > 0,
    avgMs: average(totals),
    medianMs: totals.length % 2 ? totals[mid] : (totals[mid - 1] + totals[mid]) / 2,
    minMs: totals[0],
    maxMs: totals[totals.length - 1],
    components,
    models,
  };
}

const sec = (ms: number) => (ms / 1000).toFixed(1);

/** "google/gemini-3.5-flash-lite" → "Gemini 3.5 Flash Lite", so TTS doesn't read slashes and dashes. */
export function spokenModelName(model: string): string {
  return (model.split("/").pop() ?? model)
    .split(/[-_]+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(" ");
}

/** The block appended to the operator's message (see prompt/perception.ts). */
export function formatLatencyReport(
  summary: LatencySummary | null,
  current: { model?: string; thinking?: string },
): string {
  const model = current.model ? spokenModelName(current.model) : "unknown";
  const now = `Current model ${model}, thinking level ${current.thinking ?? "default"}.`;
  if (!summary) {
    return `\n[Latency Report Data: no answered turns logged in the last 24 hours. ${now}]`;
  }
  const parts = summary.components.map((c) => `${c.label} ${sec(c.avgMs)}s`).join(", ");
  const models = Object.entries(summary.models)
    .map(([name, n]) => `${name} x${n}`)
    .join(", ");
  const scope = summary.sameModel ? " on the current model and thinking level" : "";
  return (
    `\n[Latency Report Data: last ${summary.turns} answered turns${scope}. Time from the operator unkeying to our ` +
    `transmitter keying: average ${sec(summary.avgMs)}s, median ${sec(summary.medianMs)}s, ` +
    `fastest ${sec(summary.minMs)}s, slowest ${sec(summary.maxMs)}s. Average components: ${parts}. ` +
    `Models used: ${models}. ${now}]`
  );
}
