#!/usr/bin/env node
'use strict';

// Builds src/data/es-poe2.json from:
//   1. Official GGG Trade2 API stats (es.pathofexile.com <-> www.pathofexile.com paired by id)
//   2. Kvan7/Exiled-Exchange-2 (MIT) GGPK-extracted ES item & stat tables (items.ndjson, stats.ndjson)
//
// Run: node tools/build-es-dict.js

const fs = require('fs');
const path = require('path');

const OUT = path.join(__dirname, '..', 'src', 'data', 'es-poe2.json');
const UA = 'PoE-Upgrade-Checker/0.5.10 (build-es-dict)';

const ITEM_GROUPS = new Set([
  'explicit', 'implicit', 'enchant', 'rune', 'desecrated',
  'fractured', 'skill', 'sanctum', 'crafted', 'augmented',
]);

function normKey(s) {
  return String(s || '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n /g, '\n')
    .replace(/ \n/g, '\n')
    .trim()
    .toLowerCase();
}

function normStatKey(s) {
  return normKey(s)
    .replace(/^\+\s*#/, '#')
    .replace(/\s+\(local\)\s*$/i, '')
    .replace(/\s+\(en el objeto\)\s*$/i, '')
    .trim();
}

function stripLocalSuffix(s) {
  return String(s || '')
    .replace(/\s+\(local\)\s*$/i, '')
    .replace(/\s+\(en el objeto\)\s*$/i, '')
    .trim();
}

async function fetchJson(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${url}`);
  return res.json();
}

async function fetchText(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${url}`);
  return res.text();
}

function parseNdjson(text) {
  const out = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    try { out.push(JSON.parse(t)); } catch (_) { /* skip malformed line */ }
  }
  return out;
}

// Convert Exiled-Exchange-2 stat template regex or literal string into `#` form if possible.
function normalizeTradeStatText(text) {
  return String(text || '').replace(/\r\n?/g, '\n').trim();
}

// Keep first good English template; prefer non-local / explicit wording on conflicts.
function addStat(stats, negatedStats, esText, enText, negate) {
  if (!esText || !enText) return;
  const esClean = stripLocalSuffix(normalizeTradeStatText(esText));
  const enClean = stripLocalSuffix(normalizeTradeStatText(enText));
  if (!esClean || !enClean) return;
  if (esClean.toLowerCase() === enClean.toLowerCase()) return;
  const key = normStatKey(esClean);
  if (!key) return;
  if (negate) {
    if (!negatedStats[key] && !stats[key]) negatedStats[key] = enClean;
  } else if (!stats[key]) {
    stats[key] = enClean;
    if (negatedStats[key]) delete negatedStats[key];
  }
}

function addItem(items, esName, enName) {
  if (!esName || !enName) return;
  const es = String(esName).trim();
  const en = String(enName).trim();
  if (!es || !en) return;
  if (es.toLowerCase() === en.toLowerCase()) return;
  const k = normKey(es);
  if (!k || items[k]) return;
  items[k] = en;
}

