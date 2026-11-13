# Public Release Plan

Turn `digirig-openclaw-channel` from "Rich's personal ham station on GitHub"
into a plugin any OpenClaw user can discover, install, configure for their
own station, and get on the air with in one afternoon.

---

## 1. Goals

1. **Zero personal-brand leakage.** A fresh install should never speak or
   log Rich's callsign, name, club roster, or repeater unless the new user
   explicitly configures it. This is the hard constraint — verified by a
   grep that returns no live matches for `W6RGC`, `Rich`, `WB6DWP`, `K6BJ`,
   `SCCARC`, `Overlord`, or `Santa Cruz` in shipped code or assets.

2. **Discoverable from OpenClaw's own tooling.** A user searching
   `openclaw plugins search ham radio` (digirig, amateur radio, voice radio, or similar) should find this plugin
   listed with a clear description of what it does.

3. **Installable in one command.** From a fresh Ubuntu/Debian machine with
   OpenClaw already installed and a DigiRig plugged in, a new user should
   be able to run one install command, answer a small number of setup
   questions, and be transmitting. Or simply ask openclaw to install.

4. **Working defaults or clear "you must set this."** Every config value
   either has a safe generic default OR the setup wizard forces the user
   to pick one before proceeding. No silent misconfigurations.

## 2. Non-goals

- Building an OpenClaw plugin marketplace ourselves. If one exists, we
  submit to it; if not, we lean on git-URL install.
- Auto-detecting the operator's callsign, location, or club. Those are
  legal / social identity — the operator names them, we don't guess.
- Windows or macOS support beyond what's already implicit. Linux + ALSA
  stays primary.
- Supporting radios other than what already works (any radio the DigiRig
  supports via RTS PTT).

---

## 3. Anti-personalization audit

Concrete grep-verified findings. Fix approach in each block.

### 3.1 Shipped audio assets that speak Rich's callsign

- `audio/standby_long.wav` (46 KB) — TTS "Stand by. W6RGC stroke AI."
- `audio/error.wav` (83 KB) — TTS "I'm sorry, I cannot do that Dave. W6RGC stroke AI."
- `audio/standby_short.wav`, `audio/ai.wav` — verify content

**Problem:** these get played over the air by the latency-ack path. A new
user would broadcast "W6RGC stroke AI" from their radio.

**Fix approach:**
- Ship **generic** WAVs that don't include a callsign:
  - `standby_long.wav`: "Please stand by." (~1.5 s)
  - `error.wav`: "System error. Please try again." (~2 s)
- Rewrite `scripts/generate-assets.sh` to accept a callsign parameter and
  regenerate personalized WAVs on demand (so Rich can keep his flavor
  locally). Setup wizard offers this as an optional step after the user
  configures their callsign.
- Update `docs/DESIGN_audio_assets.md` and `docs/PRD_latency_ack.md`
  example strings to be generic.

### 3.2 Hardcoded SCCARC roster path

- `src/runtime.ts:77` — `~/.openclaw/workspace/references/sccarc-roster.csv`

**Problem:** Path names a specific ham club. If missing, `loadKnownCallsigns()`
already degrades gracefully (returns `[]`). So the FUNCTION works fine for
a new user — but the identifier leaks a Santa Cruz–specific brand.

**Fix approach:**
- Rename constant / path to a generic name:
  `~/.openclaw/workspace/references/callsign-roster.csv`
- Document the CSV format (`callsign,name`) in the setup wizard output
  and README so users can drop in their own club roster.
- If desired, ship an **example** roster with a `# Fill in your club's
  callsigns here` header row and no real callsigns.

### 3.3 Config defaults, examples, and setup helpers

**File: `src/defaults.ts`**
- Line 22 comment example is `"Seven,7,Overlord"`. Fine as example if the
  wizard also offers to change it. Keep, but the wizard should show a
  generic default, not "Overlord."

**File: `src/prompt/operators.ts:5`**
- Comment example is `WB6DWP`. Replace with a generic placeholder like
  `EXAMPLE1` or an obviously-fake callsign.

**File: `index.ts:239-243`**
- The `/digirig setup` command output prints personalized examples
  (Seven,7,Overlord, WB6DWP). Rewrite the output to use `YOURCALL/AI`,
  `AssistantName`, and a fake callsign like `KN0EX1MPL` for known
  operators.

**File: `openclaw.plugin.json:129`**
- Schema description example is "Westside Santa Cruz". Change to a
  neutral placeholder like "e.g. `Downtown Portland`".

**File: `scripts/setup.sh:86`**
- `"YourName,7,Overlord"` — remove Overlord: `"YourName,YourAssistant"`.

**File: `scripts/self-test.sh:30`**
- `"Overlord, this is Rich W6RGC. Give me a radio check..."` — replace
  with `"[Your assistant name], this is [Your callsign]. Radio check."`.

### 3.4 README and docs

