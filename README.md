# Split Receipt

Snap a photo of a restaurant receipt, tap the items you ate, and see exactly how much you owe,
including your fair share of service charge and tax. Or split the whole bill with friends.

- Works in the browser, on the device: photos are read with Tesseract.js and never uploaded.
- No account, no backend. Receipt history is stored on the device (IndexedDB).
- Installable (Add to Home Screen) and works offline after the first visit.

## Run locally

```bash
python3 -m http.server 3000
```

Open http://localhost:3000 (or `http://<laptop-ip>:3000` on a phone on the same Wi-Fi;
offline mode needs https or localhost).

## Tests (optional, needs Node)

```bash
node tests/calc.test.js
node tests/parse.test.js
```
