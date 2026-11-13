import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";

export type AudioMonitorConfig = {
  device: string;
  sampleRate: number;
  channels: number;
  frameMs: number;
  preRollMs: number;
  energyThreshold: number;
  carrierSenseThreshold: number;
  energyLogIntervalMs: number;
  minSpeechMs: number;
  maxSilenceMs: number;
  maxRecordMs: number;
  busyHoldMs: number;
  startCooldownMs: number;
};

export type AudioUtterance = {
  pcm: Buffer;
  sampleRate: number;
  channels: number;
  startAt: number;
  endAt: number;
  reason: string;
  rms: number;
  peak: number;
  rmsDb: number;
  peakDb: number;
};

// High-pass cutoff for the energy measurement. Voice on an FM radio's audio out
// sits well above this; what it removes is the DC offset the radio's audio
// stage steps to when the squelch opens or closes. That offset decays over
// ~1.5 s and, left in, keeps frame RMS above carrierSenseThreshold long after
// the operator unkeys — measured on a UV-5R + DigiRig at ~1.8 s of extra
// end-of-speech detection delay.
const ENERGY_HIGHPASS_HZ = 100;

export class AudioMonitor extends EventEmitter {
  private config: AudioMonitorConfig;
  private dcBlocker: DcBlocker;
  private proc: ReturnType<typeof spawn> | null = null;
  private stopped = false;
  private recording = false;
  private mutedUntil = 0;
  private restartTimer: NodeJS.Timeout | null = null;
  private restartDelayMs = 500;
  private utteranceBuffers: Buffer[] = [];
  private utteranceMs = 0;
  private silenceMs = 0;
  private lastActiveAt = 0;
  private lastFrameEnergy = 0;
  private lastFrameAt = 0;
  private lastEndAt = 0;
  private stallTimer: NodeJS.Timeout | null = null;
  private preRollFrames: Buffer[] = [];
  private preRollMaxFrames: number;
  private energyLogTimer: NodeJS.Timeout | null = null;
  private energyLogSamples = 0;
  private energyLogSum = 0;

  constructor(config: AudioMonitorConfig) {
    super();
    this.config = config;
    this.dcBlocker = new DcBlocker(config.sampleRate, ENERGY_HIGHPASS_HZ);
    const frameMs = Math.max(5, config.frameMs);
    this.preRollMaxFrames = Math.ceil(config.preRollMs / frameMs);
  }

  start(): void {
    if (this.proc) {
      return;
    }

    this.lastFrameAt = Date.now();
    this.startStallTimer();
    this.startEnergyLogTimer();

    const args = [
      "-D",
      this.config.device,
      "-f",
      "S16_LE",
      "-r",
      String(this.config.sampleRate),
      "-c",
      String(this.config.channels),
      "-t",
      "raw",
    ];

    this.proc = spawn("arecord", args, {
      stdio: ["ignore", "pipe", "pipe"],
    });

    this.proc.stdout?.on("data", (chunk: Buffer) => {
      this.handleChunk(chunk);
    });
    this.proc.stderr?.on("data", (chunk: Buffer) => {
      this.emit("log", chunk.toString());
    });
    this.proc.on("exit", (code) => {
      if (!this.stopped) {
        this.emit("error", new Error(`arecord exited with ${code ?? "unknown"}`));
        this.scheduleRestart();
      }
    });
  }

  stop(): void {
    this.stopped = true;
    this.clearRestartTimer();
    this.clearStallTimer();
    this.clearEnergyLogTimer();
    if (this.proc) {
      this.proc.kill("SIGTERM");
      this.proc = null;
    }
  }

  getBusy(): boolean {
    return Date.now() - this.lastActiveAt < this.config.busyHoldMs;
  }

  /** Returns true if the most recent audio frame had energy above carrier sense threshold. */
  isCarrierPresent(): boolean {
    // If the last frame is stale (>200ms old), we can't tell — assume clear.
    if (Date.now() - this.lastFrameAt > 200) return false;
    return this.lastFrameEnergy >= this.config.carrierSenseThreshold;
  }

  /** Returns the RMS energy of the most recent audio frame. */
  getLastEnergy(): number {
    return this.lastFrameEnergy;
  }

  clearMute(): void { this.mutedUntil = 0; }

  muteFor(ms: number): void {
    this.mutedUntil = Math.max(this.mutedUntil, Date.now() + Math.max(0, ms));
  }

