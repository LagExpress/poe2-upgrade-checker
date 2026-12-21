'use strict';

// Translates Path of Exile 2 clipboard item text from Spanish to canonical English so the
// entire downstream pipeline (parser, Path of Building 2 Lua engine, gear scorer, trade site,
// poe.ninja, map checker) works identically to English items.
//
// Supports BOTH:
//   - Pure Spanish items (Spanish headers, names, bases, properties, tags, mods)
//   - Mixed items (English item/base/unique names with Spanish headers/properties/tags/mods)

const path = require('path');
const fs = require('fs');

const DICT_PATH = path.join(__dirname, '..', 'data', 'es-poe2.json');

let bundled = null;
let esItemsByLen = null; // [[normEs, en], ...] sorted longest-first
let enItemsByLen = null; // [[normEn, en], ...] sorted longest-first
let runtimeStats = null; // Map(normStatKey -> enTemplate)
let runtimeOptions = null; // Map(normStatKey -> Map(normOptKey -> enOpt))

function loadDict() {
  if (bundled) return bundled;
  try {
    bundled = JSON.parse(fs.readFileSync(DICT_PATH, 'utf8'));
  } catch (_) {
    bundled = { items: {}, stats: {}, negatedStats: {}, options: {} };
  }
  return bundled;
}

function getItemMatchers() {
  if (esItemsByLen && enItemsByLen) return { esItemsByLen, enItemsByLen };
  const dict = loadDict();
  const esList = [];
  const enSeen = new Map();
  for (const [es, en] of Object.entries(dict.items || {})) {
    if (es && es.length >= 5) esList.push([es, en]);
    if (en) {
      const k = normKey(en);
      if (k.length >= 5 && !enSeen.has(k)) enSeen.set(k, en);
    }
  }
  esList.sort((a, b) => b[0].length - a[0].length);
  const enList = [...enSeen.entries()].sort((a, b) => b[0].length - a[0].length);
  esItemsByLen = esList;
  enItemsByLen = enList;
  return { esItemsByLen, enItemsByLen };
}

function matchBoundary(haystack, needle) {
  const idx = haystack.indexOf(needle);
  if (idx < 0) return false;
  const before = idx === 0 ? ' ' : haystack[idx - 1];
  const afterIdx = idx + needle.length;
  const after = afterIdx >= haystack.length ? ' ' : haystack[afterIdx];
  return /[\s(\-]/.test(before) && /[\s)\-]/.test(after);
}

function setRuntimeStats(statsMap, optionsMap) {
  runtimeStats = statsMap || null;
  runtimeOptions = optionsMap || null;
}