async function main() {
  console.log('Fetching GGG Trade2 API stats (es + en)...');
  const [esStatsData, enStatsData] = await Promise.all([
    fetchJson('https://es.pathofexile.com/api/trade2/data/stats'),
    fetchJson('https://www.pathofexile.com/api/trade2/data/stats'),
  ]);

  const enById = new Map();
  for (const g of (enStatsData && enStatsData.result) || []) {
    for (const e of g.entries || []) {
      if (e && e.id && e.text) enById.set(e.id, e);
    }
  }

  const stats = {};
  const negatedStats = {};
  const options = {}; // normEsOption -> enOption (flat + per-stat)
  let tradeStatPairs = 0;

  for (const g of (esStatsData && esStatsData.result) || []) {
    if (!ITEM_GROUPS.has(g.id)) continue;
    for (const esEntry of g.entries || []) {
      const enEntry = enById.get(esEntry.id);
      if (!enEntry) continue;
      addStat(stats, negatedStats, esEntry.text, enEntry.text, false);
      tradeStatPairs++;

      if (esEntry.option && Array.isArray(esEntry.option.options)
          && enEntry.option && Array.isArray(enEntry.option.options)) {
        const enOptById = new Map();
        for (const o of enEntry.option.options) {
          if (o && o.id != null && o.text) enOptById.set(String(o.id), o.text);
        }
        const statOpts = {};
        for (const o of esEntry.option.options) {
          if (!o || o.id == null || !o.text) continue;
          const enOpt = enOptById.get(String(o.id));
          if (!enOpt || o.text === enOpt) continue;
          statOpts[normKey(o.text)] = enOpt;
        }
        if (Object.keys(statOpts).length) {
          options[normStatKey(stripLocalSuffix(esEntry.text))] = statOpts;
        }
      }
    }
  }
  console.log(`Paired ${tradeStatPairs} GGG Trade2 stat entries (${Object.keys(stats).length} unique ES->EN templates, ${Object.keys(options).length} option stats).`);

  console.log('Fetching Exiled-Exchange-2 ES/EN data...');
  const EE2_BASE = 'https://raw.githubusercontent.com/Kvan7/Exiled-Exchange-2/master/dataParser/output';
  const [ee2ItemsText, ee2EsStatsText, ee2EnStatsText] = await Promise.all([
    fetchText(`${EE2_BASE}/es/items.ndjson`),
    fetchText(`${EE2_BASE}/es/stats.ndjson`),
    fetchText(`${EE2_BASE}/en/stats.ndjson`),
  ]);

  const items = {};
  const ee2Items = parseNdjson(ee2ItemsText);
  for (const it of ee2Items) {
    if (!it || !it.name || !it.refName) continue;
    addItem(items, it.name, it.refName);
  }
  console.log(`Loaded ${Object.keys(items).length} ES->EN item names from Exiled-Exchange-2 (${ee2Items.length} rows).`);

  // Augment with exact same-length groups from official GGG Trade2 API items (es <-> en).
  console.log('Fetching GGG Trade2 API items (es + en)...');
  const [esItemsData, enItemsData] = await Promise.all([
    fetchJson('https://es.pathofexile.com/api/trade2/data/items'),
    fetchJson('https://www.pathofexile.com/api/trade2/data/items'),
  ]);
  const enGroups = new Map(((enItemsData && enItemsData.result) || []).map((g) => [g.id, g]));
  let tradeItemsAdded = 0;
  for (const eg of (esItemsData && esItemsData.result) || []) {
    const ng = enGroups.get(eg.id);
    if (!ng || !Array.isArray(eg.entries) || !Array.isArray(ng.entries)) continue;
    const isUniq = (e) => !!(e && e.flags && e.flags.unique);
    const esB = eg.entries.filter((e) => !isUniq(e));
    const enB = ng.entries.filter((e) => !isUniq(e));
    if (esB.length === enB.length) {
      for (let i = 0; i < esB.length; i++) {
        const before = Object.keys(items).length;
        addItem(items, esB[i].type, enB[i].type);
        if (Object.keys(items).length > before) tradeItemsAdded++;
      }
    }
    const esU = eg.entries.filter(isUniq);
    const enU = ng.entries.filter(isUniq);
    if (esU.length === enU.length) {
      for (let i = 0; i < esU.length; i++) {
        const before = Object.keys(items).length;
        addItem(items, esU[i].name, enU[i].name);
        addItem(items, esU[i].type, enU[i].type);
        if (Object.keys(items).length > before) tradeItemsAdded += Object.keys(items).length - before;
      }
    }
  }
  console.log(`Added ${tradeItemsAdded} extra ES->EN item names from GGG Trade2 API (total ${Object.keys(items).length}).`);

  // Also add extra in-game mod string variants from Exiled-Exchange-2 stats.ndjson (including negate variants).
  const ee2EnByRef = new Map();
  for (const st of parseNdjson(ee2EnStatsText)) {
    if (!st || !st.ref) continue;
    ee2EnByRef.set(st.ref, st);
  }

  let ee2Added = 0;
  let ee2NegAdded = 0;
  for (const esSt of parseNdjson(ee2EsStatsText)) {
    if (!esSt || !esSt.ref || !Array.isArray(esSt.matchers)) continue;
    const enSt = ee2EnByRef.get(esSt.ref);
    if (!enSt || !Array.isArray(enSt.matchers)) continue;
    const enPos = enSt.matchers.find((m) => m && !m.negate && m.string && !m.advanced);
    const enNeg = enSt.matchers.find((m) => m && m.negate && m.string && !m.advanced);
    for (const m of esSt.matchers) {
      if (!m || !m.string || m.advanced) continue;
      const esStr = m.string;
      const key = normStatKey(stripLocalSuffix(esStr));
      if (!key || stats[key] || negatedStats[key]) continue;
      if (m.negate) {
        if (enNeg && enNeg.string) {
          addStat(stats, negatedStats, esStr, enNeg.string, false);
          ee2Added++;
        } else if (enPos && enPos.string) {
          addStat(stats, negatedStats, esStr, enPos.string, true);
          ee2NegAdded++;
        }
      } else if (enPos && enPos.string) {
        addStat(stats, negatedStats, esStr, enPos.string, false);
        ee2Added++;
      }
    }
  }
  console.log(`Added ${ee2Added} extra ES->EN stat templates and ${ee2NegAdded} negated templates from Exiled-Exchange-2.`);

  // Sort keys deterministically so future rebuilds produce clean git diffs.
  const sortObj = (obj) => {
    const out = {};
    for (const k of Object.keys(obj).sort()) out[k] = obj[k];
    return out;
  };
  const sortOpts = (obj) => {
    const out = {};
    for (const k of Object.keys(obj).sort()) out[k] = sortObj(obj[k]);
    return out;
  };

  const payload = {
    version: 1,
    generatedAt: new Date().toISOString().slice(0, 10),
    sources: [
      'GGG Trade2 API (es.pathofexile.com / www.pathofexile.com)',
      'Kvan7/Exiled-Exchange-2 (MIT License)',
    ],
    items: sortObj(items),
    stats: sortObj(stats),
    negatedStats: sortObj(negatedStats),
    options: sortOpts(options),
  };

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(payload));
  const kb = Math.round(fs.statSync(OUT).size / 1024);
  console.log(`Wrote ${OUT} (${kb} KB).`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
