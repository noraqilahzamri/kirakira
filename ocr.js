/*
 * Split Receipt – read a receipt photo in the browser with Tesseract.js.
 * The photo never leaves the device: Tesseract runs locally (WebAssembly).
 * The library, reader engine and English data come from the jsDelivr CDN once; the service
 * worker (sw.js) keeps them, so reading also works offline afterwards.
 */
(function (root) {
  'use strict';

  var TESSERACT_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@7.0.0/dist/tesseract.min.js';
  var MAX_SIDE = 2400; // big phone photos are slow to read; this is plenty for receipt text

  // Everything the reader needs, fetched by this page (so the service worker can cache it)
  // and handed to Tesseract as blob URLs / data, instead of letting its worker fetch them.
  var CDN = 'https://cdn.jsdelivr.net/npm/';
  var ASSETS = {
    worker: CDN + 'tesseract.js@7.0.0/dist/worker.min.js',
    coreSimd: CDN + 'tesseract.js-core@7.0.0/tesseract-core-simd-lstm.wasm.js',
    core: CDN + 'tesseract.js-core@7.0.0/tesseract-core-lstm.wasm.js',
    eng: CDN + '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz'
  };

  function hasSimd() {
    try {
      return WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3,
        2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]));
    } catch (e) { return false; }
  }

  function fetchOk(url, as) {
    return fetch(url).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return as === 'buffer' ? res.arrayBuffer() : res.blob();
    });
  }

  // Tesseract keeps language data in IndexedDB ("keyval-store" / "keyval", key "./eng.traineddata")
  // and looks there before downloading. We fill that slot ourselves from the cached file.
  var LANG_KEY = './eng.traineddata';

  function openKeyval(version) {
    return new Promise(function (resolve, reject) {
      var req = version ? indexedDB.open('keyval-store', version) : indexedDB.open('keyval-store');
      req.onupgradeneeded = function () {
        if (!req.result.objectStoreNames.contains('keyval')) req.result.createObjectStore('keyval');
      };
      req.onerror = function () { reject(req.error); };
      req.onsuccess = function () {
        var db = req.result;
        if (db.objectStoreNames.contains('keyval')) { resolve(db); return; }
        // The database exists without its store: upgrade once to add it.
        var v = db.version + 1;
        db.close();
        openKeyval(v).then(resolve, reject);
      };
    });
  }

  function keyval(mode, fn) {
    return openKeyval().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction('keyval', mode);
        var r = fn(tx.objectStore('keyval'));
        tx.oncomplete = function () { db.close(); resolve(r.result); };
        tx.onerror = function () { db.close(); reject(tx.error); };
      });
    });
  }

  function ensureLanguage() {
    return keyval('readonly', function (st) { return st.get(LANG_KEY); }).then(function (data) {
      if (data) return;
      return fetchOk(ASSETS.eng, 'buffer').then(function (buf) {
        return keyval('readwrite', function (st) { return st.put(new Uint8Array(buf), LANG_KEY); });
      });
    });
  }

  var assets = null;

  /** Worker script, engine and English data, loaded once per page. */
  function loadAssets() {
    if (!assets) {
      var coreUrl = hasSimd() ? ASSETS.coreSimd : ASSETS.core;
      assets = Promise.all([fetchOk(ASSETS.worker), fetchOk(coreUrl), ensureLanguage()]).then(function (r) {
        return {
          workerPath: URL.createObjectURL(new Blob([r[0]], { type: 'text/javascript' })),
          // Tesseract only treats corePath as a file when it ends in "js".
          corePath: URL.createObjectURL(new Blob([r[1]], { type: 'text/javascript' })) + '#core.js'
        };
      }).catch(function (e) {
        assets = null;
        throw new Error('Could not load the text reader. Connect to the internet once so it can be saved for offline use.');
      });
    }
    return assets;
  }

  /** Download the reader in the background so it is ready (and cached) before the first photo. */
  function prefetch() {
    if (navigator.connection && navigator.connection.saveData) return Promise.resolve();
    return Promise.all([
      loadTesseract(),
      loadAssets(),
      fetch(HEIC_URL) // only cached here; loaded when an iPhone HEIC photo needs converting
    ]).catch(function () { /* try again when reading */ });
  }

  var loading = null;

  function loadTesseract() {
    if (root.Tesseract) return Promise.resolve(root.Tesseract);
    if (!loading) {
      loading = new Promise(function (resolve, reject) {
        var s = document.createElement('script');
        s.crossOrigin = 'anonymous'; // CORS response, so the service worker can cache it
        s.src = TESSERACT_URL;
        s.onload = function () { resolve(root.Tesseract); };
        s.onerror = function () {
          loading = null;
          s.remove();
          reject(new Error('Could not load the text reader. Check your internet connection and try again.'));
        };
        document.head.appendChild(s);
      });
    }
    return loading;
  }

  var HEIC_URL = 'https://cdn.jsdelivr.net/npm/heic-to@1.6.7/dist/iife/heic-to.js';
  var MIN_SIDE = 1800; // small photos (e.g. sent through WhatsApp) read better when enlarged

  function loadScript(url) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.crossOrigin = 'anonymous';
      s.src = url;
      s.onload = resolve;
      s.onerror = function () { s.remove(); reject(new Error('Could not load the photo converter. Check your internet connection.')); };
      document.head.appendChild(s);
    });
  }

  function decode(blob) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(blob);
      var img = new Image();
      img.onload = function () { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('That file could not be opened as a photo.')); };
      img.src = url;
    });
  }

  /** iPhone photos are often HEIC (even when named .JPG). Only Safari can show those natively. */
  function isHeic(file) {
    return file.slice(4, 12).arrayBuffer().then(function (buf) {
      var tag = String.fromCharCode.apply(null, new Uint8Array(buf));
      return /^ftyp(heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(tag);
    }).catch(function () { return false; });
  }

  function loadImage(file) {
    return decode(file).catch(function (err) {
      return isHeic(file).then(function (heic) {
        if (!heic) throw err;
        return (root.HeicTo ? Promise.resolve() : loadScript(HEIC_URL))
          .then(function () {
            var convert = typeof root.HeicTo === 'function' ? root.HeicTo : root.HeicTo.heicTo;
            return convert({ blob: file, type: 'image/jpeg', quality: 0.92 });
          })
          .then(decode);
      });
    });
  }

  // The decoded photo is kept for a second reading (HEIC conversion is slow).
  var lastFile = null, lastImg = null;

  function loadImageCached(file) {
    if (file === lastFile && lastImg) return Promise.resolve(lastImg);
    return loadImage(file).then(function (img) { lastFile = file; lastImg = img; return img; });
  }

  /** Resize and convert to greyscale; optionally lift shadows. */
  function prepareImage(file, flatten) {
    return loadImageCached(file).then(function (img) {
      var w = img.naturalWidth, h = img.naturalHeight;
      var longest = Math.max(w, h);
      var scale = longest < MIN_SIDE ? MIN_SIDE / longest : Math.min(1, MAX_SIDE / longest);
      var canvas = document.createElement('canvas');
      canvas.width = Math.round(w * scale);
      canvas.height = Math.round(h * scale);
      var ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      var data = ctx.getImageData(0, 0, canvas.width, canvas.height);
      var px = data.data;
      for (var i = 0; i < px.length; i += 4) {
        var g = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
        px[i] = px[i + 1] = px[i + 2] = g;
      }
      ctx.putImageData(data, 0, 0);
      if (flatten) flattenLighting(canvas, ctx, flatten === true ? FLAT : flatten);
      return canvas;
    });
  }

  // Tuned on test-receipts/: stronger settings help shaded photos but hurt good ones.
  var FLAT = { minLight: 140, maxGain: 1.35 };

  /**
   * Remove shadows and uneven light: estimate the paper brightness around each pixel
   * (a heavily blurred copy) and divide by it, so paper becomes white everywhere and
   * text stays dark even inside a shadow.
   */
  function flattenLighting(canvas, ctx, opt) {
    var w = canvas.width, h = canvas.height;
    var sw = Math.max(1, Math.round(w / 32)), sh = Math.max(1, Math.round(h / 32));
    var small = document.createElement('canvas');
    small.width = sw; small.height = sh;
    var sctx = small.getContext('2d');
    sctx.imageSmoothingQuality = 'high';
    sctx.drawImage(canvas, 0, 0, sw, sh);
    var bg = document.createElement('canvas');
    bg.width = w; bg.height = h;
    var bctx = bg.getContext('2d', { willReadFrequently: true });
    bctx.imageSmoothingQuality = 'high';
    bctx.drawImage(small, 0, 0, w, h);
    var light = bctx.getImageData(0, 0, w, h).data;
    var data = ctx.getImageData(0, 0, w, h);
    var px = data.data;
    for (var i = 0; i < px.length; i += 4) {
      var b = light[i];
      // Only lift paper that is in shade; leave dark background (table, hands) alone.
      var gain = b < opt.minLight ? 1 : Math.min(opt.maxGain, 245 / b);
      if (gain > 1) px[i] = px[i + 1] = px[i + 2] = Math.min(255, px[i] * gain);
    }
    ctx.putImageData(data, 0, 0);
  }

  var job = null;

  /**
   * readReceipt(file, onProgress, opts) → Promise<string> (the OCR text).
   * onProgress({ stage: 'Preparing photo' | 'Loading reader' | 'Reading receipt', progress: 0..1 })
   * opts.flatten: true to lift shadows first (used for a second reading).
   */
  function readReceipt(file, onProgress, opts) {
    opts = opts || {};
    var mine = { cancelled: false, worker: null };
    cancel();
    job = mine;
    var report = function (stage, progress) {
      if (!mine.cancelled && onProgress) onProgress({ stage: stage, progress: progress || 0 });
    };
    var check = function () {
      if (mine.cancelled) { var e = new Error('Cancelled'); e.name = 'AbortError'; throw e; }
    };

    report('Preparing photo', 0);
    var canvas;
    return prepareImage(file, opts.flatten)
      .then(function (c) { canvas = c; check(); report('Loading reader', 0); return Promise.all([loadTesseract(), loadAssets()]); })
      .then(function (loaded) {
        check();
        var T = loaded[0], a = loaded[1];
        return T.createWorker('eng', 1, {
          workerPath: a.workerPath,
          corePath: a.corePath,
          workerBlobURL: false,
          cacheMethod: 'readOnly', // language data was put in Tesseract's cache by ensureLanguage()
          logger: function (m) {
            if (m.status === 'recognizing text') report('Reading receipt', m.progress);
            else report('Loading reader', m.progress);
          }
        });
      })
      .then(function (worker) {
        mine.worker = worker;
        check();
        return worker.setParameters({
          tessedit_pageseg_mode: '6',      // one block of text: keeps receipt lines intact
          preserve_interword_spaces: '1'
        }).then(function () { return worker.recognize(canvas); });
      })
      .then(function (result) {
        check();
        return result.data.text || '';
      })
      .finally(function () {
        if (mine.worker) mine.worker.terminate();
        if (job === mine) job = null;
      });
  }

  function cancel() {
    if (!job) return;
    job.cancelled = true;
    if (job.worker) job.worker.terminate();
    job = null;
  }

  root.OCR = {
    readReceipt: readReceipt, cancel: cancel, preload: loadTesseract, prefetch: prefetch
  };
})(window);