function stripAccents(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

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

const ITEM_CLASSES_ES = {
  // Armour
  'cascos': 'Helmets',
  'armaduras corporales': 'Body Armours',
  'armaduras': 'Body Armours',
  'guantes': 'Gloves',
  'botas': 'Boots',
  'escudos': 'Shields',
  'broqueles': 'Bucklers',
  'focos': 'Foci',
  'carcajs': 'Quivers',
  'carcajes': 'Quivers',
  // Jewellery
  'anillos': 'Rings',
  'amuletos': 'Amulets',
  'cinturones': 'Belts',
  // Flasks / Charms / Jewels
  'frascos de vida': 'Life Flasks',
  'frascos de mana': 'Mana Flasks',
  'frascos de utilidad': 'Utility Flasks',
  'frascos hibridos': 'Hybrid Flasks',
  'viales': 'Charms',
  'joyas': 'Jewels',
  // Weapons
  'arcos': 'Bows',
  'ballestas': 'Crossbows',
  'bastones': 'Quarterstaves',
  'baculos': 'Staves',
  'varitas': 'Wands',
  'cetros': 'Sceptres',
  'lanzas': 'Spears',
  'manguales': 'Flails',
  'dagas': 'Daggers',
  'garras': 'Claws',
  'talismanes': 'Talismans',
  'trampas': 'Traps',
  'espadas a una mano': 'One Hand Swords',
  'espadas a dos manos': 'Two Hand Swords',
  'hachas a una mano': 'One Hand Axes',
  'hachas a dos manos': 'Two Hand Axes',
  'mazas a una mano': 'One Hand Maces',
  'mazas a dos manos': 'Two Hand Maces',
  'canas de pescar': 'Fishing Rods',
  // Non-gear / Endgame / Currency
  'piedras guia': 'Waystones',
  'tablillas': 'Tablets',
  'tablillas precursoras': 'Precursor Tablets',
  'objetos monetarios': 'Stackable Currency',
  'objetos monetarios apilables': 'Stackable Currency',
  'gemas de habilidad': 'Skill Gems',
  'gemas de asistencia': 'Support Gems',
  'metagemas': 'Meta Gems',
  'gemas': 'Skill Gems',
  'runas': 'Runes',
  'nucleos de alma': 'Soul Cores',
  'augurios': 'Omens',
  'fragmentos de mapa': 'Map Fragments',
  'reliquias': 'Relics',
  'registros de expedicion': 'Expedition Logbooks',
  'idolos': 'Idols',
  'monedas de prueba': 'Trial Coins',
  'objetos de mision': 'Quest Items',
  'cartas de adivinacion': 'Divination Cards',
  'mapas': 'Maps',
};

const RARITIES_ES = {
  'normal': 'Normal',
  'magico': 'Magic',
  'raro': 'Rare',
  'unico': 'Unique',
  'gema': 'Gem',
  'objetos monetarios': 'Currency',
  'carta de adivinacion': 'Divination Card',
  'mision': 'Quest',
};

const TAG_MAP_ES = {
  'implicito': 'implicit',
  'implicit': 'implicit',
  'aumentado': 'augmented',
  'augmented': 'augmented',
  'runa': 'rune',
  'rune': 'rune',
  'encantamiento': 'enchant',
  'enchant': 'enchant',
  'fabricado': 'crafted',
  'crafted': 'crafted',
  'fracturado': 'fractured',
  'fractured': 'fractured',
  'profanado': 'desecrated',
  'desecrated': 'desecrated',
  'no cumplido': 'unmet',
  'unmet': 'unmet',
  'velado': 'veiled',
  'veiled': 'veiled',
  'mutado': 'mutated',
  'mutated': 'mutated',
};

const PROPERTY_MAP_ES = [
  [/^Nivel de objeto:\s*(.+)$/i, (v) => `Item Level: ${v}`],
  [/^Calidad:\s*(.+)$/i, (v) => `Quality: ${translateTags(v)}`],
  [/^Engarces:\s*(.+)$/i, (v) => `Sockets: ${v}`],
  [/^Tamaño de la pila:\s*(.+)$/i, (v) => `Stack Size: ${v}`],
  [/^Armadura:\s*(.+)$/i, (v) => `Armour: ${translateTags(v)}`],
  [/^Evasión:\s*(.+)$/i, (v) => `Evasion Rating: ${translateTags(v)}`],
  [/^Escudo de energía:\s*(.+)$/i, (v) => `Energy Shield: ${translateTags(v)}`],
  [/^Probabilidad de bloqueo:\s*(.+)$/i, (v) => `Block chance: ${translateTags(v)}`],
  [/^Espíritu:\s*(.+)$/i, (v) => `Spirit: ${translateTags(v)}`],
  [/^Daño físico:\s*(.+)$/i, (v) => `Physical Damage: ${translateTags(v)}`],
  [/^Daño elemental:\s*(.+)$/i, (v) => `Elemental Damage: ${translateTags(v)}`],
  [/^Daño de fuego:\s*(.+)$/i, (v) => `Fire Damage: ${translateTags(v)}`],
  [/^Daño de hielo:\s*(.+)$/i, (v) => `Cold Damage: ${translateTags(v)}`],
  [/^Daño de rayo:\s*(.+)$/i, (v) => `Lightning Damage: ${translateTags(v)}`],
  [/^Daño de caos:\s*(.+)$/i, (v) => `Chaos Damage: ${translateTags(v)}`],
  [/^Probabilidad de impacto crítico:\s*(.+)$/i, (v) => `Critical Hit Chance: ${translateTags(v)}`],
  [/^Ataques por segundo:\s*(.+)$/i, (v) => `Attacks per Second: ${translateTags(v)}`],
  [/^Tiempo de recarga:\s*(.+)$/i, (v) => `Reload Time: ${translateTags(v)}`],
  [/^Espacios para vial:\s*(.+)$/i, (v) => `Charm Slots: ${translateTags(v)}`],
  [/^Grado de la piedra guía:\s*(.+)$/i, (v) => `Waystone Tier: ${v}`],
  [/^Grado del mapa:\s*(.+)$/i, (v) => `Map Tier: ${v}`],
  [/^Mapa Grado:\s*(.+)$/i, (v) => `Map Tier: ${v}`],
  [/^Resurrecciones disponibles:\s*(.+)$/i, (v) => `Revives Available: ${v}`],
  [/^Tamaño de los grupos de monstruos:\s*(.+)$/i, (v) => `Monster Pack Size: ${translateTags(v)}`],
  [/^Monstruos mágicos:\s*(.+)$/i, (v) => `Magic Monsters: ${translateTags(v)}`],
  [/^Monstruos raros:\s*(.+)$/i, (v) => `Rare Monsters: ${translateTags(v)}`],
  [/^Probabilidad de botín de piedra guía:\s*(.+)$/i, (v) => `Waystone Drop Chance: ${translateTags(v)}`],
  [/^Rareza de objetos:\s*(.+)$/i, (v) => `Item Rarity: ${translateTags(v)}`],
  [/^Oro encontrado:\s*(.+)$/i, (v) => `Gold Found: ${translateTags(v)}`],
  [/^Nota:\s*(.+)$/i, (v) => `Note: ${v}`],
  [/^Nivel:\s*(.+)$/i, (v) => `Level: ${translateTags(v)}`],
  [/^(?:Fue|Fuerza):\s*(.+)$/i, (v) => `Str: ${translateTags(v)}`],
  [/^(?:Des|Destreza):\s*(.+)$/i, (v) => `Dex: ${translateTags(v)}`],
  [/^(?:Int|Inteligencia):\s*(.+)$/i, (v) => `Int: ${translateTags(v)}`],
  [/^Otorga la habilidad:\s*(.+)$/i, (v) => `Grants Skill: ${translateSkillOrName(v)}`],
  [/^Nivel del área:\s*(.+)$/i, (v) => `Area Level: ${v}`],
  [/^Número de pruebas:\s*(.+)$/i, (v) => `Number of Trials: ${v}`],
];

const EXACT_LINE_ES = {
  'corrupto': 'Corrupted',
  'doblemente corrupto': 'Twice Corrupted',
  'reflejado': 'Mirrored',
  'santificado': 'Sanctified',
  'objeto fracturado': 'Fractured Item',
  'no se puede modificar': 'Unmodifiable',
  'unico brillante': 'Foil Unique',
  'requisitos:': 'Requirements:',
  'requisitos': 'Requirements:',
  'no puedes usar este objeto. sus estadisticas seran ignoradas': 'You cannot use this item. Its stats will be ignored.',
  'no puedes usar este objeto. sus estadisticas seran ignoradas.': 'You cannot use this item. Its stats will be ignored.',
};

const WEAPON_TYPE_ES = {
  'arco': 'Bow',
  'ballesta': 'Crossbow',
  'baston': 'Quarterstaff',
  'baculo': 'Staff',
  'varita': 'Wand',
  'cetro': 'Sceptre',
  'lanza': 'Spear',
  'mangual': 'Flail',
  'daga': 'Dagger',
  'garra': 'Claw',
  'talisman': 'Talisman',
  'trampa': 'Trap',
  'espada a una mano': 'One Hand Sword',
  'espada a dos manos': 'Two Hand Sword',
  'hacha a una mano': 'One Hand Axe',
  'hacha a dos manos': 'Two Hand Axe',
  'maza a una mano': 'One Hand Mace',
  'maza a dos manos': 'Two Hand Mace',
  'cana de pescar': 'Fishing Rod',
};

const TRAILING_TAG_RE = /\s*\(([^()]+)\)\s*$/;
const NUM_WITH_RANGE_RE = /([+-]?\d+(?:[.,]\d+)?)(?:\(\s*([+-]?\d+(?:[.,]\d+)?)\s*-\s*([+-]?\d+(?:[.,]\d+)?)\s*\))?/g;
const SEPARATOR_RE = /^-{4,}\s*$/;

function isSpanishItemText(raw) {
  if (typeof raw !== 'string') return false;
  const t = raw.trimStart();
  if (/^Clase de objeto:/im.test(t)) return true;
  if (/^Rareza:\s*(?:Normal|M[aá]gico|Raro|[UÚ]nico|Gema|Objetos monetarios|Carta de adivinaci[oó]n|Misi[oó]n)\s*$/im.test(t)) return true;
  return false;
}

function translateTags(str) {
  return String(str || '').replace(/\(([^()]+)\)/g, (full, inner) => {
    const mapped = TAG_MAP_ES[stripAccents(inner.trim()).toLowerCase()];
    return mapped ? `(${mapped})` : full;
  });
}

function peelTrailingTags(line) {
  let text = String(line || '').trim();
  const tags = [];
  while (true) {
    const m = text.match(TRAILING_TAG_RE);
    if (!m) break;
    const key = stripAccents(m[1].trim()).toLowerCase();
    const mapped = TAG_MAP_ES[key];
    if (!mapped) break;
    tags.unshift(`(${mapped})`);
    text = text.slice(0, m.index).trim();
  }
  return { text, tags: tags.length ? ' ' + tags.join(' ') : '' };
}

function lookupItem(name) {
  const dict = loadDict();
  const k = normKey(name);
  return dict.items[k] || null;
}

function translateSkillOrName(val) {
  const { text, tags } = peelTrailingTags(val);
  const direct = lookupItem(text);
  return (direct || text) + tags;
}

function translateItemNameLine(line, rarity) {
  let s = String(line || '').trim();
  if (!s) return s;

  // Handle "Piedra guía (Grado N)"
  const ws = s.match(/^Piedra gu[ií]a\s*\(Grado\s*(\d+)\)$/i);
  if (ws) return `Waystone (Tier ${ws[1]})`;

  // Handle "… Superior" / "… excepcional" suffixes on Spanish bases
  let prefix = '';
  const sup = s.match(/^(.+)\s+Superior$/i);
  if (sup) { s = sup[1].trim(); prefix = 'Superior '; }
  const exc = !prefix && s.match(/^(.+)\s+excepcional$/i);
  if (exc) { s = exc[1].trim(); prefix = 'Exceptional '; }

  const exact = lookupItem(s);
  if (exact) return prefix + exact;

  // Magic items often combine affixes + base type on one line:
  //   - Mixed mode (English item names on ES client): "Crimson Amulet brillante del tritón"
  //   - Pure Spanish mode: "Amuleto carmesí brillante del tritón"
  // Normalize to the clean English base type so PoB2 and the app never carry Spanish affixes.
  if (rarity === 'Magic') {
    const lower = normKey(s);
    const { esItemsByLen: esList, enItemsByLen: enList } = getItemMatchers();
    for (const [enLower, enCanon] of enList) {
      if (matchBoundary(lower, enLower)) return prefix + enCanon;
    }
    for (const [esLower, enCanon] of esList) {
      if (matchBoundary(lower, esLower)) return prefix + enCanon;
    }
  }

  return prefix + s;
}

function translateRequiresLine(line) {
  const m = line.match(/^Requiere:?\s*(.+)$/i);
  if (!m) return null;
  let body = m[1];
  body = body
    .replace(/\bNivel\s+(\d+)/gi, 'Level $1')
    .replace(/\b(\d+)\s+(?:Fuerza|Fue)\b/gi, '$1 Str')
    .replace(/\b(\d+)\s+(?:Destreza|Des)\b/gi, '$1 Dex')
    .replace(/\b(\d+)\s+(?:Inteligencia|Int)\b/gi, '$1 Int')
    .replace(/\b(?:Fuerza|Fue)\s+(\d+)/gi, '$1 Str')
    .replace(/\b(?:Destreza|Des)\s+(\d+)/gi, '$1 Dex')
    .replace(/\b(?:Inteligencia|Int)\s+(\d+)/gi, '$1 Int');
  return `Requires ${translateTags(body)}`;
}

function translateFlaskLine(line) {
  let m;
  if ((m = line.match(/^Actualmente tiene (\d+) cargas?$/i))) return `Currently has ${m[1]} Charges`;
  if ((m = line.match(/^Consume (\d+) de (\d+) cargas? al usar(?:se|lo)?$/i))) return `Consumes ${m[1]} of ${m[2]} Charges on use`;
  if ((m = line.match(/^Dura ([\d.,]+(?:\s*\((?:aumentado|augmented)\))?) segundos?$/i))) {
    return `Lasts ${translateTags(m[1]).replace(',', '.')} Seconds`;
  }
  if ((m = line.match(/^Recupera ([\d.,]+(?:\s*\((?:aumentado|augmented)\))?) de (vida y man[aá]|vida|man[aá])(?: (?:durante|en) ([\d.,]+(?:\s*\((?:aumentado|augmented)\))?) segundos?)?$/i))) {
    const res = stripAccents(m[2].toLowerCase())
      .replace('vida y mana', 'Life and Mana')
      .replace('vida', 'Life')
      .replace('mana', 'Mana');
    const dur = m[3] ? ` over ${translateTags(m[3]).replace(',', '.')} Seconds` : '';
    return `Recovers ${translateTags(m[1]).replace(',', '.')} ${res}${dur}`;
  }
  return null;
}

function translateAdvancedHeader(line) {
  if (!line.startsWith('{') || !line.endsWith('}')) return null;
  let inner = line.slice(1, -1).trim();
  inner = inner
    .replace(/Mod\.?\s*impl[ií]cito de corrupci[oó]n/gi, 'Corrupted Implicit Modifier')
    .replace(/Mod\.?\s*impl[ií]cito/gi, 'Implicit Modifier')
    .replace(/Mod\.?\s*de prefijo/gi, 'Prefix Modifier')
    .replace(/Mod\.?\s*de sufijo/gi, 'Suffix Modifier')
    .replace(/Mod\.?\s*[uú]nico/gi, 'Unique Modifier')
    .replace(/Modificador [uú]nico vaal/gi, 'Unique Modifier')
    .replace(/\bprofanado\b/gi, 'Desecrated')
    .replace(/\bfracturado\b/gi, 'Fractured')
    .replace(/\bfabricado por maestros\b/gi, 'Master Crafted')
    .replace(/\(Grado:\s*(\d+)\)/gi, '(Tier: $1)')
    .replace(/\(Rango:\s*(\d+)\)/gi, '(Rank: $1)')
    .replace(/—\s*Valor fijo/gi, '— Unscalable Value');
  return `{ ${inner} }`;
}

function normalizeNumToken(numStr) {
  // Handle decimal comma only when it's clearly a decimal separator (e.g. "1,5", not "1,200").
  const s = String(numStr || '');
  if (/^[+-]?\d+,\d{1,2}$/.test(s)) return s.replace(',', '.');
  return s.replace(/,/g, '');
}

function lookupStatTemplate(esTemplate) {
  const k = normStatKey(esTemplate);
  if (runtimeStats && runtimeStats.has(k)) {
    return { en: runtimeStats.get(k), negated: false, key: k };
  }
  const dict = loadDict();
  if (dict.stats[k]) {
    return { en: dict.stats[k], negated: false, key: k };
  }
  if (dict.negatedStats && dict.negatedStats[k]) {
    return { en: dict.negatedStats[k], negated: true, key: k };
  }
  return null;
}

function translateStatLine(text) {
  const tokens = [];
  const template = text.replace(NUM_WITH_RANGE_RE, (full, val, min, max) => {
    const cleanVal = normalizeNumToken(val);
    const hasPlus = cleanVal.startsWith('+');
    const cleanMin = min != null ? normalizeNumToken(min) : null;
    const cleanMax = max != null ? normalizeNumToken(max) : null;
    tokens.push({
      val: cleanVal,
      hasPlus,
      range: cleanMin != null && cleanMax != null ? `(${cleanMin}-${cleanMax})` : '',
    });
    return '#';
  });

  const hit = lookupStatTemplate(template);
  if (!hit) return null;

  let en = hit.en;
  if (hit.negated) {
    en = en.replace(/\bincreased\b/i, 'reduced').replace(/\bmore\b/i, 'less');
  }

  let i = 0;
  en = en.replace(/\+?#/, (placeholder) => {
    const tok = tokens[i++];
    if (!tok) return placeholder;
    if (placeholder.startsWith('+') && !tok.val.startsWith('+') && !tok.val.startsWith('-')) {
      return `+${tok.val}${tok.range}`;
    }
    return `${tok.val}${tok.range}`;
  });
  // Fill any remaining # placeholders if present
  en = en.replace(/#/g, () => {
    const tok = tokens[i++];
    return tok ? `${tok.val}${tok.range}` : '#';
  });

  return en;
}

