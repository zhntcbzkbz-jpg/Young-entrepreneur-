// Static file server plus the two Claude routes (answer judge, new prompts). No framework.
//   npm start            -> http://localhost:5173
//   PORT=8080 npm start

import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PROMPTS } from "./public/prompts.js";
import { preparePrompt, normalize, matchAnswer } from "./public/engine.js";
import { buildGenerated } from "./public/ai-prompts.js";
import { THEMES } from "./public/prompts.js";
import { judgeAnswer, generatePrompt, aiAvailable, describeError } from "./judge.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "public");
const PORT = Number(process.env.PORT) || 5173;

const prompts = new Map(PROMPTS.map((p) => [p.id, preparePrompt(p)]));
const generated = new Map(); // id -> prompt Claude wrote, kept so its answers can be judged
const MAX_GENERATED = 500;
const verdicts = new Map(); // "promptId:normalized answer" -> verdict
const hits = new Map(); // ip -> timestamps in the last minute
const RATE_PER_MINUTE = 20;

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json",
};

function send(res, status, body, type = "application/json") {
  res.writeHead(status, { "content-type": type, "cache-control": "no-store" });
  res.end(typeof body === "string" ? body : JSON.stringify(body));
}

function rateLimited(ip) {
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((t) => now - t < 60_000);
  recent.push(now);
  hits.set(ip, recent);
  return recent.length > RATE_PER_MINUTE;
}

async function readJson(req, limit = 2048) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error("too large");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

async function handleJudge(req, res) {
  if (!aiAvailable()) return send(res, 503, { error: "judge_off" });
  if (rateLimited(req.socket.remoteAddress || "?")) return send(res, 429, { error: "rate_limited" });

  let body;
  try {
    body = await readJson(req);
  } catch {
    return send(res, 400, { error: "bad_request" });
  }
  const prompt = prompts.get(body?.promptId) || generated.get(body?.promptId);
  const answer = String(body?.answer ?? "").replace(/[<>]/g, "").trim().slice(0, 60);
  if (!prompt || !normalize(answer)) return send(res, 400, { error: "bad_request" });

  // The client should have matched this already, but don't spend a call if it's listed.
  const listed = matchAnswer(prompt, answer);
  if (listed) return send(res, 200, { valid: true, canonical: listed.answer.name, share: listed.answer.share, note: "", listed: true });

  const cacheKey = `${prompt.id}:${normalize(answer)}`;
  if (verdicts.has(cacheKey)) return send(res, 200, verdicts.get(cacheKey));

  try {
    const verdict = await judgeAnswer(prompt, answer);
    if (!verdict) return send(res, 502, { error: "no_verdict" });
    verdicts.set(cacheKey, verdict);
    return send(res, 200, verdict);
  } catch (error) {
    const reason = describeError(error);
    console.error(`judge failed (${reason}):`, error.message);
    return send(res, 502, { error: reason });
  }
}

async function handleGenerate(req, res) {
  if (!aiAvailable()) return send(res, 503, { error: "generate_off" });
  if (rateLimited(req.socket.remoteAddress || "?")) return send(res, 429, { error: "rate_limited" });

  let body;
  try {
    body = await readJson(req, 16_384);
  } catch {
    return send(res, 400, { error: "bad_request" });
  }
  const theme = THEMES.includes(body?.theme) ? body.theme : THEMES[0];
  const avoid = (Array.isArray(body?.avoid) ? body.avoid : []).slice(-150).map((t) => String(t).slice(0, 90));
  for (const p of prompts.values()) avoid.push(p.text);

  try {
    const raw = await generatePrompt(theme, avoid);
    const id = `gen-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const prompt = buildGenerated(raw, { id, theme, avoid });
    if (!prompt) return send(res, 502, { error: "no_prompt" });
    generated.set(id, prompt);
    if (generated.size > MAX_GENERATED) generated.delete(generated.keys().next().value);
    // Send Claude's reply as is; the browser runs the same buildGenerated on it.
    return send(res, 200, { id, theme, text: raw.text, answers: raw.answers });
  } catch (error) {
    const reason = describeError(error);
    console.error(`generate failed (${reason}):`, error.message);
    return send(res, 502, { error: reason });
  }
}

async function serveStatic(req, res) {
  const url = new URL(req.url, "http://localhost");
  const rel = decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname);
  const file = path.normalize(path.join(root, rel));
  if (!file.startsWith(root + path.sep)) return send(res, 404, "Not found", "text/plain");
  try {
    const data = await fs.readFile(file);
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream" });
    res.end(data);
  } catch {
    send(res, 404, "Not found", "text/plain");
  }
}

const server = http.createServer((req, res) => {
  if (req.url === "/api/status" && req.method === "GET") return send(res, 200, { judge: aiAvailable(), generate: aiAvailable() });
  if (req.url === "/api/judge" && req.method === "POST") return handleJudge(req, res);
  if (req.url === "/api/generate" && req.method === "POST") return handleGenerate(req, res);
  if (req.method === "GET" || req.method === "HEAD") return serveStatic(req, res);
  send(res, 405, { error: "method_not_allowed" });
});

server.listen(PORT, () => {
  console.log(`Deep Cut on http://localhost:${PORT}`);
  console.log(aiAvailable()
    ? "Claude: on (checks unlisted answers and writes new Endless prompts)"
    : "Claude: off (set ANTHROPIC_API_KEY to check unlisted answers and get endless new prompts)");
});
