'use strict';

// Live Spanish PoE2 stat dictionary sync:
// Fetches https://es.pathofexile.com/api/trade2/data/stats (cached for 24h in userData) and
// pairs entries by exact GGG stat id with the English PoE2 trade stats so newly added league
// mods work automatically on top of the bundled src/data/es-poe2.json dictionary.

const fs = require('fs');
const path = require('path');
const { app } = require('electron');
const spanish = require('../core/spanish');

const ES_STATS_URL = 'https://es.pathofexile.com/api/trade2/data/stats';
const DAY = 24 * 3600 * 1000;
const ITEM_GROUPS = new Set([
  'explicit', 'implicit', 'enchant', 'rune', 'desecrated',
  'fractured', 'skill', 'sanctum', 'crafted', 'augmented',
]);

function buildOverlay(esStatsData, enStatsData) {
  const enById = new Map();
  for (const g of (enStatsData && enStatsData.result) || []) {
    for (const e of g.entries || []) {
      if (e && e.id && e.text) enById.set(e.id, e);
    }
  }
  const statsMap = new Map();
  const optionsMap = new Map();
  for (const g of (esStatsData && esStatsData.result) || []) {
    if (!ITEM_GROUPS.has(g.id)) continue;
    for (const esEntry of g.entries || []) {
      const enEntry = enById.get(esEntry.id);
      if (!enEntry) continue;
      const key = spanish.normStatKey(esEntry.text);
      const enClean = String(enEntry.text || '').replace(/\s+\(local\)\s*$/i, '').trim();
      if (key && enClean && !statsMap.has(key)) statsMap.set(key, enClean);

      if (esEntry.option && Array.isArray(esEntry.option.options)
          && enEntry.option && Array.isArray(enEntry.option.options)) {
        const enOpts = new Map();
        for (const o of enEntry.option.options) {
          if (o && o.id != null && o.text) enOpts.set(String(o.id), o.text);
        }
        const pair = new Map();
        for (const o of esEntry.option.options) {
          if (!o || o.id == null || !o.text) continue;
          const enOpt = enOpts.get(String(o.id));
          if (enOpt && enOpt !== o.text) pair.set(spanish.normKey(o.text), enOpt);
        }
        if (pair.size && key) optionsMap.set(key, pair);
      }
    }
  }
  return { statsMap, optionsMap };
}

module.exports = function (C) {
  let syncing = null;
  let lastEnStats = null;

  async function sync(enStatsData, force) {
    if (!enStatsData || !Array.isArray(enStatsData.result)) return false;
    if (!force && lastEnStats === enStatsData) return true;
    if (syncing) return syncing;
    syncing = (async () => {
      const cacheFile = path.join(app.getPath('userData'), 'trade-cache-es.json');
      let cached = null;
      if (!force) {
        try { cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8')); } catch (_) { cached = null; }
      }
      if (!cached || !cached.stats || Date.now() - (cached.fetchedAt || 0) > DAY) {
        try {
          const esStats = await C.getJson(ES_STATS_URL);
          if (esStats && Array.isArray(esStats.result) && esStats.result.length) {
            cached = { stats: esStats, fetchedAt: Date.now() };
            try { fs.writeFileSync(cacheFile, JSON.stringify(cached)); } catch (_) { /* ignore */ }
          }
        } catch (err) {
          if (!cached || !cached.stats) {
            C.log('spanish sync: using bundled dictionary (' + (err.message || err) + ')');
            return false;
          }
        }
      }
      const { statsMap, optionsMap } = buildOverlay(cached.stats, enStatsData);
      spanish.setRuntimeStats(statsMap, optionsMap);
      lastEnStats = enStatsData;
      C.log(`spanish sync: ${statsMap.size} live ES->EN stat templates active`);
      return true;
    })().finally(() => { syncing = null; });
    return syncing;
  }

  return { sync, buildOverlay };
};
