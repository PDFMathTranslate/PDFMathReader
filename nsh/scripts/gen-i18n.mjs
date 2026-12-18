#!/usr/bin/env node
/**
 * Generates the interface language tables under `src/i18n/generated/` from the Electron app's
 * locales, so the 16 languages stay in sync with it. Run from `nsh/`: `node scripts/gen-i18n.mjs`,
 * then `npx prettier@3 --single-quote --print-width 100 --write src/i18n/generated`.
 *
 * Inputs: `../src/i18n/locales/*.mjs` (the renderer's strings), `../shared/i18n/menu.mjs`
 * (`menuLabel`, the native menus' strings), every `{ en, 'zh-CN', … }` table in Electron's sources and `../shared/i18n/ui-language.mjs` (the languages).
 * Every `localize(scope, zh, en)` and `localizePairs(scope, tree)` call under `src/` is read
 * statically (esbuild strips the types, acorn parses the rest); each English string of its tables is matched to an Electron key: the renderer key
 * with the same English text whose zh-CN text equals the module's Chinese, else the menu label of
 * that English text, else any renderer key with that text, then the same text up to case, spacing
 * and ellipsis, then a unique renderer key with the same zh-CN text and placeholders. Menu modules
 * prefer the menu labels, as Electron's native menus use them; the developer console's strings
 * take the key of the same path in Electron's `developer-locales.mjs`.
 *
 * Outputs: `options.ts` (the languages), `key-map.ts` (every NSH string id to its Electron key, or
 * `null` when Electron lacks it), `locales/<code>.json` with the strings of each language but
 * English and Simplified Chinese, whose tables are the modules' own, and `locales.ts` with those
 * files' URLs, so the app reads only the table it shows.
 *
 * `i18n-overlay/<code>.json` holds the hand-kept translations of the strings Electron lacks or
 * leaves in English, by NSH id. They fill gaps only: Electron's own text wins. `--gaps` lists what
 * neither has, `--missing` and `--missing-json` the strings without an Electron key, `--review`
 * the keys matched with different English.
 */
import { createRequire } from 'node:module';
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const NSH = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = resolve(NSH, '..');
const OUT = join(NSH, 'src/i18n/generated');
const require = createRequire(join(ROOT, 'package.json'));
const esbuild = require('esbuild');
const parser = require('acorn').Parser.extend(require('acorn-jsx')());

const { UI_LANGUAGE_OPTIONS, SUPPORTED_UI_LANGUAGES } = await import(
  pathToFileURL(join(ROOT, 'shared/i18n/ui-language.mjs')).href
);
const { menuLabel } = await import(pathToFileURL(join(ROOT, 'shared/i18n/menu.mjs')).href);

/** Flattens a nested message object to `a.b.c` keys of its strings. */
function flattenMessages(value, prefix = '', out = {}) {
  if (typeof value === 'string') out[prefix] = value;
  else if (value && typeof value === 'object')
    for (const [key, item] of Object.entries(value))
      flattenMessages(item, prefix ? `${prefix}.${key}` : key, out);
  return out;
}

const messages = {};
for (const code of SUPPORTED_UI_LANGUAGES)
  messages[code] = flattenMessages(
    (await import(pathToFileURL(join(ROOT, `src/i18n/locales/${code}.mjs`)).href)).default,
  );

/** Electron's own tables outside the locale files: every object literal in its `src/` and
 * `shared/` sources (`.mjs`, `.js`, `.vue` scripts) whose keys are `en` and other language codes,
 * as the experimental features keep their labels. Each string becomes a key
 * `<file>#<n><path>` with its text in each language the table has. */
