# kirakira

(Project folder is still "Split Receipt"; the app was renamed to **kirakira** on 2026-12-12, from Malaysian "boss, kira!" = the bill, please.)

A simple, free, mobile-first PWA. Snap a photo of a restaurant receipt, tap the items I ate, and see exactly how much I owe, including my fair share of service charge and tax.

## Tech rules

- Plain HTML, CSS and JavaScript only. No frameworks, no build tools, no npm dependencies required to run.
- No backend, no accounts, no paid APIs. Everything runs on the device.
- All UI text in English.
- Keep files small and readable: `index.html`, `styles.css`, `app.js`, plus separate modules only when a file gets large (e.g. `ocr.js`, `calc.js`, `db.js`).
- Local testing: `python3 -m http.server 3000`, then open `http://localhost:3000` on the laptop or `http://<laptop-ip>:3000` on a phone on the same Wi-Fi.

## UX principles

- Very simple: one main action per screen.
- No login, no onboarding, no settings screen.
- Big thumb-friendly buttons (touch targets at least 44px), main actions in the lower half of the screen.
- Minimal text; numbers large and clear.
- Autosave everything; no "Save" buttons.
- Accessibility: real `<button>`, `<input>` and `<label>` elements, good colour contrast.

## Screens

### 1. Snap
- One large "Snap Receipt" button in the centre.
- Small "Choose from gallery" link.
- Short list of past receipts below (name, date, my total).

### 2. Tap your items (default mode: my share only)
- List of items read from the receipt: name and price.
- Tap an item to mark it as mine; tap again to unmark.
- Each selected item shows a small "÷ [ ]" number input for items shared with others:
  - Default 1, no upper limit, numeric keyboard (`inputmode="numeric"`).
  - Empty or 0 counts as 1.
  - The price shown becomes my portion, with a small note like "6.00 ÷ 3 people".
- Long-press an item to edit its name and price. Provide a way to add and delete items.
- My total is shown large in a bottom bar and updates live.
- Small warning if the items don't add up to the receipt subtotal/total, so I can fix OCR mistakes.
- Small "+ Split with friends" link opens the friends mode.
- "Done" button goes to the result screen.

### 3. Result
- My total in large text.
- Short breakdown: my items (with ÷ notes), service + tax, rounding.
- "Share to WhatsApp" button: use the Web Share API, falling back to a `https://wa.me/?text=` link.
- "New receipt" link back to screen 1.

### Optional: Split with friends
- Separate from the number-split mode on screen 2; the two modes do not share split data.
- Add people by name (quick chips plus an add button).
- Select a person, then tap items to assign them. An item tapped by several people is split equally among them.
- Show each person's total at the bottom, live.
- Warn if any item has no owner.
- Share all totals to WhatsApp as formatted text.

## Calculation rules

- Detect subtotal, service charge, SST/tax, discount, rounding and total lines from the receipt.
- Never hardcode tax or service rates; use what the receipt says.
- Distribute service charge, tax and discount proportionally to each person's share of the item subtotal.
- Round final amounts to the nearest 5 sen (Malaysian cash rounding).
- In friends mode, put any leftover rounding difference on one person so the totals match the receipt total.
- Currency: RM, 2 decimals.
- Keep all calculation logic in pure functions (e.g. in `calc.js`) so it is easy to test.

## Photo and OCR

- Use `<input type="file" accept="image/*" capture="environment">`. Do NOT use getUserMedia. This works on laptop (file picker) and phone (camera), even over plain http on the local network.
- Run OCR in the browser with Tesseract.js so photos never leave the device. Show a simple progress state while reading.
- Parse lines like `Nasi Lemak Ayam   12.90` and `2 x Teh Tarik  7.00` into name, quantity and price.
- Sample receipt photos for testing live in `test-receipts/`.

## Data and offline

- Save receipt history in IndexedDB on the device.
- Web app manifest and service worker so the app can be installed to the home screen and works offline after the first load. Cache the Tesseract files too.
- Deploy to GitHub Pages (free HTTPS).

