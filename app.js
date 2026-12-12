/* kirakira – UI for screens 2 (Tap your items) and 3 (Result). */
(function () {
  'use strict';

  var C = window.Calc;
  var STORE_KEY = 'splitReceipt.current.v1';
  var LONG_PRESS_MS = 500;

  var $ = function (id) { return document.getElementById(id); };
  var has = function (obj, key) { return Object.prototype.hasOwnProperty.call(obj, key); };

  // ---------- State (autosaved) ----------

  function newState() {
    return {
      id: uid(),                                      // key in the history (IndexedDB)
      receipt: { name: '', createdAt: Date.now(), items: [], charges: {}, ocrText: '' },
      mine: {},                                       // my-share mode: { itemId: "÷ value" }
      friends: { people: [], assign: {}, active: null } // friends mode, kept separate
    };
  }

  function load() {
    try {
      var s = JSON.parse(localStorage.getItem(STORE_KEY));
      if (s && s.receipt && Array.isArray(s.receipt.items)) {
        s.receipt.charges = s.receipt.charges || {};
        s.mine = s.mine || {};
        s.friends = s.friends || { people: [], assign: {}, active: null };
        if (!s.id) {
          s.id = uid();
          localStorage.setItem(STORE_KEY, JSON.stringify(s)); // keep the id, or every reload adds a copy
        }
        return s;
      }
    } catch (e) { /* ignore corrupt data */ }
    return null;
  }

  // Autosave: the open receipt goes to localStorage at once, and into the history
  // (IndexedDB) shortly after, once it has items.
  var historyTimer = null;

  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { /* storage full or blocked */ }
    clearTimeout(historyTimer);
    historyTimer = setTimeout(saveHistory, 400);
  }

  function historyRecord(s) {
    var rec = JSON.parse(JSON.stringify(s));
    rec.updatedAt = Date.now();
    rec.myTotalSen = C.computeMyShare(s.receipt, s.mine).totalSen;
    rec.peopleCount = s.friends.people.length;
    return rec;
  }

  function saveHistory() {
    clearTimeout(historyTimer);
    historyTimer = null;
    if (!window.ReceiptDB || !state.receipt.items.length) return Promise.resolve();
    return window.ReceiptDB.put(historyRecord(state)).catch(function (e) { console.warn('History not saved', e); });
  }

  // Don't lose the last change when the app is closed or sent to the background.
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden' && historyTimer) saveHistory();
  });

  var state = load() || newState();

  function uid() {
    return 'i' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function findItem(id) {
    return state.receipt.items.find(function (it) { return it.id === id; });
  }

  function displayName(item) {
    return (item.qty > 1 ? item.qty + ' × ' : '') + item.name;
  }

  function compute() {
    return C.computeMyShare(state.receipt, state.mine);
  }

  // ---------- Screen 2: items ----------

  function renderItems() {
    var list = $('item-list');
    list.textContent = '';
    state.receipt.items.forEach(function (item) { list.appendChild(itemEl(item)); });
    $('empty').hidden = state.receipt.items.length > 0;
    updateSummary();
  }

  function itemEl(item) {
    var selected = has(state.mine, item.id);
    var li = document.createElement('li');
    li.className = 'item' + (selected ? ' selected' : '');

    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'item-main';
    btn.setAttribute('aria-pressed', String(selected));
    btn.innerHTML = '<span class="check" aria-hidden="true"></span><span class="name"></span><span class="price"></span>';
    btn.querySelector('.name').textContent = displayName(item);
    attachPress(btn, item.id);
    li.appendChild(btn);

    if (selected) {
      var row = document.createElement('div');
      row.className = 'split';
      var inputId = 'div-' + item.id;
      row.innerHTML = '<label for="' + inputId + '">÷</label>' +
        '<input id="' + inputId + '" type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="off" placeholder="1">' +
        '<span class="note"></span>';
      var input = row.querySelector('input');
      input.value = state.mine[item.id];
      input.setAttribute('aria-label', 'Number of people sharing ' + item.name);
      input.addEventListener('input', function () {
        var clean = input.value.replace(/\D/g, '');
        if (clean !== input.value) input.value = clean;
        state.mine[item.id] = clean;
        save();
        updateItemRow(li, item);
        updateSummary();
      });
      li.appendChild(row);
    }

    updateItemRow(li, item);
    return li;
  }

  function updateItemRow(li, item) {
    var price = li.querySelector('.price');
    price.classList.toggle('needs-price', !item.priceSen);
    if (!item.priceSen) { price.textContent = 'Add price'; return; } // price unreadable in the photo
    if (!has(state.mine, item.id)) {
      price.textContent = C.formatAmount(item.priceSen);
      return;
    }
    var d = C.divisor(state.mine[item.id]);
    price.textContent = C.formatAmount(Math.round(item.priceSen / d));
    li.querySelector('.note').textContent =
      d > 1 ? C.formatAmount(item.priceSen) + ' ÷ ' + d + ' people' : '';
  }

  function toggle(id) {
    if (has(state.mine, id)) delete state.mine[id];
    else state.mine[id] = '1';
    save();
    renderItems();
  }

  // Tap toggles; long-press (or right-click) opens the editor.
  function attachPress(btn, id) {
    var timer = null, fired = false, x = 0, y = 0;
    function cancel() { clearTimeout(timer); timer = null; }

    btn.addEventListener('pointerdown', function (e) {
      if (e.button) return;
      fired = false; x = e.clientX; y = e.clientY;
      cancel();
      timer = setTimeout(function () {
        timer = null; fired = true;
        if (navigator.vibrate) navigator.vibrate(15);
        openEditor(id);
      }, LONG_PRESS_MS);
    });
    btn.addEventListener('pointermove', function (e) {
      if (timer && (Math.abs(e.clientX - x) > 10 || Math.abs(e.clientY - y) > 10)) cancel();
    });
    btn.addEventListener('pointerup', cancel);
    btn.addEventListener('pointerleave', cancel);
    btn.addEventListener('pointercancel', cancel);
    btn.addEventListener('contextmenu', function (e) {
      e.preventDefault();
      if (fired) return;
      cancel(); fired = true;
      openEditor(id);
    });
    btn.addEventListener('click', function () {
      if (fired) { fired = false; return; }
      var item = state.receipt.items.find(function (it) { return it.id === id; });
      if (item && !item.priceSen) { openEditor(id); return; } // fill in the missing price first
      toggle(id);
    });
  }

  function updateSummary() {
    $('my-total').textContent = C.formatRM(compute().totalSen);
    var warnings = C.checkReceipt(state.receipt);
    var w = $('warning');
    var text = '';
    if (warnings.length) text = '⚠ ' + warnings.join(' ') + ' Check the items or totals.';
    else if (state.receipt.ocrText && !state.receipt.items.length) {
      text = '⚠ No items found in the photo. Add them with “+ Add item”, or go back and try a clearer photo.';
    }
    w.hidden = !text;
    w.textContent = text;
  }

  function renderName() {
    $('receipt-name').value = state.receipt.name || '';
  }

  $('receipt-name').addEventListener('input', function () {
    state.receipt.name = $('receipt-name').value.slice(0, 40);
    save();
  });

  function renderScanned() {
    var t = state.receipt.ocrText || '';
    $('scanned').hidden = !t;
    $('scanned-text').textContent = t;
  }

  // ---------- Receipt totals ----------

  function renderCharges() {
    var inputs = document.querySelectorAll('[data-charge]');
    var anySet = false;
    inputs.forEach(function (input) {
      var v = state.receipt.charges[input.dataset.charge];
      input.value = typeof v === 'number' ? C.formatAmount(v) : '';
      if (typeof v === 'number') anySet = true;
    });
    if (!anySet) $('totals').open = true;
  }

  document.querySelectorAll('[data-charge]').forEach(function (input) {
    input.addEventListener('input', function () {
      state.receipt.charges[input.dataset.charge] = C.toSen(input.value);
      save();
      updateSummary();
    });
    input.addEventListener('blur', function () {
      var v = state.receipt.charges[input.dataset.charge];
      input.value = typeof v === 'number' ? C.formatAmount(v) : '';
    });
  });

  // Phone number pads have no minus key, so rounding gets a ± button.
  $('rounding-sign').addEventListener('click', function () {
    var input = document.querySelector('[data-charge="rounding"]');
    var v = input.value.trim();
    input.value = v.charAt(0) === '-' ? v.slice(1) : '-' + v;
    state.receipt.charges.rounding = C.toSen(input.value);
    save();
    updateSummary();
    if (state.receipt.charges.rounding === null) input.focus();
  });

  // ---------- Item editor ----------

  var editingId = null;
  var editor = $('editor');

  function openEditor(id) {
    var item = id ? findItem(id) : null;
    editingId = item ? item.id : null;
    $('editor-title').textContent = item ? 'Edit item' : 'Add item';
    $('ed-name').value = item ? item.name : '';
    $('ed-qty').value = item && item.qty > 1 ? item.qty : '';
    $('ed-price').value = item && item.priceSen ? C.formatAmount(item.priceSen) : '';
    $('ed-delete').hidden = !item;
    editor.showModal();
    if (!item) $('ed-name').focus();
  }

  $('editor-form').addEventListener('submit', function (e) {
    var priceSen = C.toSen($('ed-price').value);
    if (priceSen === null) {
      e.preventDefault();
      $('ed-price').focus();
      return;
    }
    var name = $('ed-name').value.trim() || 'Item';
    var qty = parseInt($('ed-qty').value, 10) || 1;
    var item = editingId ? findItem(editingId) : null;
    if (item) {
      item.name = name; item.qty = qty; item.priceSen = priceSen;
    } else {
      state.receipt.items.push({ id: uid(), name: name, qty: qty, priceSen: priceSen });
    }
    save();
    renderItems();
  });

  $('ed-cancel').addEventListener('click', function () { editor.close(); });

  $('ed-delete').addEventListener('click', function () {
    if (editingId) {
      state.receipt.items = state.receipt.items.filter(function (it) { return it.id !== editingId; });
      delete state.mine[editingId];
      delete state.friends.assign[editingId];
      save();
      renderItems();
    }
    editor.close();
  });

  $('add-item').addEventListener('click', function () { openEditor(null); });

  // ---------- Sample data (for testing before OCR exists) ----------

  $('sample-btn').addEventListener('click', function () {
    state = newState();
    state.receipt.name = 'Sample receipt';
    state.receipt.items = [
      { id: uid(), name: 'Nasi Lemak Ayam', qty: 1, priceSen: 1290 },
      { id: uid(), name: 'Teh Tarik', qty: 2, priceSen: 700 },
      { id: uid(), name: 'Roti Canai', qty: 1, priceSen: 300 },
      { id: uid(), name: 'Mee Goreng Mamak', qty: 1, priceSen: 1150 }
    ];
    state.receipt.charges = { subtotal: 3440, service: 344, tax: 206, discount: null, rounding: 0, total: 3990 };
    save();
    renderCharges();
    renderItems();
  });

  // ---------- Screen 3: result ----------

  function li(label, amountSen, note, cls) {
    var el = document.createElement('li');
    if (cls) el.className = cls;
    var left = document.createElement('span');
    left.textContent = label;
    if (note) {
      var n = document.createElement('span');
      n.className = 'note';
      n.textContent = note;
      left.appendChild(n);
    }
    var amt = document.createElement('span');
    amt.className = 'amt';
    amt.textContent = C.formatAmount(amountSen);
    el.appendChild(left);
    el.appendChild(amt);
    return el;
  }

  function lineNote(line) {
    return line.divisor > 1 ? C.formatAmount(line.priceSen) + ' ÷ ' + line.divisor + ' people' : '';
  }

  function renderResult() {
    var r = compute();
    $('result-total').textContent = C.formatRM(r.totalSen);
    var list = $('breakdown');
    list.textContent = '';
    if (!r.lines.length) {
      var empty = document.createElement('li');
      empty.textContent = 'You haven’t picked any items yet.';
      list.appendChild(empty);
      return;
    }
    r.lines.forEach(function (line) {
      list.appendChild(li(displayName(line), line.portionSen, lineNote(line)));
    });
    if (r.serviceTaxSen) list.appendChild(li('Service + tax', r.serviceTaxSen, '', 'sub'));
    if (r.discountSen) list.appendChild(li('Discount', -r.discountSen, '', 'sub'));
    if (r.roundingSen) list.appendChild(li('Rounding', r.roundingSen, '', 'sub'));
  }

  function shareText() {
    var r = compute();
    var out = ['My share: ' + C.formatRM(r.totalSen), ''];
    r.lines.forEach(function (line) {
      var note = line.divisor > 1 ? ' (' + lineNote(line) + ')' : '';
      out.push('• ' + displayName(line) + note + ': ' + C.formatAmount(line.portionSen));
    });
    if (r.serviceTaxSen) out.push('Service + tax: ' + C.formatAmount(r.serviceTaxSen));
    if (r.discountSen) out.push('Discount: ' + C.formatAmount(-r.discountSen));
    if (r.roundingSen) out.push('Rounding: ' + C.formatAmount(r.roundingSen));
    return out.join('\n');
  }

  $('share-btn').addEventListener('click', function () { shareOrWhatsApp(shareText()); });

  function shareOrWhatsApp(text) {
    if (navigator.share) {
      navigator.share({ text: text }).catch(function (err) {
        if (err && err.name !== 'AbortError') openWhatsApp(text);
      });
    } else {
      openWhatsApp(text);
    }
  }

  function openWhatsApp(text) {
    window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank', 'noopener');
  }

  // ---------- Screen 1: snap ----------

  function formatDate(ms) {
    if (!ms) return '';
    try {
      return new Date(ms).toLocaleDateString('en-MY', { day: 'numeric', month: 'short', year: 'numeric' });
    } catch (e) { return ''; }
  }

  // Past receipts from IndexedDB, newest first.
  var RECENT_LIMIT = 20;

  function renderRecent() {
    if (!window.ReceiptDB) { $('recent').hidden = true; return; }
    (historyTimer ? saveHistory() : Promise.resolve())
      .then(function () { return window.ReceiptDB.list(); })
      .then(function (all) {
        var list = $('recent-list');
        list.textContent = '';
        $('recent').hidden = !all.length;
        $('recent-title').textContent = all.length > 1 ? 'Past receipts' : 'Last receipt';
        all.slice(0, RECENT_LIMIT).forEach(function (rec) { list.appendChild(recentRow(rec)); });
      })
      .catch(function () { $('recent').hidden = true; });
  }

  function recentRow(rec) {
    var r = rec.receipt;
    var li = document.createElement('li');
    li.className = 'recent-row';

    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'recent-item';
    btn.innerHTML = '<span><span class="r-name"></span><span class="r-date"></span></span><span class="r-total"></span>';
    btn.querySelector('.r-name').textContent = r.name || 'Receipt';
    btn.querySelector('.r-date').textContent = formatDate(r.createdAt) +
      (rec.peopleCount ? ' · ' + rec.peopleCount + (rec.peopleCount > 1 ? ' people' : ' person') : '');
    btn.querySelector('.r-total').textContent = rec.myTotalSen ? C.formatRM(rec.myTotalSen) :
      (typeof r.charges.total === 'number' ? C.formatRM(r.charges.total) : '');
    btn.setAttribute('aria-label', 'Open ' + (r.name || 'receipt') + ', ' + formatDate(r.createdAt));
    btn.addEventListener('click', function () { openReceipt(rec); });

    var del = document.createElement('button');
    del.type = 'button';
    del.className = 'recent-delete';
    del.setAttribute('aria-label', 'Delete ' + (r.name || 'receipt'));
    del.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20"><path fill="currentColor" d="M9 3h6l1 2h4v2H4V5h4l1-2Zm-3 6h12l-1 12H7L6 9Z"/></svg>';
    del.addEventListener('click', function () { deleteReceipt(rec); });

    li.appendChild(btn);
    li.appendChild(del);
    return li;
  }

  function openReceipt(rec) {
    var s = JSON.parse(JSON.stringify(rec));
    delete s.updatedAt; delete s.myTotalSen; delete s.peopleCount;
    s.mine = s.mine || {};
    s.friends = s.friends || { people: [], assign: {}, active: null };
    state = s;
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { /* ignore */ }
    renderName();
    renderCharges();
    renderScanned();
    renderItems();
    go('items');
  }

  function deleteReceipt(rec) {
    var name = rec.receipt.name || 'this receipt';
    if (!confirm('Delete “' + name + '”? This can’t be undone.')) return;
    window.ReceiptDB.remove(rec.id).then(function () {
      if (state.id === rec.id) {
        clearTimeout(historyTimer); historyTimer = null;
        state = newState();
        try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { /* ignore */ }
        renderCharges(); renderScanned(); renderItems();
      }
      renderRecent();
    });
  }

  function showSnapError(msg) {
    $('snap-error').textContent = msg || '';
    $('snap-error').hidden = !msg;
  }

  function pickPhoto(inputId) {
    showSnapError('');
    if (window.OCR) window.OCR.preload().catch(function () { /* reported when reading */ });
    $(inputId).click();
  }

  $('snap-btn').addEventListener('click', function () { pickPhoto('camera-input'); });
  $('gallery-btn').addEventListener('click', function () { pickPhoto('gallery-input'); });

  ['camera-input', 'gallery-input'].forEach(function (id) {
    $(id).addEventListener('change', function (e) {
      var file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (file) readPhoto(file);
    });
  });

  $('manual-btn').addEventListener('click', function () {
    loadReceipt(newState());
    go('items');
  });

  function loadReceipt(s) {
    state = s;
    save();
    renderName();
    renderCharges();
    renderScanned();
    renderItems();
  }

  // ---------- Reading the photo ----------

  var readingToken = 0;
  var photoUrl = null;

  function readPhoto(file) {
    var token = ++readingToken;
    if (photoUrl) URL.revokeObjectURL(photoUrl);
    photoUrl = URL.createObjectURL(file);
    $('reading-photo').src = photoUrl;
    $('reading-progress').value = 0;
    $('reading-stage').textContent = 'Preparing photo';
    show('reading');

    var P = window.ReceiptParser;
    var progress = function (pass) {
      return function (p) {
        if (token !== readingToken) return;
        var reading = p.stage === 'Reading receipt';
        var label = pass === 'names' ? 'Tidying item names' : pass === 2 ? 'Checking again (shadows)' :
          pass >= 3 ? 'Trying harder (straightening)' : p.stage;
        $('reading-stage').textContent = label +
          (reading ? ' · ' + Math.round(p.progress * 100) + '%' : '');
        // Loading 0–30%, reading 30–100%; each later pass restarts the bar.
        $('reading-progress').value = reading ? 0.3 + 0.7 * p.progress : 0.3 * p.progress;
      };
    };

    // Read once as is. If the result doesn't add up, read again with shadows lifted, and if it
    // still doesn't, once more with the photo straightened, cropped and enlarged (bent or tilted
    // receipts, small WhatsApp photos). Readings are combined, keeping what adds up best.
    var passes = [null, { flatten: true }, { deep: true }];
    var labels = ['', 'second reading (shadows lifted)', 'third reading (straightened)'];
    var step = function (i, best) {
      if (i >= passes.length || (best && P.scoreParse(best.parsed).consistent)) return best;
      return window.OCR.readReceipt(file, progress(i + 1), passes[i] || undefined).then(function (text) {
        if (token !== readingToken) return null;
        var parsed = P.parseReceipt(text);
        var next = !best ? { text: text, parsed: parsed } : {
          text: best.text + '\n\n--- ' + labels[i] + ' ---\n\n' + text,
          parsed: P.mergeReadings(best.parsed, parsed)
        };
        return step(i + 1, next);
      }, function (err) {
        if (!best || (err && err.name === 'AbortError')) throw err;
        return best; // a later reading failed: keep what we have
      });
    };

    // One more reading of the photo turned level: its letters are cleaner on tilted photos, so
    // item names are taken from it where the prices match. Prices and totals stay as they are.
    var tidyNames = function (best) {
      if (!best || !best.parsed.items.length || token !== readingToken) return best;
      return window.OCR.readReceipt(file, progress('names'), { level: true }).then(function (text) {
        if (token !== readingToken) return best;
        best.parsed.items = P.betterNames(best.parsed.items, P.parseReceipt(text).items);
        best.text += '\n\n--- straightened reading (item names) ---\n\n' + text;
        return best;
      }, function (err) {
        if (err && err.name === 'AbortError') throw err;
        return best; // names stay as first read
      });
    };

    step(0, null).then(tidyNames).then(function (best) {
      if (!best || token !== readingToken) return;
      var parsed = best.parsed;
      var s = newState();
      s.receipt.name = parsed.name || 'Receipt';
      s.receipt.ocrText = best.text;
      s.receipt.charges = parsed.charges;
      s.receipt.items = parsed.items.map(function (it) {
        return { id: uid(), name: it.name, qty: it.qty, priceSen: it.priceSen };
      });
      loadReceipt(s);
      go('items');
    }).catch(function (err) {
      if (token !== readingToken || (err && err.name === 'AbortError')) return;
      console.error(err);
      show('snap');
      showSnapError((err && err.message && !/^Cancelled$/.test(err.message) ? err.message + ' ' : '') +
        'You can try another photo or type the items instead.');
    });
  }

  function stopReading() {
    readingToken++;
    window.OCR.cancel();
  }

  $('cancel-btn').addEventListener('click', function () {
    stopReading();
    show('snap');
  });

  // ---------- Navigation ----------
  // snap → items → result, using browser history so the phone's back button works.

  var SCREENS = ['snap', 'reading', 'items', 'result', 'friends'];
  var PARENT = { items: 'snap', result: 'items', friends: 'items' };
  var BOOKMARKABLE = ['items', 'result', 'friends']; // screens a reload can return to
  var onShow = {}; // other modules hook in here, e.g. friends.js
  var current = 'snap';
  var depth = 0; // history entries this app pushed during this page load

  function show(screen) {
    if (current === 'reading' && screen !== 'reading') stopReading();
    current = screen;
    SCREENS.forEach(function (s) { $('screen-' + s).hidden = s !== screen; });
    if (screen === 'result') renderResult();
    if (screen === 'items') updateSummary();
    if (screen === 'snap') renderRecent();
    if (onShow[screen]) onShow[screen]();
    window.scrollTo(0, 0);
  }

  function go(screen) {
    history.pushState({ screen: screen }, '');
    depth++;
    show(screen);
  }

  function back() {
    if (depth > 0) { history.back(); return; }
    var parent = PARENT[current] || 'snap';
    history.replaceState(parent === 'snap' ? null : { screen: parent }, '');
    show(parent);
  }

  document.querySelectorAll('[data-back]').forEach(function (b) { b.addEventListener('click', back); });

  window.addEventListener('popstate', function (e) {
    depth = Math.max(0, depth - 1);
    var s = e.state && e.state.screen;
    show(BOOKMARKABLE.indexOf(s) >= 0 ? s : 'snap');
  });

  $('done-btn').addEventListener('click', function () { go('result'); });

  $('new-btn').addEventListener('click', function () { go('snap'); });

  $('friends-btn').addEventListener('click', function () { go('friends'); });

  // ---------- Shared with other modules (friends.js) ----------
  window.App = {
    state: function () { return state; },
    save: save,
    go: go,
    uid: uid,
    displayName: displayName,
    onShow: function (screen, fn) { onShow[screen] = fn; },
    share: shareOrWhatsApp
  };

  // ---------- Start (after all scripts have loaded) ----------
  document.addEventListener('DOMContentLoaded', function () {
    // A receipt from before history existed: add it once.
    if (window.ReceiptDB && state.receipt.items.length) {
      window.ReceiptDB.get(state.id).then(function (rec) {
        if (!rec) return saveHistory().then(function () { if (current === 'snap') renderRecent(); });
      }).catch(function () { /* no history available */ });
    }
    renderName();
    renderCharges();
    renderScanned();
    renderItems();
    var start = history.state && history.state.screen;
    show(BOOKMARKABLE.indexOf(start) >= 0 ? start : 'snap');
  });
})();
