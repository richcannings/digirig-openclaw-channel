import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { startLatencyAck } from "./latency-ack.js";

describe("startLatencyAck", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(100_000);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("fires once, timeoutMs after the operator's transmission ended", () => {
    const fire = vi.fn();
    // Dispatch starts 1s after RX end (STT time); the timer counts from RX end.
    startLatencyAck({ timeoutMs: 5000, minDelayMs: 2000, rxEndAt: Date.now() - 1000, fire });
    vi.advanceTimersByTime(3999);
    expect(fire).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fire).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_000);
    expect(fire).toHaveBeenCalledTimes(1);
  });

  it("does not fire once cancelled (reply started speaking)", () => {
    const fire = vi.fn();
    const ack = startLatencyAck({ timeoutMs: 5000, minDelayMs: 2000, rxEndAt: Date.now(), fire });
    vi.advanceTimersByTime(3000);
    ack.cancel();
    ack.toolStarted();
    vi.advanceTimersByTime(60_000);
    expect(fire).not.toHaveBeenCalled();
    expect(ack.fired).toBe(false);
  });

  it("fires early on tool start, but not before the courtesy delay", () => {
    const fire = vi.fn();
    const ack = startLatencyAck({ timeoutMs: 8000, minDelayMs: 2000, rxEndAt: Date.now(), fire });
    vi.advanceTimersByTime(500);
    ack.toolStarted();
    vi.advanceTimersByTime(1499);
    expect(fire).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fire).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_000);
    expect(fire).toHaveBeenCalledTimes(1);
  });

  it("fires immediately on tool start once past the courtesy delay", () => {
    const fire = vi.fn();
    const ack = startLatencyAck({ timeoutMs: 8000, minDelayMs: 2000, rxEndAt: Date.now() - 4000, fire });
    ack.toolStarted();
    vi.advanceTimersByTime(0);
    expect(fire).toHaveBeenCalledTimes(1);
    expect(ack.fired).toBe(true);
  });

  it("never fires sooner than minDelayMs even with a short timeout", () => {
    const fire = vi.fn();
    startLatencyAck({ timeoutMs: 500, minDelayMs: 2000, rxEndAt: Date.now(), fire });
    vi.advanceTimersByTime(1999);
    expect(fire).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fire).toHaveBeenCalledTimes(1);
  });

  it("repeated tool starts still produce a single tone", () => {
    const fire = vi.fn();
    const ack = startLatencyAck({ timeoutMs: 8000, minDelayMs: 0, rxEndAt: Date.now() - 3000, fire });
    ack.toolStarted();
    ack.toolStarted();
    vi.advanceTimersByTime(0);
    ack.toolStarted();
    vi.advanceTimersByTime(60_000);
    expect(fire).toHaveBeenCalledTimes(1);
  });
});