## Build phases

Build one phase at a time. After each phase, stop, tell me how to test it, and wait for my go-ahead.

1. Screens 2 and 3 with manually entered items, the ÷ split, and all calculations working.
2. Screen 1, photo upload, Tesseract OCR and receipt parsing.
3. Split with friends mode.
4. Receipt history, PWA manifest, service worker, and deploy to GitHub Pages.

## Progress

Update this section at the end of each phase.

- Current phase: All 4 phases done. Live on GitHub Pages since 2026-12-12: https://noraqilahzamri.github.io/kirakira/ (repo github.com/noraqilahzamri/kirakira, branch main, root). To update the live app: commit, then `git push` (HTTPS with a personal access token), and bump `VERSION` in sw.js when app files change.
  - Real-photo results (in-app, 2026-12-11): Kimchi, Oriental Kopi, Le Shrimp all exact (every item + charge, no warning, clean names). StoreHub (bent, low-res WhatsApp photo): all charges exact (102.00 / 10.20 / 6.12 / −0.02 / 118.30); all 6 items found; Yuzu read as 16.00 (printed 15.00), and Take Away's price row (printed over a dotted line, unreadable in every reading) comes in with no price → "Add price" label; warning shown.
  - Third reading ("Trying harder (straightening)", `{ deep: true }` in ocr.js): only when readings 1–2 don't add up. `straighten()` finds the text slant in 8 horizontal bands (projection profile, ±15°) and shifts columns so lines are level (handles bent paper); `cropToText()` cuts away hands/table; enlarged to 1500px wide (max 4200 tall); adaptive `threshold()` (local mean × 0.8). app.js chains the passes with `mergeReadings`; when no reading adds up, `addMissedItems` adds items another reading found if the sum stays ≤ subtotal.
  - Parser (Dec 2026): tax/service lines after the total are ignored if already read (SST Summary), a "tax" > 30% of the subtotal is ignored, "Exe Tax" counts as subtotal, rounding sign inferred from the total, right-margin specks stripped, misread "(P)" tags ("Lop)"), "$2 1 E3." quantities, and "BG" for a misread code when most items have codes.
