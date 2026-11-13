import { promises as fs } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import * as wavefile from "wavefile";
// Named export under ESM resolution, default-wrapped under CJS interop.
const { WaveFile } = ((wavefile as any).WaveFile ? wavefile : (wavefile as any).default) as typeof import("wavefile");

/**
 * Resolves a configured asset path. `~/` expands to the home directory and
 * relative paths resolve against `baseDir` (the plugin root) — NOT the process
 * cwd, which for the gateway service is the user's home directory.
 */
export function resolveAssetPath(filepath: string, baseDir: string): string {
  if (filepath === "~" || filepath.startsWith("~/")) return join(homedir(), filepath.slice(1));
  return isAbsolute(filepath) ? filepath : resolve(baseDir, filepath);
}

export class AudioAssets {
  private static cache = new Map<string, Buffer>();

  /**
   * Loads a mono PCM WAV, converts it to 16-bit at `expectedSampleRate` if needed
   * (once, at load time — e.g. audio/ai.wav is 8-bit 8 kHz), strips its headers,
   * and caches the raw PCM in memory.
   * Returns false (and drops any stale cached copy) if the asset can't be used.
   */
  static async eagerLoad(
    key: string,
    filepath: string,
    expectedSampleRate: number,
    warn: (msg: string) => void = (msg) => console.warn(msg),
  ): Promise<boolean> {
    try {
      const fileBuffer = await fs.readFile(filepath);
      const wav = new WaveFile(fileBuffer);
      const fmt = wav.fmt as { audioFormat: number; sampleRate: number; numChannels: number; bitsPerSample: number };

      if (fmt.audioFormat !== 1 || fmt.numChannels !== 1) {
        throw new Error(`Asset ${filepath} must be Mono PCM WAV`);
      }
      if (fmt.bitsPerSample !== 16) {
        wav.toBitDepth("16");
      }
      if (fmt.sampleRate !== expectedSampleRate) {
        wav.toSampleRate(expectedSampleRate);
      }

      // raw PCM bytes
      const rawPcm = Buffer.from((wav.data as { samples: Uint8Array }).samples);
      this.cache.set(key, rawPcm);
      return true;
    } catch (err) {
      this.cache.delete(key);
      warn(`[digirig] Warning: Failed to load audio asset '${key}' from ${filepath}: ${String(err)}`);
      return false;
    }
  }

  static get(key: string): Buffer | undefined {
    return this.cache.get(key);
  }
}
