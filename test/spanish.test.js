'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const spanish = require('../src/core/spanish');
const { parseItem } = require('../src/core/parser');
const games = require('../src/core/games');
const mapcheck = require('../src/core/mapcheck');
const { createEngine } = require('../src/pobengine');

test('spanish: detects Spanish vs English item text', () => {
  assert.equal(spanish.isSpanishItemText('Clase de objeto: Cascos\nRareza: Raro\nVisor\n--------\nNivel de objeto: 75'), true);
  assert.equal(spanish.isSpanishItemText('Item Class: Helmets\nRarity: Rare\nTest Visage\nExpert Visored Helm'), false);
  assert.equal(spanish.isSpanishItemText('hello world'), false);
  assert.equal(spanish.isSpanishItemText(''), false);
});

test('spanish: parses mixed-language PoE2 rare helmet (English names, Spanish stats/headers)', () => {
  const raw = [
    'Clase de objeto: Cascos',
    'Rareza: Raro',
    'Doom Visage',
    'Expert Visored Helm',
    '--------',
    'Armadura: 312 (aumentado)',
    '--------',
    'Requisitos:',
    'Nivel: 75',
    'Fue: 108',
    '--------',
    'Nivel de objeto: 79',
    '--------',
    '+89 a la vida máxima',
    '+32% a la resistencia al fuego',
    '+14% a todas las resistencias elementales',
    'Corrupto',
  ].join('\r\n');

  const tr = spanish.translateSpanishItem(raw);
  assert.equal(tr.translated, true);
  assert.deepEqual(tr.unmatched, []);

  const item = parseItem(raw);
  assert.equal(item.itemClass, 'Helmets');
  assert.equal(item.rarity, 'Rare');
  assert.equal(item.name, 'Doom Visage');
  assert.equal(item.baseType, 'Expert Visored Helm');
  assert.equal(item.slot, 'Helmet');
  assert.equal(item.corrupted, true);
  assert.equal(item.stats['[Base] Armour'], 312);
  assert.equal(item.stats['# to maximum Life'], 89);
  assert.equal(item.stats['#% to Fire Resistance'], 46); // 32 + 14 all ele res
  assert.equal(item.stats['#% to Cold Resistance'], 14);
  assert.equal(item.stats['#% to Lightning Resistance'], 14);
  assert.equal(games.gameFromItemText(raw), null); // plain helmet has no PoE2-only marker, same as English
});

test('spanish: parses pure Spanish rare ring with implicit and rune tags', () => {
  const raw = [
    'Clase de objeto: Anillos',
    'Rareza: Raro',
    'Sello de la Tormenta',
    'Anillo de oro',
    '--------',
    'Nivel de objeto: 80',
    '--------',
    'Rareza de los objetos encontrados aumentada un 12% (implícito)',
    '--------',
    '+65 a la vida máxima',
    '+28% a la resistencia al hielo',
  ].join('\n');

  const item = parseItem(raw);
  assert.equal(item.itemClass, 'Rings');
  assert.equal(item.baseType, 'Gold Ring');
  assert.equal(item.slot, 'Ring');
  assert.equal(item.stats['# to maximum Life'], 65);
  assert.equal(item.stats['#% to Cold Resistance'], 28);
  assert.ok(item.lines.some((l) => l.tag === 'implicit'));
});

test('spanish: parses advanced copy (Ctrl+Alt+C) headers, tiers and roll ranges', () => {
  const raw = [
    'Clase de objeto: Guantes',
    'Rareza: Raro',
    'Viper Grip',
    'Cuffs',
    '--------',
    'Nivel de objeto: 81',
    '--------',
    '{ Mod. de prefijo "de la Vida" (Grado: 2) }',
    '+89(80-99) a la vida máxima',
    '{ Mod. de sufijo "del Dragón" (Grado: 3) }',
    '+32(31-35)% a la resistencia al fuego',
  ].join('\n');

  const item = parseItem(raw);
  assert.equal(item.slot, 'Gloves');
  assert.equal(item.affixes.known, true);
  assert.equal(item.affixes.prefixes, 1);
  assert.equal(item.affixes.suffixes, 1);
  assert.equal(item.affixes.openPrefix, 2);
  assert.equal(item.affixes.openSuffix, 2);
  assert.equal(item.stats['# to maximum Life'], 89);
  assert.equal(item.stats['#% to Fire Resistance'], 32);
  const lifeLine = item.lines.find((l) => l.key === '# to maximum Life');
  assert.equal(lifeLine.tier, 2);
});

test('spanish: calculates weapon DPS from Spanish property lines', () => {
  const raw = [
    'Clase de objeto: Arcos',
    'Rareza: Raro',
    'Wind Tear',
    'Dualstring Bow',
    '--------',
    'Arco',
    'Daño físico: 50-100 (aumentado)',
    'Daño elemental: 20-40 (aumentado)',
    'Probabilidad de impacto crítico: 6.50%',
    'Ataques por segundo: 1.50 (aumentado)',
    '--------',
    'Nivel de objeto: 78',
  ].join('\n');

  const item = parseItem(raw);
  assert.equal(item.slot, 'Weapon');
  assert.equal(item.stats['[Weapon] Physical DPS'], 112.5);
  assert.equal(item.stats['[Weapon] Elemental DPS'], 45);
  assert.equal(item.stats['[Weapon] Total DPS'], 157.5);
  assert.equal(item.stats['[Weapon] Attacks per Second'], 1.5);
  assert.equal(item.stats['[Weapon] Critical Hit Chance'], 6.5);
});

