import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  tokenize, lineAt, editDistance, characterErrorRate, parseJsonLoose, pickDefaultModel, normalizeForCompare,
} from '../app/lib.js';

test('tokenize keeps the text intact and marks words', () => {
  const s = 'धर्मक्षेत्रे कुरुक्षेत्रे ।\nसमवेता युयुत्सवः ॥१॥';
  const toks = tokenize(s);
  assert.equal(toks.map((t) => t.text).join(''), s);
  assert.deepEqual(toks.filter((t) => t.isWord).map((t) => t.text),
    ['धर्मक्षेत्रे', 'कुरुक्षेत्रे', 'समवेता', 'युयुत्सवः', '१']);
});

test('lineAt returns the line around an offset', () => {
  const s = 'first line\nसमवेता युयुत्सवः\nlast';
  assert.equal(lineAt(s, s.indexOf('युयुत्सवः')), 'समवेता युयुत्सवः');
  assert.equal(lineAt(s, 0), 'first line');
});

test('editDistance counts code point edits', () => {
  assert.equal(editDistance('', 'abc'), 3);
  assert.equal(editDistance('kitten', 'sitting'), 3);
  assert.equal(editDistance('धर्म', 'धम'), 2); // missing र and ्
});

test('characterErrorRate ignores spacing by default', () => {
  const r = characterErrorRate('धर्म क्षेत्रे', 'धर्मक्षेत्रे');
  assert.equal(r.cer, 0);
  const r2 = characterErrorRate('धर्म क्षेत्रे', 'धर्मक्षेत्रे', { ignoreSpaces: false });
  assert.ok(r2.cer > 0);
});

test('normalizeForCompare drops joiners and optional punctuation', () => {
  assert.equal(normalizeForCompare('क‍ष ।'), 'कष।');
  assert.equal(normalizeForCompare('क ष ।', { ignorePunctuation: true }), 'कष');
});

test('parseJsonLoose handles fenced and bare JSON', () => {
  assert.deepEqual(parseJsonLoose('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(parseJsonLoose('Here: {"a":{"b":2}} ok'), { a: { b: 2 } });
  assert.throws(() => parseJsonLoose('no json'));
});

test('pickDefaultModel prefers newest stable flash model', () => {
  const ids = ['gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-3.6-flash', 'gemini-3.8-flash-preview',
    'gemini-2.5-flash-image-preview', 'gemini-3.5-flash-lite'];
  assert.equal(pickDefaultModel(ids), 'gemini-3.6-flash');
  assert.equal(pickDefaultModel(['gemini-2.5-pro']), 'gemini-2.5-pro');
});
