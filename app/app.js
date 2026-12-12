import {
  SCRIPTS, LANGUAGES, tokenize, lineAt, ocrPrompt, explainPrompt, parseJsonLoose, pickDefaultModel,
} from './lib.js';

const Sanscript = window.Sanscript;
const API = 'https://generativelanguage.googleapis.com/v1beta';
const $ = (id) => document.getElementById(id);

// ---------- state, kept in localStorage so the app works offline ----------
const store = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set: (k, v) => localStorage.setItem(k, JSON.stringify(v)),
};
const state = {
  text: store.get('currentText', ''),          // always Unicode Devanagari
  title: store.get('currentTitle', ''),
  script: store.get('script', 'devanagari'),
  language: store.get('language', 'English'),
  provider: store.get('provider', 'gemini'),     // 'gemini' or 'ollama'
  key: store.get('apiKey', ''),
  model: store.get('model', ''),
  ollamaUrl: store.get('ollamaUrl', 'http://localhost:11434'),
  ollamaModel: store.get('ollamaModel', ''),
  imageData: null,                               // { mime, base64 }
  editing: false,
};

function setText(text) {
  state.text = text;
  store.set('currentText', text);
  renderText();
}
const show = (s) => (Sanscript ? Sanscript.t(s, 'devanagari', state.script) : s);
const roman = (s) => (Sanscript && state.script !== 'iast' ? Sanscript.t(s, 'devanagari', 'iast') : '');
const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function status(el, msg, isError = false) {
  el.textContent = msg;
  el.classList.toggle('error', isError);
}

// ---------- AI providers ----------
// ask(prompt, { image, json }) sends one request to the chosen provider and returns its text.
// onText(textSoFar) is called as text streams in (Ollama only); signal cancels the request.
async function ask(prompt, { image = null, json = false, signal, onText } = {}) {
  if (state.provider === 'ollama') return ollama(prompt, { image, json, signal, onText });
  const parts = image ? [{ inline_data: { mime_type: image.mime, data: image.base64 } }, { text: prompt }] : [{ text: prompt }];
  return gemini(parts, { json, signal });
}

const ollamaBase = () => state.ollamaUrl.replace(/\/+$/, '');
function ollamaNetworkError() {
  return new Error(
    `Could not reach Ollama at ${state.ollamaUrl}. Check that Ollama is running on this computer, ` +
    `that it allows this site (set OLLAMA_ORIGINS to include ${location.origin}, then restart Ollama), ` +
    'and that you allowed local network access if the browser asked.',
  );
}