function translateOptionStatLine(text) {
  // Handle "Asigna <Spanish Notable>" -> "Allocates <English Notable>" (and similar option mods)
  const dict = loadDict();
  const options = dict.options || {};
  const m = text.match(/^Asigna\s+(.+)$/i);
  if (m) {
    const optKey = normKey(m[1]);
    if (runtimeOptions) {
      for (const map of runtimeOptions.values()) {
        if (map.has(optKey)) return `Allocates ${map.get(optKey)}`;
      }
    }
    for (const statOpts of Object.values(options)) {
      if (statOpts && statOpts[optKey]) return `Allocates ${statOpts[optKey]}`;
    }
  }
  return null;
}

function translateBodyLine(line) {
  const clean = String(line || '').trim();
  if (!clean) return { text: clean, matched: true };

  // Reminder lines wrapped in parentheses (e.g. "(Los golpes críticos...)")
  if (clean.startsWith('(')) return { text: clean, matched: true };

  // Advanced copy headers: { ... }
  const adv = translateAdvancedHeader(clean);
  if (adv) return { text: adv, matched: true };

  // Unidentified (with optional tier)
  const unid = clean.match(/^Sin identificar(?:\s*\(Grado\s*(\d+)\))?$/i);
  if (unid) return { text: unid[1] ? `Unidentified (Tier ${unid[1]})` : 'Unidentified', matched: true };

  // Exact metadata lines
  const exactKey = stripAccents(clean).toLowerCase();
  if (EXACT_LINE_ES[exactKey]) return { text: EXACT_LINE_ES[exactKey], matched: true };

  // Weapon type line
  if (WEAPON_TYPE_ES[exactKey]) return { text: WEAPON_TYPE_ES[exactKey], matched: true };

  // Requires line
  const req = translateRequiresLine(clean);
  if (req) return { text: req, matched: true };

  // Flask / charm lines
  const flask = translateFlaskLine(clean);
  if (flask) return { text: flask, matched: true };

  // Key: value property lines
  for (const [re, fmt] of PROPERTY_MAP_ES) {
    const m = clean.match(re);
    if (m) return { text: fmt(m[1].trim()), matched: true };
  }

  // Mod lines: peel trailing tags first so "(implícito)" / "(runa)" etc. don't interfere
  const { text: body, tags } = peelTrailingTags(clean);

  const exactMod = translateOptionStatLine(body) || translateStatLine(body);
  if (exactMod) return { text: exactMod + tags, matched: true };

  // If line has no digits and looks like already-English or prose/flavour text, preserve it
  return { text: body + tags, matched: !/\d/.test(body) };
}

