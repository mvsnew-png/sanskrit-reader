// Pure helpers shared by the browser app and the Node tools/tests.
// Keep this file free of DOM and network code so it can be tested in Node.

/** Scripts the reader can display. `id` is the Sanscript scheme name. */
export const SCRIPTS = [
  { id: 'devanagari', label: 'Devanagari' },
  { id: 'iast', label: 'IAST (Roman)' },
  { id: 'hk', label: 'Harvard-Kyoto' },
  { id: 'slp1', label: 'SLP1' },
  { id: 'itrans', label: 'ITRANS' },
  { id: 'telugu', label: 'Telugu' },
  { id: 'kannada', label: 'Kannada' },
  { id: 'malayalam', label: 'Malayalam' },
  { id: 'grantha', label: 'Grantha' },
  { id: 'sharada', label: 'Sharada' },
  { id: 'bengali', label: 'Bengali' },
  { id: 'gujarati', label: 'Gujarati' },
  { id: 'oriya', label: 'Odia' },
];

/** Languages offered for meanings and translations. */
export const LANGUAGES = [
  'English', 'Hindi', 'Telugu', 'Kannada', 'Tamil', 'Malayalam',
  'Marathi', 'Bengali', 'Gujarati', 'Odia', 'Punjabi', 'Nepali',
  'French', 'German', 'Spanish',
];

// Characters that separate words: whitespace, dandas, ASCII punctuation, digits markers.
const SEPARATOR = /[\s।॥.,;:!?"'()\[\]{}|\-–—]/u;

/**
 * Split text into tokens, keeping separators, so the text can be rebuilt exactly.
 * @returns {{text: string, isWord: boolean}[]}
 */
export function tokenize(text) {
  const tokens = [];
  let current = '';
  let currentIsWord = null;
  for (const ch of text) {
    const isWord = !SEPARATOR.test(ch);
    if (currentIsWord === null || isWord === currentIsWord) {
      current += ch;
    } else {
      tokens.push({ text: current, isWord: currentIsWord });
      current = ch;
    }
    currentIsWord = isWord;
  }
  if (current) tokens.push({ text: current, isWord: currentIsWord });
  return tokens;
}

/** Return the line of `text` that contains character offset `offset`. */
export function lineAt(text, offset) {
  const start = text.lastIndexOf('\n', offset - 1) + 1;
  const end = text.indexOf('\n', offset);
  return text.slice(start, end === -1 ? text.length : end).trim();
}

/**
 * Normalise text before comparing OCR output with a reference.
 * Unicode NFC always; optionally drop whitespace and punctuation (dandas, digits kept).
 */
export function normalizeForCompare(text, { ignoreSpaces = true, ignorePunctuation = false } = {}) {
  let s = text.normalize('NFC').replace(/‌|‍/g, ''); // drop ZWJ / ZWNJ
  if (ignorePunctuation) s = s.replace(/[।॥.,;:!?"'()\[\]{}|\-–—]/gu, '');
  s = ignoreSpaces ? s.replace(/\s+/gu, '') : s.replace(/\s+/gu, ' ').trim();
  return s;
}

/** Levenshtein edit distance over Unicode code points. */
export function editDistance(a, b) {
  const x = Array.from(a);
  const y = Array.from(b);
  if (x.length === 0) return y.length;
  if (y.length === 0) return x.length;
  let prev = Array.from({ length: y.length + 1 }, (_, j) => j);
  let curr = new Array(y.length + 1);
  for (let i = 1; i <= x.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= y.length; j++) {
      const cost = x[i - 1] === y[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[y.length];
}

/**
 * Character (letter) error rate of `hypothesis` against `reference`.
 * @returns {{cer: number, errors: number, length: number}}
 */
export function characterErrorRate(reference, hypothesis, options) {
  const ref = normalizeForCompare(reference, options);
  const hyp = normalizeForCompare(hypothesis, options);
  const length = Array.from(ref).length;
  const errors = editDistance(ref, hyp);
  return { cer: length === 0 ? (errors === 0 ? 0 : 1) : errors / length, errors, length };
}

/** Prompt that asks a vision model to transcribe a page into Unicode Devanagari. */
export function ocrPrompt() {
  return [
    'You are an expert reader of Sanskrit in every Indic script.',
    'Transcribe all Sanskrit text in this image exactly, as Unicode Devanagari.',
    'If the page is in another script (Telugu, Kannada, Malayalam, Grantha, Sharada, Bengali or other), transliterate it letter by letter into Devanagari.',
    'Rules:',
    '- Keep the original line breaks; put a blank line between verses or paragraphs.',
    '- Keep dandas (। ॥), avagraha (ऽ), verse numbers and Vedic accent marks exactly as printed.',
    '- Do not correct, modernise, split sandhi, translate or add anything.',
    '- If a letter is unreadable, write [?] in its place.',
    '- Skip page headers, footers and page numbers unless they are part of the text.',
    'Output only the transcription, with no commentary and no code fences.',
  ].join('\n');
}

/** Prompt that asks a language model to analyse one word in its line. */
export function explainPrompt(word, line, language) {
  return [
    'You are a careful Sanskrit grammarian.',
    `Analyse the Sanskrit word "${word}" as it is used in this line: "${line}".`,
    'Split sandhi and compounds where present, and give each resulting word.',
    `Write meanings and the translation in ${language}. Write Sanskrit forms in Devanagari.`,
    'If you are unsure, say so in the "note" field instead of guessing.',
    'Reply with JSON only, in exactly this shape:',
    '{"split": "the word with sandhi split, in Devanagari, parts joined by +",',
    ' "parts": [{"form": "Devanagari", "stem": "Devanagari dictionary form", "grammar": "e.g. noun, masculine, nominative singular", "meaning": "short meaning"}],',
    ' "lineTranslation": "translation of the whole line",',
    ' "note": "uncertainty or empty string"}',
  ].join('\n');
}

/** Parse JSON that a model may have wrapped in code fences or extra text. */
export function parseJsonLoose(text) {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1] : text;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('No JSON object found in the reply');
  return JSON.parse(body.slice(start, end + 1));
}

/** Choose a sensible default model from the list the Gemini API returns. */
export function pickDefaultModel(modelIds) {
  const usable = modelIds.filter(
    (id) => /flash/.test(id) && !/(image|tts|audio|live|lite|thinking|exp|embedding)/.test(id),
  );
  const pool = usable.length ? usable : modelIds;
  const version = (id) => {
    const m = id.match(/gemini-(\d+(?:\.\d+)?)/);
    return m ? parseFloat(m[1]) : 0;
  };
  const stable = (id) => (/preview/.test(id) ? 0 : 1);
  return [...pool].sort((a, b) => stable(b) - stable(a) || version(b) - version(a))[0] || '';
}
