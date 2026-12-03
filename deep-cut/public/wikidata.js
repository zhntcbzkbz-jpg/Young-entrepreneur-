// Free answer checking and endless prompts, from Wikidata (the open database
// behind Wikipedia, about 100 million items). No API key, no account, no cost.
//
// 1. checkAnswer: anything that isn't on a prompt's list is looked up live. If
//    Wikidata has an item by that name that really is, say, a dog breed, it counts.
// 2. Endless packs: hundreds of extra prompts ("Name a river in Japan") with up
//    to 200 answers each, most famous first, built ahead of time (see scripts/).
//
// How famous a thing is comes from how many Wikipedias have an article on it
// (Wikidata calls these sitelinks). Famous things are what most people say, so
// they score low; things with few articles score high.

import { parseAnswersLoose, nameFits, keyOf } from "./engine.js";

const WDQS = "https://query.wikidata.org/sparql";
const QLEVER = "https://qlever.dev/api/wikidata"; // fast Wikidata mirror (University of Freiburg)
const SEARCH = "https://www.wikidata.org/w/api.php";
const PREFIXES = `PREFIX wd: <http://www.wikidata.org/entity/>
PREFIX wdt: <http://www.wikidata.org/prop/direct/>
PREFIX wikibase: <http://wikiba.se/ontology#>
`;

/** SPARQL string literal. Player text only ever goes in here. */
export function literal(text) {
  return `"${String(text).replace(/[\\"]/g, (c) => `\\${c}`).replace(/[\u0000-\u001f]/g, " ").slice(0, 80)}"`;
}

