// The game's two uses of Claude, from the browser.
//
// Inside a Claude artifact viewer the page asks Claude directly (the `sample`
// capability, on the viewer's own account, after they allow it). Run locally,
// it asks the bundled server instead (/api/judge, /api/generate). With neither,
// both features stay off and the game plays from its own lists.

import { judgeRequest, cleanVerdict, generateRequest, buildGenerated } from "./ai-prompts.js";

// Errors that mean "not in this view": hide the features and never ask again.
const HIDE = new Set(["not_granted", "sampling_disabled", "not_declared", "capability_disabled", "capability_removed"]);

let sample = null;
let sampleOff = false;
let server = { judge: false, generate: false };
let busyUntil = 0;
const listeners = new Set();

const emit = () => listeners.forEach((fn) => fn());
export const onAIChange = (fn) => listeners.add(fn);

const viaSample = () => Boolean(sample) && !sampleOff;
export const canJudge = () => viaSample() || server.judge;
export const canGenerate = () => viaSample() || server.generate;
/** True when calls go to the viewer's own Claude account (they'll be asked to allow it). */
export const viaViewer = viaSample;
const busy = () => Date.now() < busyUntil;

export async function initAI() {
  const local = fetch("api/status", { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : null))
    .then((s) => { server = { judge: s?.judge === true, generate: s?.generate === true }; })
    .catch(() => {});
  const viewer = (async () => {
    try {
      if (window.claude?.use) sample = await window.claude.use("sample");
    } catch {
      sample = null;
    }
  })();
  await local;
  emit();
  await viewer;
  emit();
}

/** Maps a failure to what the game does about it. */
function failure(e) {
  const code = e?.code;
  if (code === "cancelled") return "cancelled";
  if (HIDE.has(code)) {
    sampleOff = true;
    emit();
    return "off";
  }
  if (code === "rate_limited") {
    busyUntil = Date.now() + 60_000;
    return "busy";
  }
  return "failed";
}

async function post(path, body, signal) {
  const res = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (res.status === 503) {
    server = { judge: false, generate: false };
    emit();
    throw { code: "not_granted" };
  }
  if (res.status === 429) throw { code: "rate_limited" };
  if (!res.ok) throw { code: "upstream_error" };
  return res.json();
}

/**
 * Rules on an answer that isn't on the prompt's list.
 * Resolves {verdict} or {error: "off" | "busy" | "failed"}.
 */
export async function judge(prompt, answer) {
  if (!canJudge()) return { error: "off" };
  if (busy()) return { error: "busy" };
  try {
    let raw;
    if (viaSample()) {
      raw = await sample.json(judgeRequest(prompt, answer), { modelTier: "quick" });
    } else {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 30_000);
      try {
        raw = await post("api/judge", { promptId: prompt.id, answer }, ctl.signal);
      } finally {
        clearTimeout(t);
      }
    }
    const verdict = cleanVerdict(raw, answer);
    return verdict ? { verdict } : { error: "failed" };
  } catch (e) {
    const error = failure(e);
    return { error: error === "cancelled" ? "failed" : error };
  }
}

/**
 * Asks for a brand-new prompt in a theme, avoiding the texts in `avoid`.
 * Resolves {prompt} or {error: "off" | "busy" | "failed" | "cancelled"}.
 */
export async function generate(theme, avoid, { signal, background = false } = {}) {
  if (!canGenerate()) return { error: "off" };
  if (busy()) return { error: "busy" };
  try {
    let raw;
    let id = `gen-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    if (viaSample()) {
      raw = await sample.json(generateRequest(theme, avoid), {
        modelTier: "quick", cache: false, signal, ...(background ? { fast: false } : {}),
      });
    } else {
      raw = await post("api/generate", { theme, avoid: avoid.slice(-150) }, signal);
      id = String(raw?.id || id);
    }
    const prompt = buildGenerated(raw, { id, theme, avoid });
    return prompt ? { prompt } : { error: "failed" };
  } catch (e) {
    if (signal?.aborted) return { error: "cancelled" };
    return { error: failure(e) };
  }
}