- Notes:
  - Theme (2026-12-12): warm beige/peach. Cream page `#fdf8f2`, peach fills `#f6c89a` with dark brown text `#4a2508`, burnt orange `#b5530f` for links/ticks/borders (≥ 4.5:1 on cream). Colours live in the `:root` variables in styles.css, plus theme-color in index.html and the manifest; icons/*.png were recoloured with PIL.
  - Name: shown as "kirakira" (lowercase) with no tagline. The manifest name "kirakira – jom kira bil" is Malay slang on purpose (the only non-English text; the rest of the UI stays English) Storage keys (`splitReceipt.*`), the IndexedDB name (`split-receipt`) and cache names keep the old name on purpose so saved data is not lost.
  - Files: `index.html`, `styles.css`, `app.js` (UI + navigation, exposes `window.App` for other modules), `friends.js` (Split with friends screen), `calc.js` (pure calculations, money in sen), `parse.js` (pure OCR-text parser), `ocr.js` (Tesseract.js wrapper), `tests/*.test.js` (run with `node tests/calc.test.js` and `node tests/parse.test.js`; optional, Node is not needed to run the app).
  - Screens: snap → (reading) → items → result, and items → friends, using history.pushState so the phone back button works. Reloading on items/result/friends stays there. app.js starts on DOMContentLoaded so friends.js can register its `App.onShow('friends', …)` hook first.
  - Tesseract.js 7.0.0 is loaded lazily from jsDelivr the first time a photo is read (needs internet once; the browser caches it). Phase 4: cache these files in the service worker (or vendor them) for offline use.
  - OCR: photo is greyscaled and resized (enlarged to at least 1800px on the long side for small/WhatsApp photos, shrunk to max 2400px), then read with PSM 6 (single block) and preserve_interword_spaces.
  - Two readings: app.js reads the photo once; if `ReceiptParser.scoreParse` says it doesn't add up, it reads again with `{ flatten: true }` (shadow lifting: divide by a blurred copy, only where the paper is fairly bright, gain capped — `FLAT = { minLight: 140, maxGain: 1.35 }` in ocr.js, tuned on test-receipts; stronger settings wrecked the good photos) and combines them with `mergeReadings` (items from the reading whose items match the subtotal, charges from the one whose charges match the total, when both agree on the subtotal). "Scanned text" then shows both readings.
  - HEIC photos (iPhone, often named .JPG) can't be opened by Chrome/Android: `ocr.js` detects them and converts with heic-to 1.6.7 (lazy-loaded from jsDelivr). heic2any was too old for current iPhone HEICs.
  - Parser handles: "2 x Item", "Item x2", qty/unit-price columns, qty + menu-code prefixes ("1 256A.", "G8.", "C2 ", "£3."), OCR specks before/after lines, trailing tax codes, O/l mix-ups in prices, RM prefixes, negative/bracket amounts, multi-line items (StoreHub: bulleted name line + options + "15.00 1 0.00 15.00" numbers row), "SubTota"/"SUBTTL"/"Total Sales (Exc. Tax)" as subtotal, "SVC CHG" as service, amounts with a dropped last digit on charge lines ("192.2"), "name PRICE QTY RM AMOUNT" columns (amount used if readable, else price × qty; price 0.00 option lines like "L Beef" skipped), item codes like "BV001"/"89"/"G8.", up to 3 specks after a price, "…Charge(10%)" as service, total taken from the VISA/cash line when the grand total is unreadable but the amount adds up, an unreadable line worth about the item sum as subtotal, and "Total … Grand Total". Nothing priced after the subtotal/total becomes an item; a "total" below the subtotal is dropped.
  - Receipt name = the "… Sdn Bhd / S/B" company line (cleaned), else the first clean header line. Mostly-CAPS names are converted to Title Case.
  - Real-receipt tests: OCR text from `test-receipts/` photos is saved in `tests/fixtures/*.txt` and checked in `tests/parse.test.js`. To add one: read the photo in the app, copy "Scanned text" into a new fixture, and write the expected items/totals.
  - The raw OCR text is kept on the receipt (`ocrText`) and shown under "Scanned text" on screen 2 to help fix mistakes.
  - Current receipt autosaves to localStorage (`splitReceipt.current.v1`); a new photo replaces it. Snap screen shows it as "Last receipt". Full IndexedDB history is phase 4.
  - Item price = line total as printed; qty is shown as "2 × name". Proportion base = receipt subtotal when given, else the sum of items.
  - Long-press (or right-click on a laptop) opens the item editor. "Type items instead" on screen 1 starts an empty receipt; "Load a sample receipt" appears when the list is empty.
  - `test-receipts/`: Kimchi/Nstory (IMG_4724, HEIC, shadow over the prices — the plain water case), Oriental Kopi (IMG_9559, HEIC, good), Le Shrimp (IMG_9973, HEIC, good), StoreHub (dbfc2658, low-res WhatsApp photo, tilted: items OK, totals block unreadable).
  - Friends mode (phase 3): data lives in `state.friends = { people: [{id, name, color}], assign: {itemId: [personId]}, active }`, separate from `state.mine` (÷ mode). Deleting an item or person cleans up assignments. Recently used names are remembered in localStorage (`splitReceipt.names.v1`) as quick-add chips, plus "Me". Each remembered name chip has an × that removes it from that list for good (`forgetName`); "Me" is always offered and has no ×. Suggestion chips are soft beige pills (no dashed border).
  - `Calc.computeFriendsSplit`: items split equally among their people; service/tax/discount proportional; each person rounded to 5 sen. The leftover goes to the person paying the most, but only when every item has an owner, the receipt has a total, the receipt adds up (no `checkReceipt` warnings) and the gap is small (≤ 3 sen × people + 5). Otherwise the gap stays visible ("Together RM x · receipt RM y").
  - Friends share text uses WhatsApp *bold* for names, lists each person's items (÷n for shared), service + tax, discount and rounding, then the total; asks before sharing if some items have no owner.
  - Phase 4 – history: `db.js` (IndexedDB "split-receipt" / "receipts", keyPath id). Each state has an `id`; `save()` writes localStorage at once and the history ~400 ms later (only receipts with items), with myTotalSen and peopleCount for the list. Snap screen lists up to 20, newest first: tap to open, bin button to delete (confirm). Receipt name is editable on screen 2.
  - Phase 4 – PWA: `manifest.webmanifest` + `icons/` (made with PIL; maskable + apple-touch). `sw.js`: app files network-first (APP_CACHE, bump VERSION when the file list changes), jsDelivr cache-first (versioned URLs; opaque responses kept too). Registered only in a secure context (https or localhost) — on http://<laptop-ip> the app works but not offline.
  - Phase 4 – offline OCR: ocr.js fetches worker.min.js and the tesseract-core (simd-)lstm .wasm.js from the page (so sw.js caches them) and passes them as blob URLs (`workerBlobURL: false`, corePath blob + "#core.js" because Tesseract only treats paths ending in "js" as files). English data is written into Tesseract's own IndexedDB cache ("keyval-store"/"keyval", key "./eng.traineddata") and read with `cacheMethod: 'readOnly'` (passing `{code, data}` langs does not work in v7). `OCR.prefetch()` runs 3 s after the service worker is ready and also caches heic-to. Verified in headless Chrome: after one online visit, a HEIC receipt was read with all external hosts blocked; Chrome reports no installability errors. The Claude preview browser cannot run service workers, so test offline in real Chrome/Safari.
  - Git: repo on `main`. `test-receipts/` photos are gitignored (personal data); fixtures have card numbers and a cashier name masked.
  - Din Tai Fung (IMG_0078, HEIC, held at a slant over an escalator; fixture `dtf-*.txt`, staff no. masked): first reading now exact (6 prices, subtotal 124.04, SST 7.44, rounding 0.02, total 131.50). Parser added for it: "RM1 41"/"M131 50" (point read as space) and "RM3160" (point lost) fixed in `cleanLine`, "™" → "*", up to 5 specks after an RM price, a quantity column between name and price (`quantityColumn`, needs 3+ spaces each side), date lines skipped, and `fillUnlabelled`: when the labels under the subtotal are unreadable, the largest amount is the total, ≤ 9 sen is rounding (value taken from the total), ~10% service, else tax — used only if it all adds up. `fixWords` corrects 5+ letter misreads against `MENU_WORDS` (edit distance 1, or 2 for 6+ letters, must share first/last 3 letters, exactly one match) — "Anrimp" → "Shrimp"; short words are never touched. Item names on this receipt are still partly garbled (Tesseract limit).
  - Straightening the whole photo before the *first* reading was tried and dropped (2026-12-12): names got better but prices/totals got worse on all 5 test receipts. Instead, after readings 1–3, app.js always runs one more reading with `{ level: true }` ("Tidying item names", ~1–3 s): `levelPrepare` in ocr.js rotates the photo by `tiltAngle` (projection profile of ink on paper, ±20°) with a white fill and crops with `cropToText`. `ReceiptParser.betterNames(items, levelItems)` takes a name from it only when the price occurs once in both lists and its `nameScore` isn't lower by more than 1 (menu words +6, real-looking words +length, codes/stray digits/odd symbols −3, loose letters −1, ALL-CAPS fragment in a mixed-case name −1). Prices, quantities and totals never come from it. Fixtures `*-level.txt` hold this reading for each test receipt. Result: DTF "XLB Chic*10", "Shrimp Chic FR*S", "Drink Water"; Kimchi "Set8"; no name got worse.
  - Items without a readable price: a bulleted name ("*(P) …") with no price row before the subtotal/total is kept with priceSen 0. Screen 2 shows a yellow "Add price" label, and tapping the item opens the editor (empty price field) instead of selecting it. The price is never guessed from subtotal − items (that would hide other misreads).