async function getJSON(url, signal, timeout) {
  const ctl = new AbortController();
  const stop = () => ctl.abort();
  signal?.addEventListener("abort", stop);
  const timer = setTimeout(stop, timeout);
  try {
    const res = await fetch(url, { headers: { accept: "application/sparql-results+json, application/json" }, signal: ctl.signal });
    if (!res.ok) throw new Error(`${new URL(url).host} ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  }
}

const rowsOf = (data) => data.results.bindings.map((b) => Object.fromEntries(Object.entries(b).map(([k, v]) => [k, v.value])));

export async function sparql(query, signal, { endpoint = WDQS, timeout = 20_000 } = {}) {
  const body = endpoint === QLEVER ? PREFIXES + query : query;
  return rowsOf(await getJSON(`${endpoint}?format=json&query=${encodeURIComponent(body)}`, signal, timeout));
}

// ---------- checking one answer ----------

/** Query that finds `input` by name or alias, keeping only items that match `pattern`. */
export function checkQuery(pattern, input) {
  return `SELECT ?item ?num ?label ?desc ?links (GROUP_CONCAT(DISTINCT ?alias; separator="|") AS ?aliases) WHERE {
  SERVICE wikibase:mwapi {
    bd:serviceParam wikibase:endpoint "www.wikidata.org"; wikibase:api "EntitySearch";
      mwapi:search ${literal(input)}; mwapi:language "en"; mwapi:limit "12" .
    ?item wikibase:apiOutputItem mwapi:item .
    ?num wikibase:apiOrdinal true .
  }
  ${pattern}
  ?item wikibase:sitelinks ?links .
  OPTIONAL { ?item rdfs:label ?label FILTER(lang(?label) = "en") }
  OPTIONAL { ?item schema:description ?desc FILTER(lang(?desc) = "en") }
  OPTIONAL { ?item skos:altLabel ?alias FILTER(lang(?alias) = "en") }
} GROUP BY ?item ?num ?label ?desc ?links ORDER BY ?num LIMIT 6`;
}

/** Step 1: Wikidata's own search, kept to results whose name fits what was typed. */
async function search(input, signal) {
  const url = `${SEARCH}?action=wbsearchentities&format=json&language=en&uselang=en&type=item&limit=12&origin=*` +
    `&search=${encodeURIComponent(input)}`;
  const data = await getJSON(url, signal, 8_000);
  return (data.search || [])
    .filter((r) => /^Q\d+$/.test(r.id))
    .filter((r) => nameFits(input, [r.label || "", r.match?.text || "", ...(r.aliases || [])]))
    // If only an alternative name fits, show the player's word rather than a main name
    // that looks unrelated (Wikidata lists "kohlrabi" as another name for turnip greens).
    .map((r) => ({ id: r.id, name: r.label && nameFits(input, [r.label]) ? r.label : input, description: r.description || "" }));
}

/** Step 2: which of those items fit the prompt? A tiny query, fast mirror first. */
export function fitQuery(pattern, ids) {
  return `SELECT DISTINCT ?item ?links WHERE {
  VALUES ?item { ${ids.map((id) => `wd:${id}`).join(" ")} }
  ${pattern}
  ?item wikibase:sitelinks ?links .
}`;
}

async function fits(pattern, ids, signal) {
  const q = fitQuery(pattern, ids);
  try {
    return await sparql(q, signal, { endpoint: QLEVER, timeout: 6_000 });
  } catch (error) {
    if (signal?.aborted) throw error;
    return sparql(q, signal, { endpoint: WDQS, timeout: 15_000 });
  }
}

/**
 * Resolves {found: {name, links, description, id}}, {found: null} when Wikidata
 * has nothing that fits, or throws when Wikidata can't be reached.
 */
export async function checkAnswer(prompt, input, signal) {
  let candidates;
  try {
    candidates = await search(input, signal);
  } catch (error) {
    if (signal?.aborted) throw error;
    return checkInOneQuery(prompt, input, signal); // search API unavailable: let the query service search
  }
  if (!candidates.length) return { found: null };
  const rows = await fits(prompt.wd, candidates.map((c) => c.id), signal);
  const links = new Map(rows.map((r) => [r.item.split("/").pop(), Number(r.links) || 0]));
  const hit = candidates.find((c) => links.has(c.id)); // search order: best name match first
  if (!hit) return { found: null };
  return { found: { id: hit.id, name: hit.name.slice(0, 60), description: hit.description.slice(0, 120), links: links.get(hit.id) } };
}

async function checkInOneQuery(prompt, input, signal) {
  const rows = await sparql(checkQuery(prompt.wd, input), signal);
  const row = rows.find((r) => nameFits(input, [r.label || "", ...(r.aliases || "").split("|")]));
  if (!row) return { found: null };
  return {
    found: {
      id: row.item.split("/").pop(),
      name: (row.label || input).slice(0, 60),
      description: (row.desc || "").slice(0, 120),
      links: Number(row.links) || 0,
    },
  };
}

/**
 * Popularity share for a thing Wikidata vouched for. Lists built from
 * Wikidata use the same scale as their answers; for our hand-made lists,
 * anything missing from them is already uncommon, so it's capped well below
 * the top answer.
 */
export function shareFromLinks(prompt, links) {
  if (prompt.linkScale) return Math.max(0.05, (100 * links * links) / prompt.linkScale);
  return Math.min(prompt.top * 0.3, Math.max(0.1, links / 80));
}

// ---------- endless prompts ----------

// Endless packs ("Name a river in Japan") are built ahead of time from Wikidata
// by scripts/build-packs.mjs and served as static files from packs/.

const PEOPLE = /^wd-(painter|writer|composer|actor|scientist)-/;

/** Turns a pack file into a playable prompt. */
export function promptFromPack(pack) {
  if (!pack || typeof pack.text !== "string" || typeof pack.answers !== "string") return null;
  const answers = parseAnswersLoose(pack.answers);
  if (!answers.length) return null;
  if (PEOPLE.test(pack.id)) {
    // People are usually named by surname: "Monet" means Claude Monet. When two
    // share a surname, the more famous one gets it (answers are sorted by fame).
    const taken = new Set(answers.flatMap((a) => a.keys));
    for (const a of answers) {
      const last = a.name.split(" ").at(-1);
      const k = keyOf(last);
      if (a.name.includes(" ") && k.length > 3 && !taken.has(k)) { a.keys.push(k); taken.add(k); }
    }
  }
  return {
    id: pack.id, theme: pack.theme, text: pack.text, wd: pack.wd, linkScale: pack.linkScale,
    generated: true, source: "wikidata", answers, top: answers[0].share,
  };
}

const fetchJSON = async (url, signal) => {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`${url} ${res.status}`);
  return res.json();
};

/** The list of packs on this site, or [] where there are none (e.g. inside an artifact). */
export const loadPackIndex = () => fetchJSON("packs/index.json").then((x) => (Array.isArray(x) ? x : [])).catch(() => []);

export async function loadPack(id, signal) {
  if (!/^wd-[a-z]+-Q\d+$/.test(id)) return null;
  return promptFromPack(await fetchJSON(`packs/${id}.json`, signal));
}
