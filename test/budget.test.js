'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const BC = require('../src/core/budget-currencies');
const T = require('../src/core/trade');
const { Store } = require('../src/core/store');
const { settable } = require('../src/core/settable');

const RATES_POE2 = {
  exalted: 1,
  divine: 324.4,
  chaos: 13.3,
  annul: 102.2,
  vaal: 4.74,
  alch: 1.27,
  regal: 0.98,
  chance: 15.6,
  gcp: 3.22,
  'perfect-exalted-orb': 642.2,
  'fracturing-orb': 528.7,
  mirror: 501135,
};

test('BudgetCurrencies: lists, lookup, shortName, normalizeBudgetSlot', () => {
  assert.ok(BC.listForGame('poe2').some((c) => c.id === 'perfect-exalted-orb'));
  assert.ok(BC.listForGame('poe2').some((c) => c.id === 'chaos'));
  assert.ok(BC.listForGame('poe1').some((c) => c.id === 'chaos'));
  assert.equal(BC.findCurrency('annul', 'poe2').tradeOption, 'annul');
  assert.equal(BC.findCurrency('fracturing-orb', 'poe2').tradeOption, null);
  assert.equal(BC.shortName('divine', 'poe2'), 'div');
  assert.equal(BC.shortName('exalted', 'poe2'), 'ex');
  assert.equal(BC.shortName('chaos', 'poe2'), 'chaos');
  assert.equal(BC.shortName('perfect-exalted-orb', 'poe2'), 'perf. ex');
  assert.equal(BC.normalizeBudgetSlot('Ring 1'), 'Ring');
  assert.equal(BC.normalizeBudgetSlot('Ring 2'), 'Ring');
  assert.equal(BC.normalizeBudgetSlot('Weapon 2'), 'Weapon');
  assert.equal(BC.normalizeBudgetSlot('Offhand 2'), 'Offhand');
  assert.equal(BC.normalizeBudgetSlot('Jewel 4'), 'Jewel');
  assert.equal(BC.normalizeBudgetSlot('Body Armour'), 'Body Armour');
  assert.equal(BC.normalizeBudgetSlot('Flask 1'), null);
});

test('BudgetCurrencies: rateInBase and boundsInBase', () => {
  const b = { min: 10, max: 5, currency: 'chaos', divineRate: 324.4, currencyRates: RATES_POE2 };
  assert.equal(BC.rateInBase('exalted', b, 'poe2'), 1);
  assert.equal(BC.rateInBase('divine', b, 'poe2'), 324.4);
  assert.equal(BC.rateInBase('chaos', b, 'poe2'), 13.3);
  assert.equal(BC.rateInBase('chaos', b, 'poe1'), 1);
  assert.equal(BC.rateInBase('missing-orb', b, 'poe2'), null);

  const bounds = BC.boundsInBase(b, 'poe2');
  assert.equal(bounds.base, 'exalted');
  assert.equal(bounds.minBase, 5 * 13.3);
  assert.equal(bounds.maxBase, 10 * 13.3);
  assert.equal(BC.boundsInBase({ max: 0, currency: 'chaos', currencyRates: RATES_POE2 }, 'poe2'), null);
  assert.equal(BC.boundsInBase({ max: 5, currency: 'chance' }, 'poe2'), null);
});

test('trade.priceFilter: PoE2 popular currencies convert via currencyRates', () => {
  // ≤ 2 div converts to exalted
  assert.deepEqual(
    T.priceFilter({ max: 20, currency: 'chaos', divineRate: 324.4, currencyRates: RATES_POE2 }, 'poe2'),
    { max: Math.round(20 * 13.3), option: 'exalted' }
  );
  assert.deepEqual(
    T.priceFilter({ max: 1, currency: 'annul', divineRate: 324.4, currencyRates: RATES_POE2 }, 'poe2'),
    { max: Math.round(102.2), option: 'exalted' }
  );
  assert.deepEqual(
    T.priceFilter({ max: 10, currency: 'chance', divineRate: 324.4, currencyRates: RATES_POE2 }, 'poe2'),
    { max: 156, option: 'exalted' }
  );
  // > 2 div converts to divine
  assert.deepEqual(
    T.priceFilter({ max: 100, currency: 'chaos', divineRate: 324.4, currencyRates: RATES_POE2 }, 'poe2'),
    { max: Math.round((100 * 13.3 / 324.4) * 100) / 100, option: 'divine' }
  );
  assert.deepEqual(
    T.priceFilter({ max: 5, currency: 'perfect-exalted-orb', divineRate: 324.4, currencyRates: RATES_POE2 }, 'poe2'),
    { max: Math.round((5 * 642.2 / 324.4) * 100) / 100, option: 'divine' }
  );
  assert.deepEqual(
    T.priceFilter({ max: 2, currency: 'fracturing-orb', divineRate: 324.4, currencyRates: RATES_POE2 }, 'poe2'),
    { max: Math.round((2 * 528.7 / 324.4) * 100) / 100, option: 'divine' }
  );
  // Labels preserve human currency short names
  assert.equal(
    T.budgetLabel({ max: 5, currency: 'perfect-exalted-orb', divineRate: 324.4, currencyRates: RATES_POE2 }, 'poe2'),
    '≤ 5 perf. ex (div listings only)'
  );
});

test('trade.priceFilter: fallback without currencyRates and PoE1 chaos equivalent', () => {
  // With tradeOption but no rates: direct option
  assert.deepEqual(T.priceFilter({ min: 30, max: 10, currency: 'chaos' }, 'poe2'), { min: 10, max: 30, option: 'chaos' });
  assert.deepEqual(T.priceFilter({ max: 3, currency: 'annul' }, 'poe2'), { max: 3, option: 'annul' });
  // Without tradeOption and without rates: null (never send invalid currency id)
  assert.equal(T.priceFilter({ max: 3, currency: 'perfect-exalted-orb' }, 'poe2'), null);
  // PoE1 converts any rated currency into chaos equivalent (no option)
  assert.deepEqual(
    T.priceFilter({ max: 2, currency: 'annul', currencyRates: { annul: 45, divine: 180 } }, 'poe1'),
    { max: 90 }
  );
  assert.deepEqual(
    T.priceFilter({ min: 5, max: 2, currency: 'divine', divineRate: 180 }, 'poe1'),
    { min: 360, max: 900 }
  );
});

test('store: slotBudgets is settable and isolated per game', () => {
  assert.equal(settable('slotBudgets'), true);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'puc-sb-'));
  const s = new Store(dir);
  s.setSetting('slotBudgets', { Weapon: { max: 50, currency: 'chaos' }, Boots: { max: 2, currency: 'divine' } });
  const p1 = s.createProfile('PoE1Char', false, 'poe1');
  assert.equal(s.settings.slotBudgets, undefined);
  s.setSetting('slotBudgets', { Weapon: { max: 100, currency: 'chaos' } });
  s.switchProfile(s.profileForGame('poe2'));
  assert.deepEqual(s.settings.slotBudgets, { Weapon: { max: 50, currency: 'chaos' }, Boots: { max: 2, currency: 'divine' } });
  const s2 = new Store(dir);
  assert.deepEqual(s2.settings.slotBudgets, { Weapon: { max: 50, currency: 'chaos' }, Boots: { max: 2, currency: 'divine' } });
  s2.switchProfile(p1);
  assert.deepEqual(s2.settings.slotBudgets, { Weapon: { max: 100, currency: 'chaos' } });
});