**File: `README.md`**
- Line 7 hero: "Currently operating as W6RGC/AI (Seven) on the K6BJ
  repeater in Santa Cruz, California." — reword. Recommend a section
  called **Rich's live station (as an example)** near the bottom with
  Rich's specifics, and keep the hero brand-neutral.
- Line 63 clone URL: change to a canonical URL (see §4 on distribution
  — if we settle on `github.com/openclaw/digirig` as the canonical repo,
  update; otherwise leave as `richcannings/...`).
- Line 98, 219, 226, 247, 352 — personalized examples throughout.
  Reword to `YOURCALL`, `EXAMPLE1`, etc.
- Line 35, 247 — replace "SCCARC roster" with "your club roster."

**File: `docs/DTMF-DESIGN.md`**
- Examples on lines 39, 90, 96, 102, 126–127 use `W6RGC`. Generic.

**File: `skills/digirig-tones/references/k6bj-codes.md`**
- Very Santa Cruz specific. Options:
  - **Keep, rename, generalize:** move to `references/example-repeater-codes.md`
    with a big "This is an example — replace with codes for your local
    repeater" banner.
  - **Delete entirely:** users add their own reference files.
  - **Recommend:** keep as an example (it's realistic and useful) but
    rename + prepend the banner.

**File: `skills/digirig-tones/SKILL.md:29, 41, 47`**
- Callsign example (line 29) — use `YOURCALL`.
- Line 41/47 references K6BJ codes; update to point at whichever file
  we settle on above.

**File: `skills/digirig-aprs/SKILL.md:7`**
- W6RGC example — use `YOURCALL`.

**File: `AGENT.md`**
- Line 35: "SCCARC roster (141 entries)" — reword to a generic
  "callsign roster."
- Line 63, 129: SCCARC mentions.

**File: `docs/DESIGN.md:52, 180`**
- SCCARC, W6RGC mentions.

**File: `docs/PRD_latency_ack.md:44-45`**
- Historical PRD — annotate with a note that the example WAV strings
  used Rich's callsign but the shipped WAVs are generic.

### 3.5 Test fixtures (OK to leave)

- `src/prompt/index.test.ts` uses `W6RGC/AI`, `Seven`, `WB6DWP` as
  test data. **Do not change.** These are fixture values; the
  assertion at line 59 (`expect(prompt).not.toContain("W6RGC")`) *depends*
  on that fixture value being distinctive. Tests aren't shipped strings.

### 3.6 Package metadata

- `package.json:6` — `"author": "Rich Cannings"`. Correct — you are the
  author. Keep. This is metadata about who wrote the code, not runtime
  identity.
- `LICENSE` — `Copyright (c) 2026 Rich Cannings`. Keep. That's the
  copyright holder.

---

## 4. Distribution and discoverability

OpenClaw's `openclaw plugins install` already accepts: local path, archive,
npm spec, git repo, `clawhub:package`, or a marketplace entry.
`openclaw plugins search` queries ClawHub.

### Options (pick one or more)

Implement A and B

**A. Git URL (baseline — no infrastructure needed).**
- Any user runs:
  ```
  openclaw plugins install https://github.com/richcannings/digirig-openclaw-channel
  ```
- Zero coordination. Works today the moment the anti-personalization
  work above is merged.

**B. ClawHub package** (recommended if ClawHub accepts submissions).
- Investigate submission process (`openclaw plugins marketplace` — inspect
  what's discoverable and whether Rich can list a package).
- Publish as `clawhub:openclaw/digirig` or similar.
- Users find it via `openclaw plugins search digirig`.


### Discoverability outside OpenClaw

- Good README hero image / screenshot / short demo GIF. Currently the
  README is text-only.
- SEO in the README hero paragraph — words like "ham radio", "AI", "two-way radio", 
  "voice assistant", "amateur radio", "Whisper", "TTS", "DigiRig",
  "AllStar", "APRS", "Winlink" (if we add it).
- Mention in the OpenClaw docs channel plugins section (if Rich has
  contributor access).

---

## 5. First-run experience

`scripts/setup.sh` is decent; the LLM-facing `/digirig setup` command
prints raw `openclaw config set` invocations. Both need small polish.

### 5.1 `scripts/setup.sh` improvements

- Prompt for and set the operator's callsign, name, and location as
  a mandatory first step (currently the wizard just prints commands
  the user has to type).
- Detect the DigiRig automatically (`lsusb | grep -i "cp210\|silicon"`,
  then look for the corresponding `/dev/ttyUSB*` and `plughw:X,Y`).
  Ask the user to confirm.
- Offer to regenerate `audio/*.wav` with the newly-configured callsign
  by running `scripts/generate-assets.sh` (which we'll update to accept
  a callsign parameter).
- Save a marker file (`~/.openclaw/state/digirig-setup-complete`) so
  a re-run detects "you've done this before" and offers to skip.

### 5.2 `/digirig setup` command output

Print CLI commands with **placeholder tokens** the user must replace
(`YOURCALL/AI`, `AssistantName`, `KN0EX1MPL`) instead of Rich's specifics.

### 5.3 `/digirig doctor` output

Already exists (referenced in setup.sh). Verify it reports actionable
diagnostics for a new user:
- DigiRig detected? Y/N
- STT daemon reachable? Y/N
- TX API reachable? Y/N
- Callsign configured? Y/N (fail loudly if still `N0CALL/AI` default)
- Persona name configured? Y/N (fail if still `Station`)

---

## 6. New-user-facing README rewrite

Currently the README leads with **"Currently operating as W6RGC/AI (Seven)
on the K6BJ repeater in Santa Cruz."** That's a status line for existing
readers. For a new visitor from a Google search, the hero should answer:

- **What is this?** (2 sentences)
- **What do I need to have?** (DigiRig + radio + Linux)
- **How do I install it?** (one command)
- **What does it do?** (feature list — mostly OK today)
- **Where's the config?** (link to setup)

Move Rich's live-station specifics into a **"Rich's station as a live
example"** section near the bottom, with photos, DTMF codes he uses,
and QRZ link if he wants.

---

## 7. Fresh-install validation plan (second computer)

Rich has a second Linux machine for testing.

### 7.1 Prerequisites on the fresh machine

- Fresh OpenClaw install (or scripted from the OpenClaw docs).
- DigiRig plugged in, radio connected.
- No `~/.openclaw/workspace/references/` — verify graceful degradation.

### 7.2 Install path to test

```
openclaw plugins install https://github.com/richcannings/digirig-openclaw-channel
bash ~/.openclaw/plugins/digirig/scripts/setup.sh   # or wherever it lands
```

### 7.3 Success criteria

1. `openclaw channels list` shows `Digirig default: installed, configured, enabled`.
2. No mention of `W6RGC`, `Rich`, `SCCARC`, `Santa Cruz`, `K6BJ`, or
   `Overlord` in any log, transcript, prompt, or spoken audio unless the
   test user explicitly configured them.
3. Latency ack WAVs play a generic "Please stand by." — NOT Rich's callsign.
4. `/digirig setup` walks the test user through picking a callsign,
   name, location, PTT device, and audio device.
5. `/digirig doctor` reports the test user's real config, not Rich's.
6. First radio test: the AI identifies with the test user's callsign
   on the first transmission.

### 7.4 Known-good regression tests

Vitest suite continues to pass (currently 122 tests). Any additional
tests we add for anti-personalization (e.g. `expect(prompt).not.toContain("W6RGC")`
in the test that uses `N0CALL/AI` defaults) should also pass on the
fresh install.

---

## 8. Phased implementation

**M1 — Anti-personalization (blocking for public release).**
- All findings in §3 fixed.
- Generic WAVs shipped; `scripts/generate-assets.sh` accepts callsign.
- Setup wizard rewrites to prompt-and-set instead of print-commands.
- Fresh-install test on the second computer passes §7.3.

**M2 — Distribution.**
- Verify `openclaw plugins install <git-url>` works end-to-end on the
  fresh computer.
- Investigate ClawHub / marketplace submission process.
- Investigate npm publish (does `@openclaw/` require the OpenClaw org?
  If so, consider `openclaw-digirig` or `@richcannings/digirig` as
  fallbacks).

**M3 — Polish.**
- README rewrite.
- Screenshot / demo GIF.
- Search-friendly text.
- Optional: submit to the OpenClaw docs plugin listing.

---

## 9. Open questions for Rich

1. **Repo location.** Keep at `github.com/richcannings/digirig-openclaw-channel`
   or transfer to `github.com/openclaw/digirig` (or similar)? Affects
   the canonical install URL. Recommend keeping under `richcannings/`
   until we know what OpenClaw's convention is.
2. **`k6bj-codes.md` disposition.** Keep as example under a generic
   name, or delete? Recommend keep-and-rename.
3. **npm scope.** Willing to publish under `@openclaw/digirig` (may
   need org access), fall back to `@richcannings/digirig`, or skip
   npm for now?
4. **Live-station showcase.** Include a "Rich's station" section in
   the README as social proof / example, or keep the whole document
   fully anonymous?
5. **Roster file.** Ship a template CSV, or leave the path empty and
   just document the format?
6. **Setup wizard aggressiveness.** Refuse to start the channel until
   the operator has configured a callsign, or just warn loudly?
   Recommend: refuse, since transmitting without a valid callsign is
   an FCC violation.

---

## 10. Rough time estimate

- M1 (anti-personalization + generic assets + wizard rewrite): 4–6 hours
  of focused work + one fresh-install cycle.
- M2 (distribution paths): 2–4 hours per channel (git-URL is basically
  free once M1 is done; ClawHub / npm depend on external processes).
- M3 (polish + demo assets): 2–4 hours.
