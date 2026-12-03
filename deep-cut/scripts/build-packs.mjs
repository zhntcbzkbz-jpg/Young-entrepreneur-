// Builds the Endless prompt packs from Wikidata: one JSON file per prompt in
// public/packs/, plus public/packs/index.json listing them.
//
//   node scripts/build-packs.mjs            build whatever is missing
//   MAX_MINUTES=20 node scripts/build-packs.mjs
//
// It's resumable (finished packs are skipped) and gentle on the free public
// query services: one request at a time, a pause between requests, and long
// back-offs when asked to slow down. QLever (a fast Wikidata mirror run by the
// University of Freiburg) is tried first, then the Wikidata Query Service.

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseAnswersLoose } from "../public/engine.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(here, "..", "public", "packs");
const LIST_SIZE = 200;
const MIN_ANSWERS = 15;
const PAUSE_MS = Number(process.env.PAUSE_MS) || 2500;
const DEADLINE = Date.now() + (Number(process.env.MAX_MINUTES) || 120) * 60_000;
const USER_AGENT = "DeepCutPackBuilder/1.0 (open-source trivia game; https://github.com/zhntcbzkbz-jpg/young-entrepreneur-)";

const ENDPOINTS = [
  { name: "qlever", url: "https://qlever.dev/api/wikidata", prefixes: true },
  { name: "wdqs", url: "https://query.wikidata.org/sparql", prefixes: false },
];
const PREFIXES = `PREFIX wd: <http://www.wikidata.org/entity/>
PREFIX wdt: <http://www.wikidata.org/prop/direct/>
PREFIX wikibase: <http://wikiba.se/ontology#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX skos: <http://www.w3.org/2004/02/skos/core#>
`;

// Well-known countries with plenty on Wikidata.
export const COUNTRIES = [
  ["France", "Q142"], ["Germany", "Q183"], ["Italy", "Q38"], ["Spain", "Q29"], ["the United Kingdom", "Q145"],
  ["the United States", "Q30"], ["Japan", "Q17"], ["China", "Q148"], ["India", "Q668"], ["Brazil", "Q155"],
  ["Mexico", "Q96"], ["Canada", "Q16"], ["Australia", "Q408"], ["Russia", "Q159"], ["the Netherlands", "Q55"],
  ["Sweden", "Q34"], ["Norway", "Q20"], ["Greece", "Q41"], ["Turkey", "Q43"], ["Egypt", "Q79"],
  ["Argentina", "Q414"], ["South Korea", "Q884"], ["Poland", "Q36"], ["Ireland", "Q27"], ["Portugal", "Q45"],
  ["Switzerland", "Q39"], ["Austria", "Q40"], ["Belgium", "Q31"], ["Denmark", "Q35"], ["Finland", "Q33"],
  ["Nigeria", "Q1033"], ["South Africa", "Q258"], ["Indonesia", "Q252"], ["Iran", "Q794"], ["Peru", "Q419"],
  ["Chile", "Q298"], ["Colombia", "Q739"], ["Thailand", "Q869"], ["Vietnam", "Q881"], ["the Philippines", "Q928"],
  ["New Zealand", "Q664"], ["Hungary", "Q28"], ["Czechia", "Q213"], ["Israel", "Q801"], ["Morocco", "Q1028"],
  ["Kenya", "Q114"], ["Cuba", "Q241"], ["Iceland", "Q189"], ["Pakistan", "Q843"], ["Ukraine", "Q212"],
];

