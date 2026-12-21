'use strict';

// Supported budget currencies for PoE2 and PoE1, exchange-rate conversion into the game's
// base currency (Exalted Orbs in PoE2, Chaos Orbs in PoE1), and per-slot budget normalisation.
// Loaded by both Node (main/tests) and the settings renderer (<script src="../core/budget-currencies.js">).

(function (root) {
  const SPEND_BUDGET_SLOTS = ['Weapon', 'Offhand', 'Helmet', 'Body Armour', 'Gloves', 'Boots', 'Amulet', 'Ring', 'Belt', 'Jewel'];

  // Every id verified against live poe.ninja currencyRates; tradeOption verified against GGG /api/trade2/data/filters.
  const POE2_CURRENCIES = [
    { id: 'divine', name: 'Divine Orbs', short: 'div', tradeOption: 'divine' },
    { id: 'exalted', name: 'Exalted Orbs', short: 'ex', tradeOption: 'exalted' },
    { id: 'chaos', name: 'Chaos Orbs', short: 'chaos', tradeOption: 'chaos' },
    { id: 'annul', name: 'Orbs of Annulment', short: 'annul', tradeOption: 'annul' },
    { id: 'vaal', name: 'Vaal Orbs', short: 'vaal', tradeOption: 'vaal' },
    { id: 'alch', name: 'Orbs of Alchemy', short: 'alch', tradeOption: 'alch' },
    { id: 'regal', name: 'Regal Orbs', short: 'regal', tradeOption: 'regal' },
    { id: 'chance', name: 'Orbs of Chance', short: 'chance', tradeOption: null },
    { id: 'gcp', name: "Gemcutter's Prisms", short: 'gcp', tradeOption: null },
    { id: 'greater-exalted-orb', name: 'Greater Exalted Orbs', short: 'gr. ex', tradeOption: null },
    { id: 'perfect-exalted-orb', name: 'Perfect Exalted Orbs', short: 'perf. ex', tradeOption: null },
    { id: 'greater-chaos-orb', name: 'Greater Chaos Orbs', short: 'gr. chaos', tradeOption: null },
    { id: 'perfect-chaos-orb', name: 'Perfect Chaos Orbs', short: 'perf. chaos', tradeOption: null },
    { id: 'greater-jewellers-orb', name: "Greater Jeweller's Orbs", short: 'gr. jew', tradeOption: null },
    { id: 'perfect-jewellers-orb', name: "Perfect Jeweller's Orbs", short: 'perf. jew', tradeOption: null },
    { id: 'fracturing-orb', name: 'Fracturing Orbs', short: 'frac', tradeOption: null },
    { id: 'artificers', name: "Artificer's Orbs", short: 'artif', tradeOption: null },
    { id: 'mirror', name: 'Mirrors of Kalandra', short: 'mirror', tradeOption: 'mirror' },
  ];

  const POE1_CURRENCIES = [
    { id: 'divine', name: 'Divine Orbs', short: 'div', tradeOption: 'divine' },
    { id: 'chaos', name: 'Chaos Orbs', short: 'chaos', tradeOption: 'chaos' },
    { id: 'exalted', name: 'Exalted Orbs', short: 'ex', tradeOption: 'exalted' },
    { id: 'annul', name: 'Orbs of Annulment', short: 'annul', tradeOption: 'annul' },
    { id: 'vaal', name: 'Vaal Orbs', short: 'vaal', tradeOption: 'vaal' },
    { id: 'alch', name: 'Orbs of Alchemy', short: 'alch', tradeOption: 'alch' },
    { id: 'mirror', name: 'Mirrors of Kalandra', short: 'mirror', tradeOption: 'mirror' },
  ];

  function posNum(v) {
    if (v === '' || v == null || typeof v === 'boolean') return null;
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : null;
  }

  function listForGame(game) {
    return game === 'poe1' ? POE1_CURRENCIES : POE2_CURRENCIES;
  }

  function findCurrency(id, game) {
    if (!id) return null;
    const key = String(id).toLowerCase();
    const primary = listForGame(game);
    const hit = primary.find((c) => c.id === key);
    if (hit) return hit;
    const other = game === 'poe1' ? POE2_CURRENCIES : POE1_CURRENCIES;
    return other.find((c) => c.id === key) || null;
  }

  function shortName(id, game) {
    const entry = findCurrency(id, game);
    return entry ? entry.short : (id || 'div');
  }

  function rateInBase(currency, budget, game) {
    const base = game === 'poe1' ? 'chaos' : 'exalted';
    const cur = String(currency || 'divine').toLowerCase();
    if (cur === base) return 1;
    const b = budget || {};
    const rates = b.currencyRates && typeof b.currencyRates === 'object' ? b.currencyRates : null;
    if (cur === 'divine') {
      const dr = posNum(b.divineRate);
      if (dr) return dr;
      const cr = rates && posNum(rates.divine);
      return cr || null;
    }
    const r = rates && posNum(rates[cur]);
    return r || null;
  }

  function boundsInBase(budget, game) {
    if (!budget) return null;
    let min = posNum(budget.min);
    let max = posNum(budget.max);
    if (min == null && max == null) return null;
    if (min != null && max != null && min > max) {
      const tmp = min; min = max; max = tmp;
    }
    const base = game === 'poe1' ? 'chaos' : 'exalted';
    const rate = rateInBase(budget.currency, budget, game);
    if (!rate) return null;
    return {
      minBase: min != null ? min * rate : null,
      maxBase: max != null ? max * rate : null,
      rate,
      base,
    };
  }

  function normalizeBudgetSlot(slot) {
    if (!slot || typeof slot !== 'string') return null;
    const s = slot.trim();
    let norm = s;
    if (/^Ring\s*\d+$/i.test(s)) norm = 'Ring';
    else if (/^Weapon\s*\d+$/i.test(s)) norm = 'Weapon';
    else if (/^Offhand\s*\d+$/i.test(s)) norm = 'Offhand';
    else if (/^Jewel\b/i.test(s)) norm = 'Jewel';
    return SPEND_BUDGET_SLOTS.includes(norm) ? norm : null;
  }

  const api = {
    SPEND_BUDGET_SLOTS,
    POE2_CURRENCIES,
    POE1_CURRENCIES,
    listForGame,
    findCurrency,
    shortName,
    rateInBase,
    boundsInBase,
    normalizeBudgetSlot,
  };

  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BudgetCurrencies = api;
})(typeof window !== 'undefined' ? window : globalThis);