const ALIASES = { zh: 'zh-CN', 'zh-Hans': 'zh-CN', 'zh-Hant': 'zh-TW' };
function electronFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === 'node_modules' || path === join(ROOT, 'src/i18n/locales')) return [];
    if (statSync(path).isDirectory()) return electronFiles(path);
    return /\.(mjs|js|vue)$/.test(name) ? [path] : [];
  });
}
function scripts(path) {
  const text = readFileSync(path, 'utf8');
  if (!path.endsWith('.vue')) return [{ code: text, loader: 'js' }];
  return [...text.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)].map((m) => ({
    code: m[2],
    loader: /lang=["']ts["']/.test(m[1]) ? 'ts' : 'js',
  }));
}
let tableCount = 0;
for (const path of ['src', 'shared', 'electron'].flatMap((dir) => electronFiles(join(ROOT, dir)))) {
  for (const { code: source, loader } of scripts(path)) {
    let tree;
    try {
      const { code } = esbuild.transformSync(source, { loader });
      tree = parser.parse(code, { ecmaVersion: 'latest', sourceType: 'module' });
    } catch {
      continue;
    }
    let index = 0;
    const visit = (node) => {
      if (node.type === 'ObjectExpression') {
        const codes = new Map();
        for (const property of node.properties) {
          const name = propertyName(property);
          const code = name && (ALIASES[name] ?? name);
          if (code && SUPPORTED_UI_LANGUAGES.includes(code)) codes.set(code, property.value);
        }
        if (codes.has('en') && codes.size >= 2) {
          const prefix = `${relative(ROOT, path)}#${index++}`;
          const english = leaves(codes.get('en'), tree, prefix, {});
          for (const [code, value] of codes) {
            const texts = leaves(value, tree, prefix, {});
            for (const [key, text] of Object.entries(texts))
              if (english[key] !== undefined) messages[code][key] = text;
          }
          tableCount += 1;
          return;
        }
      }
      children(node).forEach(visit);
    };
    visit(tree);
  }
}

const placeholders = (text) =>
  [...text.matchAll(/\{(\w+)\}/g)]
    .map((m) => m[1])
    .sort()
    .join(',');
const normalize = (text) =>
  text
    .toLowerCase()
    .replace(/\.\.\./g, '…')
    .replace(/\s+/g, ' ')
    .replace(/[.:]$/, '')
    .trim();

/** Electron's developer console tables (`developerText`), which only the developer console's
 * strings use: they are matched by key path (`match`), not by their English. */
const DEVELOPER_TABLE = 'src/i18n/developer-locales.mjs#0';
const developerOnly = (key) =>
  key.startsWith('src/i18n/developer-locales.mjs#') ||
  key.startsWith('src/features/developer/quick-test-messages.mjs#');

const byEnglish = new Map();
const byNormal = new Map();
const byChinese = new Map();
for (const [key, text] of Object.entries(messages.en)
  .filter(([key]) => !developerOnly(key))
  .sort(([a], [b]) => Number(a.includes('#')) - Number(b.includes('#')) || a.localeCompare(b))) {
  for (const [index, value] of [
    [byEnglish, text],
    [byNormal, normalize(text)],
  ]) {
    if (!index.has(value)) index.set(value, []);
    index.get(value).push(key);
  }
  const chinese = messages['zh-CN'][key];
  if (chinese) {
    if (!byChinese.has(chinese)) byChinese.set(chinese, []);
    byChinese.get(chinese).push(key);
  }
}

/** Sample values for the placeholders Electron's menu patterns fill (`Go to N%`, `About X`). */
const SAMPLES = { percent: '73', name: 'PDFMathReader' };

/** `menuLabel` of `english` in `code`, its placeholders filled with samples and put back. */
function menuText(english, code) {
  let filled = english;
  for (const [name, sample] of Object.entries(SAMPLES))
    filled = filled.replaceAll(`{${name}}`, sample);
  if (/\{\w+\}/.test(filled)) return menuLabel(english, code);
  let label = menuLabel(filled, code);
  for (const [name, sample] of Object.entries(SAMPLES))
    if (english.includes(`{${name}}`)) label = label.replaceAll(sample, `{${name}}`);
  return label;
}

/** The menu label key of `english`, when Electron's menus translate it. */
const menuKey = (english) =>
  SUPPORTED_UI_LANGUAGES.some((code) => code !== 'en' && menuText(english, code) !== english)
    ? `menu:${english}`
    : null;

const MENU_SCOPES = ['shell/menu-strings', 'shell/text-actions', 'translation/commands'];

/** The files that build native menus, and each string accessor's scope: a string these files
 * pass by its literal key is a menu label, which Electron's `menuLabel` translates. */