  private handleChunk(chunk: Buffer): void {
    // Track when the last audio chunk arrived — isCarrierPresent() and the
    // stall detector both rely on this. Must be updated even if the chunk is
    // too short for a single frame, so we do it up-front.
    this.lastFrameAt = Date.now();

    const frameBytes = Math.floor(
      (this.config.sampleRate * this.config.channels * 2 * this.config.frameMs) / 1000,
    );

    for (let offset = 0; offset + frameBytes <= chunk.length; offset += frameBytes) {
      const frame = chunk.subarray(offset, offset + frameBytes);
      // Thresholds compare against AC energy; the utterance keeps the raw frame.
      const energy = this.dcBlocker.rms(frame);
      this.lastFrameEnergy = energy;
      this.emit("energy", energy);
      if (this.config.energyLogIntervalMs > 0) {
        this.energyLogSamples += 1;
        this.energyLogSum += energy;
      }

      if (energy >= this.config.carrierSenseThreshold) {
        this.lastActiveAt = Date.now();
      }

      if (Date.now() < this.mutedUntil) {
        this.preRollFrames = [];
        if (this.recording) {
          this.finishUtterance("tx");
        }
        continue;
      }

      if (!this.recording) {
        this.storePreRoll(frame);
        if (energy >= this.config.energyThreshold) {
          if (Date.now() - this.lastEndAt < this.config.startCooldownMs) {
            continue;
          }
          this.recording = true;
          this.emit("recording-start", { energy, at: Date.now() });
          if (this.preRollFrames.length) {
            for (const preRoll of this.preRollFrames) {
              this.emit("recording-frame", preRoll);
            }
          }
          this.utteranceBuffers = this.preRollFrames.slice();
          this.preRollFrames = [];
          this.utteranceMs = 0;
          this.silenceMs = 0;
        }
      }

      if (this.recording) {
        this.emit("recording-frame", frame);
        this.utteranceBuffers.push(frame);
        this.utteranceMs += this.config.frameMs;
        
        // Use carrierSenseThreshold instead of energyThreshold to maintain recording
        // (Allows the operator to pause/breathe while keeping the PTT down).
        // NOTE: If mid-sentence dropouts still occur because the radio's open-squelch static
        // is exceptionally quiet, `carrierSenseThreshold` can be configured to absolute `0.0`.
        // This will force the system to act as a raw PTT tracker, only closing the recording
        // when the hardware USB soundcard reports absolute digital zero (squelch fully closed).
        if (energy < this.config.carrierSenseThreshold) {
          this.silenceMs += this.config.frameMs;
        } else {
          this.silenceMs = 0;
        }

        const minSpeechMet = this.utteranceMs >= this.config.minSpeechMs;
        const silenceExceeded = this.silenceMs >= this.config.maxSilenceMs;
        const recordExceeded = this.utteranceMs >= this.config.maxRecordMs;

        if ((minSpeechMet && silenceExceeded) || recordExceeded) {
          const reason = recordExceeded ? "maxRecord" : "silence";
          this.finishUtterance(reason);
        }
      }
    }
  }

  private storePreRoll(frame: Buffer): void {
    if (this.preRollMaxFrames <= 0) {
      return;
    }
    this.preRollFrames.push(frame);
    if (this.preRollFrames.length > this.preRollMaxFrames) {
      this.preRollFrames.shift();
    }
  }

  private finishUtterance(reason: "silence" | "maxRecord" | "tx"): void {
    const pcm = Buffer.concat(this.utteranceBuffers);
    this.recording = false;
    this.lastEndAt = Date.now();
    this.emit("recording-end", {
      durationMs: this.utteranceMs,
      silenceMs: this.silenceMs,
      reason,
      at: Date.now(),
    });
    this.utteranceBuffers = [];
    this.utteranceMs = 0;
    this.silenceMs = 0;

    if (pcm.length === 0) {
      return;
    }

    let sumSquares = 0;
    let peak = 0;
    const sampleCount = Math.floor(pcm.length / 2);
    for (let i = 0; i < sampleCount; i++) {
      const sample = pcm.readInt16LE(i * 2) / 32768;
      sumSquares += sample * sample;
      const abs = Math.abs(sample);
      if (abs > peak) peak = abs;
    }
    const fullRms = Math.sqrt(sumSquares / Math.max(1, sampleCount));
    const rmsDb = 20 * Math.log10(fullRms || 1e-9);
    const peakDb = 20 * Math.log10(peak || 1e-9);

    // Discard clip only if peak energy never reached half of energyThreshold (e.g. noise glitch)
    if (peak < this.config.energyThreshold * 0.5) {
      this.emit("log", `discarded low-energy clip (peak=${peak.toFixed(4)}, fullRms=${fullRms.toFixed(4)})`);
      return;
    }

    this.emit("utterance", {
      pcm,
      sampleRate: this.config.sampleRate,
      channels: this.config.channels,
      startAt: Date.now(),
      endAt: Date.now(),
      reason,
      rms: fullRms,
      peak,
      rmsDb,
      peakDb,
    } as AudioUtterance);
  }

