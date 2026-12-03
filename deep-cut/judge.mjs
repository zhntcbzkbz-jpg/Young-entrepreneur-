// The two Claude calls the local server makes. The instructions and checks are
// shared with the browser (public/ai-prompts.js), so the artifact build, which
// asks Claude from the page, behaves the same way.
//
// 1. judgeAnswer: rules on an answer that isn't on the prompt's list.
// 2. generatePrompt: writes a new prompt with its answer list, so Endless never runs out.

import Anthropic from "@anthropic-ai/sdk";
import { JUDGE_RULES, judgeData, cleanVerdict, generateRequest } from "./public/ai-prompts.js";

const MODEL = process.env.DEEP_CUT_MODEL || "claude-opus-5-5";

const VERDICT_SCHEMA = {
  type: "object",
  properties: {
    valid: { type: "boolean" },
    canonical: { type: "string", description: "Correctly spelled common name of the answer, or the answer as given if invalid." },
    share: { type: "number", description: "Estimated percent of 100 people who would say it." },
    note: { type: "string" },
  },
  required: ["valid", "canonical", "share", "note"],
  additionalProperties: false,
};

const PROMPT_SCHEMA = {
  type: "object",
  properties: {
    text: { type: "string" },
    answers: { type: "string", description: "Compact list: name=share|alias; name=share; ..." },
  },
  required: ["text", "answers"],
  additionalProperties: false,
};

let client = null;

export function aiAvailable() {
  return Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || process.env.DEEP_CUT_JUDGE === "1");
}

function getClient() {
  if (!client) client = new Anthropic({ timeout: 60_000, maxRetries: 1 });
  return client;
}

async function ask({ system, content, schema, maxTokens }) {
  const response = await getClient().beta.messages.create({
    model: MODEL,
    max_tokens: maxTokens,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "low", format: { type: "json_schema", schema } },
    ...(system ? { system } : {}),
    messages: [{ role: "user", content }],
  });
  if (response.stop_reason === "refusal" || response.stop_reason === "max_tokens") return null;
  const text = response.content.find((b) => b.type === "text")?.text;
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * @param {{ text: string, answers: {name: string}[] }} prompt  a prepared prompt
 * @param {string} answer  player input, already length-limited
 */
export async function judgeAnswer(prompt, answer) {
  const raw = await ask({ system: JUDGE_RULES, content: judgeData(prompt, answer), schema: VERDICT_SCHEMA, maxTokens: 4000 });
  return cleanVerdict(raw, answer);
}

/** Returns Claude's raw {text, answers}; the caller checks it with buildGenerated. */
export async function generatePrompt(theme, avoid) {
  return ask({ content: generateRequest(theme, avoid), schema: PROMPT_SCHEMA, maxTokens: 8000 });
}

export function describeError(error) {
  if (error instanceof Anthropic.AuthenticationError) return "auth";
  if (error instanceof Anthropic.RateLimitError) return "rate_limited";
  if (error instanceof Anthropic.APIConnectionError) return "unreachable";
  if (error instanceof Anthropic.APIError) return `api_${error.status ?? "error"}`;
  return "unknown";
}