async function ollama(prompt, { image, json, signal, onText }) {
  if (!state.ollamaModel) throw new Error('Choose an Ollama model in Settings first.');
  let res;
  try {
    res = await fetch(`${ollamaBase()}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: state.ollamaModel,
        messages: [{ role: 'user', content: prompt, ...(image ? { images: [image.base64] } : {}) }],
        stream: true,
        ...(json ? { format: 'json' } : {}),
        options: { temperature: 0 },
      }),
      signal,
    });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw ollamaNetworkError();
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data?.error || `Ollama request failed (${res.status})`);
  }
  // Ollama streams one JSON object per line; collect the text as it arrives.
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines) {
      if (!line.trim()) continue;
      const chunk = JSON.parse(line);
      if (chunk.error) throw new Error(chunk.error);
      text += chunk.message?.content || '';
      onText?.(text);
    }
  }
  if (!text) throw new Error('Ollama returned no text. Try again or choose another model.');
  return text;
}

async function loadOllamaModels() {
  let res;
  try { res = await fetch(`${ollamaBase()}/api/tags`); } catch { throw ollamaNetworkError(); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Ollama answered with an error (${res.status})`);
  return (data.models || []).map((m) => m.name);
}

async function gemini(parts, { json = false, signal } = {}) {
  if (!state.key) throw new Error('Add your Gemini API key in Settings first.');
  if (!state.model) throw new Error('Choose a model in Settings first.');
  const body = {
    contents: [{ role: 'user', parts }],
    generationConfig: { temperature: 0, ...(json ? { responseMimeType: 'application/json' } : {}) },
  };
  const res = await fetch(`${API}/models/${encodeURIComponent(state.model)}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': state.key },
    body: JSON.stringify(body),
    signal,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message || `Gemini request failed (${res.status})`);
  const text = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
  if (!text) throw new Error('The model returned no text. Try again or choose another model.');
  return text;
}

async function loadModels() {
  const res = await fetch(`${API}/models?pageSize=200`, { headers: { 'x-goog-api-key': state.key } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message || `Could not list models (${res.status})`);
  return (data.models || [])
    .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
    .map((m) => m.name.replace(/^models\//, ''))
    .filter((id) => id.startsWith('gemini'));
}

// ---------- image capture ----------
async function readImage(file, max) {
  // Downscale large photos to keep requests small; keep enough detail for small print.
  // Local models on a laptop CPU get a smaller image, which is much faster to process.
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const url = canvas.toDataURL('image/jpeg', 0.92);
  return { url, mime: 'image/jpeg', base64: url.split(',')[1] };
}

$('image-input').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const img = await readImage(file, 2400);
    state.imageFile = file;
    state.imageData = img;
    $('preview').src = img.url;
    $('preview').hidden = false;
    $('ocr-button').disabled = false;
    status($('ocr-status'), 'Image ready. Press "Read the page".');
  } catch (err) {
    status($('ocr-status'), `Could not open the image: ${err.message}`, true);
  }
});

// ---------- progress while a page is read ----------
const clock = (ms) => { const t = Math.floor(ms / 1000); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };
let ocrAbort = null;

$('ocr-button').addEventListener('click', async () => {
  if (!state.imageData) return;
  const local = state.provider === 'ollama';
  const started = Date.now();
  let lettersSoFar = 0;
  const update = () => {
    const elapsed = clock(Date.now() - started);
    let msg;
    if (lettersSoFar > 0) msg = `Writing the text… ${elapsed} · ${lettersSoFar} letters so far`;
    else if (local) msg = `Looking at the page… ${elapsed}. On a laptop without a graphics card this step can take several minutes before any text appears.`;
    else msg = `Reading the page… ${elapsed} (usually 10 to 30 seconds)`;
    status($('ocr-status'), msg);
  };
  ocrAbort = new AbortController();
  $('ocr-button').disabled = true;
  $('cancel-button').hidden = false;
  $('progress').hidden = false;
  update();
  const timer = setInterval(update, 1000);
  try {
    const image = local && state.imageFile ? await readImage(state.imageFile, 1280) : state.imageData;
    const text = await ask(ocrPrompt(), {
      image,
      signal: ocrAbort.signal,
      onText: (t) => { lettersSoFar = Array.from(t).length; renderPreview(t); update(); },
    });
    setText(text.replace(/^```\w*\n?|```$/g, '').trim());
    status($('ocr-status'), `Done in ${clock(Date.now() - started)}. Check the text against the page and correct it with Edit if needed.`);
  } catch (err) {
    if (err.name === 'AbortError') {
      renderText();
      status($('ocr-status'), 'Cancelled.');
    } else {
      status($('ocr-status'), err.message, true);
    }
  } finally {
    clearInterval(timer);
    ocrAbort = null;
    $('ocr-button').disabled = false;
    $('cancel-button').hidden = true;
    $('progress').hidden = true;
  }
});
$('cancel-button').addEventListener('click', () => ocrAbort?.abort());

// Show text as it streams in, without saving it yet.
function renderPreview(text) {
  $('text-view').textContent = text;
}

// ---------- text display ----------
function renderText() {
  const view = $('text-view');
  view.textContent = '';
  let offset = 0;
  for (const tok of tokenize(state.text)) {
    if (tok.isWord) {
      const span = document.createElement('span');
      span.className = 'word';
      span.tabIndex = 0;
      span.textContent = show(tok.text);
      span.dataset.word = tok.text;
      span.dataset.offset = String(offset);
      view.appendChild(span);
    } else {
      view.appendChild(document.createTextNode(show(tok.text)));
    }
    offset += tok.text.length;
  }
  $('text-edit').value = state.text;
  $('title-input').value = state.title;
}

function onWord(e) {
  const span = e.target.closest('.word');
  if (!span) return;
  document.querySelectorAll('.word.selected').forEach((w) => w.classList.remove('selected'));
  span.classList.add('selected');
  explainWord(span.dataset.word, lineAt(state.text, Number(span.dataset.offset)));
}
$('text-view').addEventListener('click', onWord);
$('text-view').addEventListener('keydown', (e) => { if (e.key === 'Enter') onWord(e); });

$('edit-button').addEventListener('click', () => {
  state.editing = !state.editing;
  if (!state.editing) setText($('text-edit').value);
  $('text-edit').hidden = !state.editing;
  $('text-view').hidden = state.editing;
  $('edit-button').textContent = state.editing ? 'Done' : 'Edit';
});

$('title-input').addEventListener('input', (e) => {
  state.title = e.target.value;
  store.set('currentTitle', state.title);
});

// ---------- word analysis ----------
async function explainWord(word, line) {
  const card = $('explain-card');
  const out = $('explain');
  card.hidden = false;
  out.innerHTML = `<p class="sanskrit">${escapeHtml(show(word))}<span class="roman">${escapeHtml(roman(word))}</span></p><p class="status">Analysing…</p>`;
  const started = Date.now();
  const tick = setInterval(() => {
    const st = out.querySelector('.status');
    if (st && !st.classList.contains('error')) st.textContent = `Analysing… ${clock(Date.now() - started)}`;
  }, 1000);
  try {
    const reply = await ask(explainPrompt(word, line, state.language), { json: true });
    const a = parseJsonLoose(reply);
    const rows = (a.parts || []).map((p) => `
      <tr>
        <td class="sanskrit">${escapeHtml(show(p.form))}<span class="roman">${escapeHtml(roman(p.form))}</span></td>
        <td class="sanskrit">${escapeHtml(show(p.stem))}<span class="roman">${escapeHtml(roman(p.stem))}</span></td>
        <td>${escapeHtml(p.grammar)}</td>
        <td>${escapeHtml(p.meaning)}</td>
      </tr>`).join('');
    out.innerHTML = `
      <p class="sanskrit">${escapeHtml(show(word))}<span class="roman">${escapeHtml(roman(word))}</span></p>
      ${a.split ? `<p>Split: <span class="sanskrit">${escapeHtml(show(a.split))}</span> <span class="roman">${escapeHtml(roman(a.split))}</span></p>` : ''}
      <table class="parts"><thead><tr><th>Word</th><th>Dictionary form</th><th>Grammar</th><th>Meaning</th></tr></thead><tbody>${rows}</tbody></table>
      ${a.lineTranslation ? `<p><strong>Line:</strong> ${escapeHtml(a.lineTranslation)}</p>` : ''}
      ${a.note ? `<p class="hint">Note: ${escapeHtml(a.note)}</p>` : ''}
      <p class="hint">AI analysis; it can be wrong.</p>`;
  } catch (err) {
    out.querySelector('.status').textContent = err.message;
    out.querySelector('.status').classList.add('error');
  } finally {
    clearInterval(tick);
  }
}

// ---------- read aloud (basic placeholder until a Sanskrit chant voice is added) ----------
$('speak-button').addEventListener('click', () => {
  if (!('speechSynthesis' in window)) return alertStatus('This browser cannot read aloud.');
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(state.text.replace(/[॥।]/g, ', '));
  const voices = speechSynthesis.getVoices();
  u.voice = voices.find((v) => v.lang === 'sa-IN') || voices.find((v) => v.lang === 'hi-IN') || null;
  u.lang = u.voice?.lang || 'hi-IN';
  u.rate = 0.8;
  speechSynthesis.speak(u);
});
function alertStatus(msg) { status($('ocr-status'), msg, true); }

// ---------- download ----------
$('download-button').addEventListener('click', () => {
  const blob = new Blob([show(state.text)], { type: 'text/plain;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${(state.title || 'sanskrit-text').replace(/[^\w\-]+/g, '_')}.txt`;
  a.click();
  URL.revokeObjectURL(a.href);
});

// ---------- library ----------
function renderLibrary() {
  const list = $('library-list');
  const items = store.get('library', []);
  list.innerHTML = items.length ? '' : '<li class="hint">Nothing saved yet.</li>';
  for (const item of items) {
    const li = document.createElement('li');
    li.innerHTML = `<button class="open">${escapeHtml(item.title || 'Untitled')}</button>
      <span class="row" style="margin:0"><span class="hint" style="margin:0">${new Date(item.saved).toLocaleDateString()}</span>
      <button class="button small delete">Delete</button></span>`;
    li.querySelector('.open').addEventListener('click', () => {
      state.title = item.title;
      store.set('currentTitle', item.title);
      setText(item.text);
      switchView('read');
    });
    li.querySelector('.delete').addEventListener('click', () => {
      store.set('library', store.get('library', []).filter((x) => x.id !== item.id));
      renderLibrary();
    });
    list.appendChild(li);
  }
}
$('save-button').addEventListener('click', () => {
  if (state.editing) $('edit-button').click();
  if (!state.text.trim()) return alertStatus('There is no text to save.');
  const items = store.get('library', []);
  const existing = items.find((x) => x.title && x.title === state.title);
  if (existing) Object.assign(existing, { text: state.text, saved: Date.now() });
  else items.unshift({ id: crypto.randomUUID(), title: state.title || 'Untitled', text: state.text, saved: Date.now() });
  store.set('library', items);
  status($('ocr-status'), 'Saved to the library on this device.');
});

// ---------- settings ----------
function fillSelect(select, options, value) {
  select.innerHTML = options.map((o) => `<option value="${escapeHtml(o.id ?? o)}">${escapeHtml(o.label ?? o)}</option>`).join('');
  select.value = value;
}
fillSelect($('script-select'), SCRIPTS, state.script);
fillSelect($('language-select'), LANGUAGES, state.language);
if (state.model) fillSelect($('model-select'), [state.model], state.model);
$('key-input').value = state.key;
$('ollama-url').value = state.ollamaUrl;
$('provider-select').value = state.provider;
if (state.ollamaModel) fillSelect($('ollama-model'), [state.ollamaModel], state.ollamaModel);
$('ollama-origin').textContent = location.origin;
function showProvider() {
  $('gemini-settings').hidden = state.provider !== 'gemini';
  $('ollama-settings').hidden = state.provider !== 'ollama';
}
showProvider();
$('provider-select').addEventListener('change', (e) => {
  state.provider = e.target.value;
  store.set('provider', state.provider);
  showProvider();
});
$('ollama-model').addEventListener('change', (e) => {
  state.ollamaModel = e.target.value;
  store.set('ollamaModel', state.ollamaModel);
});
$('ollama-connect').addEventListener('click', async () => {
  state.ollamaUrl = $('ollama-url').value.trim() || 'http://localhost:11434';
  store.set('ollamaUrl', state.ollamaUrl);
  status($('ollama-status'), 'Connecting…');
  try {
    const models = await loadOllamaModels();
    if (!models.length) throw new Error('Ollama is running but has no models. Run: ollama pull qwen3-vl:8b');
    if (!models.includes(state.ollamaModel)) {
      state.ollamaModel = models.find((m) => /vl|vision|gemma|llava|ocr/i.test(m)) || models[0];
    }
    store.set('ollamaModel', state.ollamaModel);
    fillSelect($('ollama-model'), models, state.ollamaModel);
    status($('ollama-status'), `Connected. ${models.length} models found; using ${state.ollamaModel}. Pick a vision model to read pages.`);
  } catch (err) {
    status($('ollama-status'), err.message, true);
  }
});

$('script-select').addEventListener('change', (e) => {
  state.script = e.target.value;
  store.set('script', state.script);
  renderText();
});
$('language-select').addEventListener('change', (e) => {
  state.language = e.target.value;
  store.set('language', state.language);
});
$('model-select').addEventListener('change', (e) => {
  state.model = e.target.value;
  store.set('model', state.model);
});
$('key-save').addEventListener('click', async () => {
  state.key = $('key-input').value.trim();
  store.set('apiKey', state.key);
  status($('key-status'), 'Checking the key…');
  try {
    const models = await loadModels();
    if (!models.length) throw new Error('No Gemini models are available for this key.');
    if (!models.includes(state.model)) state.model = pickDefaultModel(models);
    store.set('model', state.model);
    fillSelect($('model-select'), models, state.model);
    status($('key-status'), `Key works. ${models.length} models available; using ${state.model}.`);
  } catch (err) {
    status($('key-status'), err.message, true);
  }
});

// ---------- views ----------
function switchView(name) {
  document.querySelectorAll('.view').forEach((v) => { v.hidden = v.id !== `view-${name}`; });
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.view === name));
  if (name === 'library') renderLibrary();
}
document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => switchView(t.dataset.view)));

renderText();
if (state.provider === 'gemini' ? !state.key : !state.ollamaModel) switchView('settings');

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