  private startStallTimer(): void {
    if (this.stallTimer) {
      return;
    }
    const checkIntervalMs = Math.max(500, this.config.frameMs * 4);
    const stallThresholdMs = Math.max(2000, this.config.frameMs * 50);
    this.stallTimer = setInterval(() => {
      if (this.stopped) {
        return;
      }
      if (!this.proc) {
        return;
      }
      if (Date.now() - this.lastFrameAt > stallThresholdMs) {
        this.emit("error", new Error("arecord stalled"));
        this.scheduleRestart();
      }
    }, checkIntervalMs);
  }

  private clearStallTimer(): void {
    if (this.stallTimer) {
      clearInterval(this.stallTimer);
      this.stallTimer = null;
    }
  }

  private startEnergyLogTimer(): void {
    if (this.energyLogTimer) {
      return;
    }
    if (!this.config.energyLogIntervalMs || this.config.energyLogIntervalMs <= 0) {
      return;
    }
    this.energyLogTimer = setInterval(() => {
      if (this.stopped) {
        return;
      }
      if (this.energyLogSamples === 0) {
        return;
      }
      const avg = this.energyLogSum / this.energyLogSamples;
      this.emit(
        "log",
        `energy avg=${avg.toFixed(4)} over ${this.energyLogSamples} frames (thr=${this.config.energyThreshold})`,
      );
      this.energyLogSamples = 0;
      this.energyLogSum = 0;
    }, this.config.energyLogIntervalMs);
  }

  private clearEnergyLogTimer(): void {
    if (this.energyLogTimer) {
      clearInterval(this.energyLogTimer);
      this.energyLogTimer = null;
    }
    this.energyLogSamples = 0;
    this.energyLogSum = 0;
  }

  private scheduleRestart(): void {
    if (this.stopped) {
      return;
    }
    if (this.restartTimer) {
      return;
    }
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      this.restart();
    }, this.restartDelayMs);
  }

  private clearRestartTimer(): void {
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
  }

  private restart(): void {
    if (this.stopped) {
      return;
    }
    if (this.proc) {
      this.proc.kill("SIGTERM");
      this.proc = null;
    }
    this.clearStallTimer();
    this.clearEnergyLogTimer();
    this.start();
  }
}

/**
 * One-pole DC-blocking high-pass filter (y[n] = x[n] - x[n-1] + R·y[n-1]) that
 * reports the RMS of each filtered PCM16 frame. Keeps state across frames so
 * frame boundaries don't add clicks.
 */
export class DcBlocker {
  private readonly r: number;
  private prevIn = 0;
  private prevOut = 0;

  constructor(sampleRate: number, cutoffHz: number) {
    this.r = Math.exp((-2 * Math.PI * cutoffHz) / sampleRate);
  }

  rms(frame: Buffer): number {
    const samples = Math.floor(frame.length / 2);
    if (samples === 0) return 0;
    let sum = 0;
    for (let i = 0; i < samples; i++) {
      const x = frame.readInt16LE(i * 2) / 32768;
      const y = x - this.prevIn + this.r * this.prevOut;
      this.prevIn = x;
      this.prevOut = y;
      sum += y * y;
    }
    return Math.sqrt(sum / samples);
  }
}

export function computeRms(frame: Buffer): number {
  if (frame.length < 2) {
    return 0;
  }
  let sum = 0;
  for (let i = 0; i < frame.length; i += 2) {
    const sample = frame.readInt16LE(i) / 32768;
    sum += sample * sample;
  }
  const mean = sum / (frame.length / 2);
  return Math.sqrt(mean);
}