// {c} is the country's Wikidata id. The same pattern checks unlisted answers live.
export const TEMPLATES = [
  { key: "city", theme: "Places", text: "Name a city in {name}", wd: "?item wdt:P17 wd:{c}; wdt:P31/wdt:P279* wd:Q515 ." },
  { key: "river", theme: "Places", text: "Name a river in {name}", wd: "?item wdt:P17 wd:{c}; wdt:P31/wdt:P279* wd:Q4022 ." },
  { key: "mountain", theme: "Places", text: "Name a mountain in {name}", wd: "?item wdt:P17 wd:{c}; wdt:P31/wdt:P279* wd:Q8502 ." },
  { key: "lake", theme: "Places", text: "Name a lake in {name}", wd: "?item wdt:P17 wd:{c}; wdt:P31/wdt:P279* wd:Q23397 ." },
  { key: "island", theme: "Places", text: "Name an island of {name}", wd: "?item wdt:P17 wd:{c}; wdt:P31/wdt:P279* wd:Q23442 ." },
  { key: "castle", theme: "Places", text: "Name a castle in {name}", wd: "?item wdt:P17 wd:{c}; wdt:P31/wdt:P279* wd:Q23413 ." },
  { key: "university", theme: "Places", text: "Name a university in {name}", wd: "?item wdt:P17 wd:{c}; wdt:P31/wdt:P279* wd:Q3918 ." },
  { key: "painter", theme: "Culture", text: "Name a painter from {name}", wd: "?item wdt:P27 wd:{c}; wdt:P106 wd:Q1028181 ." },
  { key: "writer", theme: "Culture", text: "Name a writer from {name}", wd: "?item wdt:P27 wd:{c}; wdt:P106 wd:Q36180 ." },
  { key: "composer", theme: "Culture", text: "Name a composer from {name}", wd: "?item wdt:P27 wd:{c}; wdt:P106 wd:Q36834 ." },
  { key: "actor", theme: "Culture", text: "Name an actor from {name}", wd: "?item wdt:P27 wd:{c}; wdt:P106 wd:Q33999 ." },
  { key: "band", theme: "Culture", text: "Name a band from {name}", wd: "?item wdt:P495 wd:{c}; wdt:P31/wdt:P279* wd:Q215380 ." },
  { key: "film", theme: "Culture", text: "Name a film made in {name}", wd: "?item wdt:P495 wd:{c}; wdt:P31 wd:Q11424 ." },
  { key: "club", theme: "Culture", text: "Name a football club from {name}", wd: "?item wdt:P17 wd:{c}; wdt:P31 wd:Q476028 ." },
  { key: "dish", theme: "Food", text: "Name a dish from {name}", wd: "?item wdt:P495 wd:{c}; (wdt:P31|wdt:P279)/wdt:P279* wd:Q746549 ." },
  { key: "scientist", theme: "Science", text: "Name a scientist from {name}", wd: "?item wdt:P27 wd:{c}; wdt:P106/wdt:P279* wd:Q901 ." },
  { key: "company", theme: "Everyday", text: "Name a company from {name}", wd: "?item wdt:P17 wd:{c}; wdt:P31/wdt:P279* wd:Q4830453 ." },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const minutesLeft = () => (DEADLINE - Date.now()) / 60_000;

async function query(sparql) {
  let lastError;
  for (let attempt = 0; attempt < 6; attempt++) {
    for (const ep of ENDPOINTS) {
      if (minutesLeft() <= 0) throw new Error("out of time");
      try {
        const res = await fetch(ep.url, {
          method: "POST",
          headers: {
            "user-agent": USER_AGENT,
            accept: "application/sparql-results+json",
            "content-type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams({ query: (ep.prefixes ? PREFIXES : "") + sparql }),
          signal: AbortSignal.timeout(90_000),
        });
        const text = await res.text();
        await sleep(PAUSE_MS);
        if (res.status === 429 || res.status === 503) { lastError = new Error(`${ep.name} ${res.status}`); continue; }
        const data = JSON.parse(text);
        if (!data.results) { lastError = new Error(`${ep.name}: ${String(data.exception || text).slice(0, 100)}`); continue; }
        return data.results.bindings.map((b) => Object.fromEntries(Object.entries(b).map(([k, v]) => [k, v.value])));
      } catch (error) {
        lastError = error;
        await sleep(PAUSE_MS);
      }
    }
    const wait = Math.min(300, 20 * 2 ** attempt);
    console.log(`  slowing down (${lastError?.message}); waiting ${wait}s`);
    await sleep(wait * 1000);
  }
  throw lastError;
}

const clean = (s) => String(s).replace(/[;|=<>]/g, " ").replace(/\s+/g, " ").trim();

async function buildPack(t, [name, q]) {
  const wd = t.wd.replaceAll("{c}", q);
  const top = await query(`SELECT DISTINCT ?item ?links WHERE { ${wd} ?item wikibase:sitelinks ?links . FILTER(?links > 1) }
ORDER BY DESC(?links) LIMIT ${LIST_SIZE}`);
  if (top.length < MIN_ANSWERS) return { skip: `only ${top.length} items` };
  const links = new Map(top.map((r) => [r.item.split("/").pop(), Number(r.links)]));
  const values = [...links.keys()].map((id) => `wd:${id}`).join(" ");
  const names = await query(`SELECT ?item ?label (GROUP_CONCAT(DISTINCT ?alias; separator="|") AS ?aliases) WHERE {
  VALUES ?item { ${values} }
  ?item rdfs:label ?label FILTER(lang(?label) = "en")
  OPTIONAL { ?item skos:altLabel ?alias FILTER(lang(?alias) = "en") }
} GROUP BY ?item ?label`);

  const linkScale = [...links.values()].reduce((s, n) => s + n * n, 0);
  const entries = names
    .map((r) => ({ id: r.item.split("/").pop(), label: clean(r.label), aliases: (r.aliases || "").split("|").map(clean) }))
    .filter((r) => r.label && !/^Q\d+$/.test(r.label))
    .map((r) => {
      const n = links.get(r.id) || 2;
      const share = Math.max(0.05, (100 * n * n) / linkScale);
      // Short aliases are usually codes ("FR", "NY") that would match by accident.
      const aliases = r.aliases.filter((a) => a.length > 3 && a.length <= 48 && !/^\d+$/.test(a)).slice(0, 5);
      return { name: r.label.slice(0, 48), share: Number(share.toPrecision(2)), aliases };
    })
    .sort((a, b) => b.share - a.share);
  const answers = parseAnswersLoose(entries);
  if (answers.length < MIN_ANSWERS) return { skip: `only ${answers.length} named answers` };

  const byName = new Map(entries.map((e) => [e.name, e]));
  const spec = answers.map((a) => [`${a.name}=${a.share}`, ...(byName.get(a.name)?.aliases || [])].join("|")).join("; ");
  return {
    pack: {
      id: `wd-${t.key}-${q}`,
      theme: t.theme,
      text: t.text.replace("{name}", name),
      wd,
      linkScale,
      source: "Wikidata",
      built: new Date().toISOString().slice(0, 10),
      answers: spec,
    },
  };
}

async function main() {
  await fs.mkdir(OUT, { recursive: true });
  const jobs = TEMPLATES.flatMap((t) => COUNTRIES.map((c) => [t, c]));
  // Interleave so a partial build still covers many templates and countries.
  jobs.sort((a, b) => COUNTRIES.indexOf(a[1]) - COUNTRIES.indexOf(b[1]));
  const skipFile = path.join(OUT, "skipped.json");
  const skipped = JSON.parse(await fs.readFile(skipFile, "utf8").catch(() => "{}"));
  let built = 0;
  for (const [t, c] of jobs) {
    const id = `wd-${t.key}-${c[1]}`;
    const file = path.join(OUT, `${id}.json`);
    if (skipped[id] || (await fs.stat(file).catch(() => null))) continue;
    if (minutesLeft() <= 1) { console.log("Time's up; run again to continue."); break; }
    try {
      const result = await buildPack(t, c);
      if (result.pack) {
        await fs.writeFile(file, JSON.stringify(result.pack) + "\n");
        built++;
        console.log(`built  ${id}  ${result.pack.text}`);
      } else {
        skipped[id] = result.skip;
        await fs.writeFile(skipFile, JSON.stringify(skipped, null, 1) + "\n");
        console.log(`skip   ${id}  ${result.skip}`);
      }
    } catch (error) {
      console.log(`failed ${id}  ${error.message}`);
      if (error.message === "out of time") break;
    }
  }
  await writeIndex();
  console.log(`Built ${built} new packs.`);
}

export async function writeIndex() {
  const files = (await fs.readdir(OUT)).filter((f) => /^wd-.*\.json$/.test(f)).sort();
  const index = [];
  for (const f of files) {
    const p = JSON.parse(await fs.readFile(path.join(OUT, f), "utf8"));
    index.push({ id: p.id, theme: p.theme, text: p.text });
  }
  await fs.writeFile(path.join(OUT, "index.json"), JSON.stringify(index) + "\n");
  console.log(`index.json lists ${index.length} packs`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
