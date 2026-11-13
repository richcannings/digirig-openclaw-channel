import { describe, it, expect } from "vitest";
import { AudioAssets, resolveAssetPath } from "./audio-assets.js";
import { promises as fs } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";

// Resolve assets from the repo, not process.cwd() — the gateway's cwd is the
// user's home directory, and a cwd-relative test hid exactly that bug.
const AUDIO_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "audio");

describe("resolveAssetPath", () => {
  it("resolves relative paths against the base dir, not the cwd", () => {
    expect(resolveAssetPath("./audio/ai.wav", "/opt/plugin")).toBe("/opt/plugin/audio/ai.wav");
  });
  it("keeps absolute paths and expands ~", () => {
    expect(resolveAssetPath("/srv/x.wav", "/opt/plugin")).toBe("/srv/x.wav");
    expect(resolveAssetPath("~/tones/x.wav", "/opt/plugin")).toBe(join(homedir(), "tones/x.wav"));
  });
});

describe("AudioAssets", () => {
  it("fails gracefully, warns, and reports false if the file is missing", async () => {
    const warnings: string[] = [];
    const ok = await AudioAssets.eagerLoad("missing", "/does/not/exist.wav", 16000, (m) => warnings.push(m));
    expect(ok).toBe(false);
    expect(AudioAssets.get("missing")).toBeUndefined();
    expect(warnings[0]).toContain("missing");
  });

  it("loads a WAV that already matches the channel rate and strips headers", async () => {
    const path = join(AUDIO_DIR, "standby_short.wav");
    expect(await AudioAssets.eagerLoad("test-standby", path, 16000)).toBe(true);
    const pcm = AudioAssets.get("test-standby")!;
    expect(Buffer.isBuffer(pcm)).toBe(true);
    const fileStat = await fs.stat(path);
    expect(pcm.length).toBeLessThan(fileStat.size);
  });

  it("resamples ai.wav (8 kHz) to the channel rate at load time", async () => {
    const path = join(AUDIO_DIR, "ai.wav");
    expect(await AudioAssets.eagerLoad("test-ai-8k", path, 8000)).toBe(true);
    expect(await AudioAssets.eagerLoad("test-ai-16k", path, 16000)).toBe(true);
    const at8k = AudioAssets.get("test-ai-8k")!.length;
    const at16k = AudioAssets.get("test-ai-16k")!.length;
    // Same duration at twice the rate → ~twice the bytes (16-bit samples).
    expect(Math.abs(at16k - 2 * at8k)).toBeLessThanOrEqual(4);
  });

  it("drops a stale cached asset when a reload fails", async () => {
    await AudioAssets.eagerLoad("reloaded", join(AUDIO_DIR, "ai.wav"), 16000);
    expect(AudioAssets.get("reloaded")).toBeDefined();
    await AudioAssets.eagerLoad("reloaded", "/does/not/exist.wav", 16000, () => {});
    expect(AudioAssets.get("reloaded")).toBeUndefined();
  });
});
