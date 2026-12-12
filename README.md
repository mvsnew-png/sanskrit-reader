# Sanskrit Reader

Read Sanskrit from a photo of a printed page: get Unicode text, show it in any Indic script, and tap a word for its sandhi split, grammar and meaning.

This is the phase 0 prototype from the planning brief. It is a progressive web app with no server: it runs in the browser, installs on a phone or desktop, and keeps saved texts offline.

## What works now

- Take a photo or upload an image of a printed page, then read it into Devanagari with Google's Gemini API, or with a local model through Ollama.
- Show the text in Devanagari, IAST, Harvard-Kyoto, SLP1, ITRANS, Telugu, Kannada, Malayalam, Grantha, Sharada, Bengali, Gujarati or Odia.
- Tap any word to see its split, dictionary form, grammar, meaning and a translation of the line, in the language you choose.
- Correct reading mistakes with Edit, save texts to a library on the device, download as .txt.
- Basic read-aloud using the device's Hindi voice (a placeholder until a Sanskrit chant voice is added).

## Run it

1. Get a free Gemini API key at https://aistudio.google.com/apikey
2. Start a local server: `npm start`, then open http://localhost:8080
3. In Settings, paste the key and press "Save and load models".

To put it online for your phone, enable GitHub Pages for this repository with the `app/` folder as the site (see "Publish" below).

## Use Ollama instead of Gemini (free, on your computer)

The app can send pages to [Ollama](https://ollama.com) running on the same computer instead of Gemini. Nothing leaves your machine, and there is no API key. It does not work from a phone, and it is slower.

1. Install Ollama, then a vision model: `ollama pull qwen3-vl:8b` (about 6 GB; use `qwen3-vl:4b` on a smaller machine).
2. Allow the app's website to talk to Ollama, then restart Ollama:
   - Windows: in System Properties > Environment Variables, add a user variable `OLLAMA_ORIGINS` with the value `https://mvsnew-png.github.io`, then quit Ollama from the tray and start it again.
   - macOS: `launchctl setenv OLLAMA_ORIGINS "https://mvsnew-png.github.io"`, then restart the Ollama app.
   - Linux: `OLLAMA_ORIGINS=https://mvsnew-png.github.io ollama serve`
3. In the app, open Settings, choose "Ollama", press "Connect and load models", and pick the vision model.
4. If the browser asks whether the site may access devices on your local network, allow it.

Local models are less accurate on Sanskrit than the best hosted models; measure them with the accuracy tool below.

## Measure accuracy

Put test pages in a folder as pairs: `NAME.ref.txt` (correct text, e.g. copied from GRETIL) and `NAME.ocr.txt` (what the app read). Then:

```
node tools/cer.mjs --dir test-pages/
```

It prints the letter error per page and overall. The phase 0 target is under 2% on 20 pages.

## Tests

```
npm test
```

## Publish

The `.github/workflows/pages.yml` workflow publishes `app/` to GitHub Pages on every push to `main`. In the repository's Settings > Pages, set Source to "GitHub Actions". GitHub Pages on a private repository needs a paid GitHub plan; otherwise make the repository public or host `app/` on another free static host.

## Credits

- Transliteration: [Sanscript](https://github.com/indic-transliteration/sanscript.js) (MIT), vendored in `app/vendor/`.