function translateSpanishItem(raw) {
  if (!isSpanishItemText(raw)) return { text: raw, translated: false, unmatched: [] };

  const text = raw.replace(/\r\n?/g, '\n').trim();
  const blocks = [];
  let cur = [];
  for (const line of text.split('\n')) {
    if (SEPARATOR_RE.test(line)) { blocks.push(cur); cur = []; }
    else if (line.trim()) cur.push(line.trim());
  }
  blocks.push(cur);

  const unmatched = [];
  let rarity = '';

  // Block 0: Header
  const headerOut = [];
  const header = blocks[0] || [];
  let nameCount = 0;
  for (const line of header) {
    let m;
    if ((m = line.match(/^Clase de objeto:\s*(.+)$/i))) {
      const clsKey = stripAccents(m[1].trim()).toLowerCase();
      headerOut.push(`Item Class: ${ITEM_CLASSES_ES[clsKey] || m[1].trim()}`);
    } else if ((m = line.match(/^Rareza:\s*(.+)$/i))) {
      const rarKey = stripAccents(m[1].trim()).toLowerCase();
      rarity = RARITIES_ES[rarKey] || m[1].trim();
      headerOut.push(`Rarity: ${rarity}`);
    } else if (EXACT_LINE_ES[stripAccents(line).toLowerCase()]) {
      headerOut.push(EXACT_LINE_ES[stripAccents(line).toLowerCase()]);
    } else {
      // For Rare items, line 0 is the random rare name (keep untouched); line 1 is the base type.
      // For Unique/Normal/Magic/Currency/Gem, translate name/base via ES->EN dictionary if found.
      if (rarity === 'Rare' && nameCount === 0) headerOut.push(line);
      else headerOut.push(translateItemNameLine(line, rarity));
      nameCount++;
    }
  }

  const outBlocks = [headerOut];

  // Body blocks
  for (let bi = 1; bi < blocks.length; bi++) {
    const block = blocks[bi];
    const out = [];
    for (let i = 0; i < block.length; i++) {
      // Try 2-line joined mod first (some PoE2 mods wrap across 2 lines in clipboard text)
      if (i + 1 < block.length) {
        const l1 = peelTrailingTags(block[i]);
        const l2 = peelTrailingTags(block[i + 1]);
        const joined = `${l1.text}\n${l2.text}`;
        const hit2 = translateStatLine(joined);
        if (hit2) {
          out.push(hit2 + (l2.tags || l1.tags));
          i++;
          continue;
        }
      }
      const res = translateBodyLine(block[i]);
      out.push(res.text);
      if (!res.matched) unmatched.push(block[i]);
    }
    outBlocks.push(out);
  }

  const outText = outBlocks.map((b) => b.join('\n')).join('\n--------\n');
  return { text: outText, translated: true, unmatched };
}

function normalizeItemText(raw) {
  return isSpanishItemText(raw) ? translateSpanishItem(raw).text : raw;
}

module.exports = {
  isSpanishItemText,
  translateSpanishItem,
  normalizeItemText,
  setRuntimeStats,
  normKey,
  normStatKey,
  ITEM_CLASSES_ES,
  RARITIES_ES,
};
