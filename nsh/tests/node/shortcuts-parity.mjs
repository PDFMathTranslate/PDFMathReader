import test from 'node:test';
import assert from 'node:assert/strict';
import {
  shortcutCatalog,
  normalizeShortcutAccelerator,
  validShortcutOverrides,
} from '../../../shared/commands/shortcuts.mjs';
import {
  catalog,
  normalizeShortcut,
  validShortcutOverrides as nshValid,
  electronBindings,
} from '../../src/settings/shortcut-catalog.ts';

test('NSH catalog matches Electron on darwin', () => {
  assert.deepEqual(catalog, shortcutCatalog('darwin'));
});

test('normalization and validation agree for representative inputs', () => {
  const inputs = [
    'Command+=',
    'Command+Plus',
    'Command+Shift+Plus',
    'PageUp',
    'Shift+Left',
    'Command+Control+F',
    'F5',
    'Command+Shift+[',
    'mod+shift+r',
    'Home',
    'Space',
    'Command+Delete',
  ];
  for (const input of inputs) {
    let electron;
    let nsh;
    try {
      electron = normalizeShortcutAccelerator('darwin', input);
    } catch {
      electron = null;
    }
    try {
      nsh = normalizeShortcut(input);
    } catch {
      nsh = null;
    }
    assert.equal(nsh, electron, input);
  }
});

test('override validation and migration match Electron semantics', () => {
  const overrides = {
    'force-retranslate': 'Command+Shift+R',
    'layout:vertical': 'Command+Shift+[',
    'layout:horizontal': 'Command+Shift+]',
  };
  assert.equal(nshValid(overrides), validShortcutOverrides('darwin', overrides));
  assert.deepEqual(
    electronBindings({ forceRetranslate: 'mod+shift+r', layoutVertical: 'mod+shift+[' }),
    { 'force-retranslate': 'Command+Shift+R', 'layout:vertical': 'Command+Shift+[' },
  );
});

test('a set Electron saved stays as it is, also when two actions exchange keys', () => {
  const exchanged = { search: 'Command+B', sidebar: 'Command+F', 'new-window': null };
  assert.equal(validShortcutOverrides('darwin', exchanged), true);
  assert.deepEqual(electronBindings(exchanged), exchanged);
});

test('refused bindings are dropped one by one', () => {
  const saved = { newTab: 'mod+shift+n', open: 7, find: 'mod+c', sidebar: 'Command+N', nope: 'F5' };
  assert.deepEqual(electronBindings(saved), { 'new-tab': 'Command+Shift+N' });
  for (const [id, key] of [
    ['search', 'Command+C'],
    ['search', 'A'],
    ['search', 'Command+N'],
    ['toggle-fullscreen', 'Command+Control+F'],
    ['search', 'Command+Control+F'],
    ['search', 'F5'],
    ['nope', 'F5'],
  ])
    assert.equal(nshValid({ [id]: key }), validShortcutOverrides('darwin', { [id]: key }), key);
});