const MENU_FILES = ['src/shell/menu.ts', 'src/shell/open-with.ts'];
const ACCESSOR_SCOPES = {
  t: 'shell/strings',
  menuText: 'shell/menu-strings',
  tabText: 'tabs/strings',
  st: 'settings/strings',
  navText: 'navigation/strings',
  tr: 'translation/strings',
  gt: 'gallery/strings',
  at: 'aids/strings',
};
const menuIds = new Set(
  MENU_FILES.flatMap((file) =>
    [...readFileSync(join(NSH, file), 'utf8').matchAll(/\b(\w+)\('([\w-]+)'/g)]
      .filter(([, name]) => ACCESSOR_SCOPES[name])
      .map(([, name, key]) => `${ACCESSOR_SCOPES[name]}.${key}`),
  ),
);

/** The Electron key for one NSH string, or `null`. */
function match(id, scope, english, chinese) {
  const zhOf = (key) => messages['zh-CN'][key];
  if (scope.startsWith('developer/')) {
    const path = id.slice(scope.length + 1);
    const developer = [`${DEVELOPER_TABLE}.${path}`, `${DEVELOPER_TABLE}.app.${path}`].find(
      (key) => messages.en[key] === english,
    );
    if (developer) return developer;
  }
  const exact = byEnglish.get(english) ?? [];
  const menu = menuKey(english);
  const menuChinese = menu && menuText(english, 'zh-CN') === chinese;
  if ((menuIds.has(id) || MENU_SCOPES.some((prefix) => scope.startsWith(prefix))) && menu)
    return menu;
  const exactChinese = exact.find((key) => zhOf(key) === chinese);
  if (exactChinese) return exactChinese;
  if (menuChinese) return menu;
  if (exact.length) return exact[0];
  if (menu) return menu;
  const near = (byNormal.get(normalize(english)) ?? []).filter(
    (key) => placeholders(messages.en[key]) === placeholders(english),
  );
  const nearChinese = near.find((key) => zhOf(key) === chinese);
  if (nearChinese) return nearChinese;
  if (near.length) return near[0];
  if (chinese && chinese.length >= 4) {
    const same = (byChinese.get(chinese) ?? []).filter(
      (key) => placeholders(messages.en[key]) === placeholders(english),
    );
    if (same.length === 1) return same[0];
  }
  return null;
}

/** The translation Electron has under another key for the same English text, up to case, spacing
 * and ellipsis: `menuLabel` leaves some labels in English whose words the renderer translates, and
 * some renderer tables lack words `menuLabel` has. */
function borrowed(english, code) {
  const label = menuText(english, code);
  return [
    ...(byNormal.get(normalize(english)) ?? [])
      .filter((key) => placeholders(messages.en[key]) === placeholders(english))
      .map((key) => messages[code][key]),
    label,
  ].find((text) => text !== undefined && text !== english);
}

/** The text of `key` in language `code`, or `undefined` where Electron has none. */
function textOf(key, english, code) {
  if (key.startsWith('menu:')) {
    const label = menuText(english, code);
    return label === english ? borrowed(english, code) : label;
  }
  return messages[code][key] ?? borrowed(english, code);
}

function sourceFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return path === OUT ? [] : sourceFiles(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

/** Every child node of an ESTree node. */
function children(node) {
  return Object.values(node).flatMap((value) =>
    Array.isArray(value)
      ? value.filter((item) => item && typeof item.type === 'string')
      : value && typeof value.type === 'string'
        ? [value]
        : [],
  );
}

function propertyName(property) {
  if (property.type !== 'Property' || property.computed) return null;
  const key = property.key;
  if (key.type === 'Identifier') return key.name;
  if (key.type === 'Literal') return String(key.value);
  return null;
}

/** The object or array literal an expression stands for, within its file. */
function literalOf(node, file) {
  if (!node) return null;
  if (node.type === 'ObjectExpression' || node.type === 'ArrayExpression') return node;
  if (
    node.type === 'CallExpression' &&
    node.callee.type === 'MemberExpression' &&
    node.callee.object.name === 'Object' &&
    node.callee.property.name === 'freeze'
  )
    return literalOf(node.arguments[0], file);
  if (node.type === 'Identifier') {
    let found = null;
    const visit = (child) => {
      if (found) return;
      if (child.type === 'VariableDeclarator' && child.id.type === 'Identifier')
        if (child.id.name === node.name) found = child.init;
      children(child).forEach(visit);
    };
    visit(file);
    return literalOf(found, file);
  }
  if (node.type === 'MemberExpression' && !node.computed) {
    const owner = literalOf(node.object, file);
    if (!owner || owner.type !== 'ObjectExpression') return null;
    const property = owner.properties.find((p) => propertyName(p) === node.property.name);
    return property ? literalOf(property.value, file) : null;
  }
  return null;
}

/** The text of a string literal node, else `null`. */
function stringOf(node) {
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0)
    return node.quasis[0].value.cooked;
  return null;
}

/** The strings of a literal by their path. */
function leaves(node, file, prefix, out) {
  if (!node) return out;
  const text = stringOf(node);
  if (text !== null) {
    out[prefix] = text;
    return out;
  }
  const literal = literalOf(node, file);
  if (literal && literal.type === 'ArrayExpression')
    literal.elements.forEach(
      (element, index) => element && leaves(element, file, `${prefix}.${index}`, out),
    );
  else if (literal)
    for (const property of literal.properties)
      if (propertyName(property) !== null)
        leaves(property.value, file, `${prefix}.${propertyName(property)}`, out);
  return out;
}

/** The `{ zh, en }` pairs of a `localizePairs` tree, as `[zh strings, en strings]`. */
function pairs(node, file, prefix, out) {
  const literal = literalOf(node, file);
  if (!literal || literal.type !== 'ObjectExpression') return out;
  const property = (name) => literal.properties.find((p) => propertyName(p) === name);
  const zh = property('zh');
  const en = property('en');
  if (zh && en) {
    out.push([leaves(zh.value, file, prefix, {}), leaves(en.value, file, prefix, {})]);
    return out;
  }
  for (const item of literal.properties)
    if (propertyName(item) !== null)
      pairs(item.value, file, `${prefix}.${propertyName(item)}`, out);
  return out;
}

const strings = [];
for (const path of sourceFiles(join(NSH, 'src'))) {
  const source = readFileSync(path, 'utf8');
  if (!/\blocalize(Pairs)?\(/.test(source)) continue;
  const { code } = esbuild.transformSync(source, { loader: 'tsx', jsx: 'preserve' });
  const file = parser.parse(code, { ecmaVersion: 'latest', sourceType: 'module' });
  const visit = (node) => {
    if (
      node.type === 'CallExpression' &&
      node.callee.type === 'Identifier' &&
      ['localize', 'localizePairs'].includes(node.callee.name) &&
      node.arguments[0] &&
      stringOf(node.arguments[0]) !== null
    ) {
      const scope = stringOf(node.arguments[0]);
      const groups =
        node.callee.name === 'localize'
          ? [
              [
                leaves(node.arguments[1], file, scope, {}),
                leaves(node.arguments[2], file, scope, {}),
              ],
            ]
          : pairs(node.arguments[1], file, scope, []);
      for (const [zh, en] of groups)
        for (const [id, english] of Object.entries(en))
          strings.push({ id, scope, english, chinese: zh[id], file: relative(NSH, path) });
    }
    children(node).forEach(visit);
  };
  visit(file);
}
strings.sort((a, b) => a.id.localeCompare(b.id));

const keyMap = {};
const readOverlay = (code) =>
  JSON.parse(readFileSync(join(NSH, `scripts/i18n-overlay/${code}.json`), 'utf8'));
const tables = Object.fromEntries(
  SUPPORTED_UI_LANGUAGES.filter((code) => code !== 'en' && code !== 'zh-CN').map((code) => [
    code,
    {},
  ]),
);
let mapped = 0;
for (const { id, scope, english, chinese } of strings) {
  const key = english.trim() ? match(id, scope, english, chinese) : null;
  keyMap[id] = key;
  if (!key) continue;
  mapped += 1;
  for (const code of Object.keys(tables)) {
    const text = textOf(key, english, code);
    if (text !== undefined) tables[code][id] = text;
  }
}

const gaps = [];
for (const [code, table] of Object.entries(tables)) {
  const overlay = readOverlay(code);
  const known = new Map(strings.map((entry) => [entry.id, entry.english]));
  for (const [id, text] of Object.entries(overlay)) {
    if (!known.has(id)) console.warn(`i18n-overlay/${code}.json: no string ${id}`);
    else if (placeholders(text) !== placeholders(known.get(id)))
      throw new Error(`i18n-overlay/${code}.json: ${id} has other placeholders than the English`);
  }
  tables[code] = {};
  for (const { id, english } of strings) {
    const text = table[id] ?? overlay[id];
    if (text !== undefined) tables[code][id] = text;
    else if (english.trim()) gaps.push({ code, id, english });
  }
}

const HEADER = '/** Generated by `scripts/gen-i18n.mjs` from the Electron app; do not edit. */\n';
const quote = (value) => JSON.stringify(value);

rmSync(join(OUT, 'locales'), { recursive: true, force: true });
mkdirSync(join(OUT, 'locales'), { recursive: true });
writeFileSync(
  join(OUT, 'options.ts'),
  `${HEADER}export const UI_LANGUAGE_OPTIONS = [\n${UI_LANGUAGE_OPTIONS.map(
    (option) =>
      `  { value: ${quote(option.value)}, label: ${quote(option.label)}, englishName: ${quote(
        option.englishName,
      )} },\n`,
  ).join('')}] as const;\n\nexport const SUPPORTED_UI_LANGUAGES = [${SUPPORTED_UI_LANGUAGES.map(
    quote,
  ).join(', ')}] as const;\n\nexport type UiLanguage = (typeof SUPPORTED_UI_LANGUAGES)[number];\n`,
);
writeFileSync(
  join(OUT, 'key-map.ts'),
  `${HEADER}/** Every NSH string id (\`scope.path\`) to its Electron key: a renderer key of
 * \`src/i18n/locales\`, \`menu:<English label>\` for \`menuLabel\`, or \`null\` where Electron lacks
 * it. */\nexport const KEY_MAP: Record<string, string | null> = {\n${Object.entries(keyMap)
   .map(([id, key]) => `  ${quote(id)}: ${key === null ? 'null' : quote(key)},\n`)
   .join('')}};\n`,
);
for (const [code, table] of Object.entries(tables))
  writeFileSync(join(OUT, `locales/${code}.json`), `${JSON.stringify(table, null, 2)}\n`);
const codes = Object.keys(tables);
const variable = (code) => code.replace('-', '');
writeFileSync(
  join(OUT, 'locales.ts'),
  `${HEADER}import type { UiLanguage } from './options';\n${codes
    .map((code) => `import ${variable(code)} from './locales/${code}.json?url';\n`)
    .join(
      '',
    )}\n/** The file of each language's strings by NSH id, but English and Simplified Chinese, which the\n * modules hold. */\nexport const LOCALE_FILES: Partial<Record<UiLanguage, string>> = {\n${codes
    .map((code) => `  ${quote(code)}: ${variable(code)},\n`)
    .join('')}};\n`,
);

const missing = strings.filter((entry) => !keyMap[entry.id] && entry.english.trim());
console.log(
  `${strings.length} strings in ${new Set(strings.map((s) => s.scope)).size} scopes; ${mapped} matched to Electron keys, ${missing.length} from i18n-overlay/, ${gaps.length} gaps.`,
);
if (process.argv.includes('--missing'))
  for (const entry of missing) console.log(`  ${entry.id}  ${JSON.stringify(entry.english)}`);
if (process.argv.includes('--review'))
  for (const { id, english } of strings) {
    const key = keyMap[id];
    if (key && !key.startsWith('menu:') && messages.en[key] !== english)
      console.log(
        `  ${id}  ${JSON.stringify(english)}  ->  ${key}  ${JSON.stringify(messages.en[key])}`,
      );
  }
if (process.argv.includes('--missing-json'))
  console.log(
    JSON.stringify(
      Object.fromEntries(missing.map((entry) => [entry.id, [entry.english, entry.chinese]])),
      null,
      1,
    ),
  );
if (process.argv.includes('--gaps'))
  for (const { code, id, english } of gaps)
    console.log(`  ${code}  ${id}  ${JSON.stringify(english)}`);