test('spanish: recognizes Spanish waystones in mapcheck', () => {
  const raw = [
    'Clase de objeto: Piedras guía',
    'Rareza: Raro',
    'Dread Path',
    'Piedra guía (Grado 15)',
    '--------',
    'Grado de la piedra guía: 15',
    '--------',
    'Nivel de objeto: 80',
    '--------',
    '+20% a las resistencias elementales de los monstruos',
  ].join('\n');

  const item = parseItem(raw);
  assert.equal(item.itemClass, 'Waystones');
  assert.equal(item.baseType, 'Waystone (Tier 15)');
  assert.equal(mapcheck.isMap(item), true);
  assert.equal(games.gameFromItemText(raw), 'poe2');
});

test('spanish: supports runtime live overlay dictionary updates', () => {
  const customMap = new Map([['#% a la prueba personalizada', '#% to Custom Test Stat']]);
  spanish.setRuntimeStats(customMap);
  try {
    const raw = [
      'Clase de objeto: Anillos',
      'Rareza: Raro',
      'Test Ring',
      'Anillo de oro',
      '--------',
      '+17% a la prueba personalizada',
    ].join('\n');
    const item = parseItem(raw);
    assert.equal(item.stats['#% to Custom Test Stat'], 17);
  } finally {
    spanish.setRuntimeStats(null);
  }
});

test('spanish: end-to-end Path of Building 2 evaluates translated Spanish ring', async () => {
  const ROOT = path.join(__dirname, '..');
  const eng = createEngine({ log: () => {}, appPath: ROOT, packaged: false, game: 'poe2' });
  if (!eng.available()) return; // skip if vendor/pob is missing
  try {
    const xml = fs.readFileSync(path.join(__dirname, 'fixtures', 'pob2-minimal.xml'), 'utf8');
    const loaded = await eng.loadBuild(xml);
    assert.ok(loaded && loaded.ok && loaded.stats, 'PoB2 fixture loaded');

    const spanishRing = [
      'Clase de objeto: Anillos',
      'Rareza: Raro',
      'Sol Loop',
      'Anillo de oro',
      '--------',
      'Nivel de objeto: 80',
      '--------',
      '+95 a la vida máxima',
      '+42% a la resistencia al fuego',
      '+38% a la resistencia al rayo',
    ].join('\n');

    const item = parseItem(spanishRing);
    assert.ok(item && item.raw.includes('Item Class: Rings'));
    const [j] = await eng.evalItems([{ slot: 'Ring 1', text: item.raw }]);
    assert.ok(j && j.ok, `PoB2 eval error: ${j && j.error}`);
    assert.ok(j.after.Life > j.before.Life, `expected higher Life: before=${j.before.Life} after=${j.after.Life}`);
    assert.ok(j.after.FireResist > j.before.FireResist, `expected higher FireResist: before=${j.before.FireResist} after=${j.after.FireResist}`);
  } finally {
    eng.kill();
  }
});

test('spanish: normalizes mixed and pure-Spanish magic items and uniques to English names', () => {
  const mixedMagicAmulet = [
    'Clase de objeto: Amuletos',
    'Rareza: Mágico',
    'Crimson Amulet brillante del tritón',
    '--------',
    'Nivel de objeto: 20',
  ].join('\n');
  const m1 = parseItem(mixedMagicAmulet);
  assert.equal(m1.name, 'Crimson Amulet');

  const pureMagicAmulet = [
    'Clase de objeto: Amuletos',
    'Rareza: Mágico',
    'Amuleto carmesí brillante del tritón',
    '--------',
    'Nivel de objeto: 20',
  ].join('\n');
  const m2 = parseItem(pureMagicAmulet);
  assert.equal(m2.name, 'Crimson Amulet');

  const mixedMagicFlask = [
    'Clase de objeto: Frascos de maná',
    'Rareza: Mágico',
    'Greater Mana Flask borboteante',
    '--------',
    'Nivel de objeto: 20',
  ].join('\n');
  const m3 = parseItem(mixedMagicFlask);
  assert.equal(m3.name, 'Greater Mana Flask');

  const pureUniqueCharm = [
    'Clase de objeto: Viales',
    'Rareza: Único',
    'Regalo de Arakaali',
    'Vial de antídoto',
    '--------',
    'Nivel de objeto: 50',
  ].join('\n');
  const u1 = parseItem(pureUniqueCharm);
  assert.equal(u1.name, "Arakaali's Gift");
  assert.equal(u1.baseType, 'Antidote Charm');
});

test('pob2: makeQuery wraps inner TradeQueryGenerator table in { query, sort } envelope', async () => {
  const ROOT = path.join(__dirname, '..');
  const eng = createEngine({ log: () => {}, appPath: ROOT, packaged: false, game: 'poe2' });
  if (!eng.available()) return;
  try {
    const xml = fs.readFileSync(path.join(__dirname, 'fixtures', 'pob2-minimal.xml'), 'utf8');
    await eng.loadBuild(xml);
    const r = await eng.makeQuery({
      slot: 'Helmet',
      weights: [{ stat: 'FullDPS', weightMult: 0.6 }, { stat: 'TotalEHP', weightMult: 0.4 }],
    });
    assert.equal(r.ok, true);
    assert.ok(r.query && r.query.query && Array.isArray(r.query.query.stats), 'expected r.query.query.stats array');
    assert.deepEqual(r.query.sort, { 'statgroup.0': 'desc' });
  } finally {
    eng.kill();
  }
});
