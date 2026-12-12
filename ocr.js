/*
 * kirakira – read a receipt photo in the browser with Tesseract.js.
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
 * opts.deep: straighten bent paper, crop, enlarge and threshold (third reading).
 * opts.level: rotate the photo level and crop (a reading used for item names only).
   */
  // ---- "Try harder" reading for bent, tilted or small receipts ----------------------------

  /** Integral image of channel 0, for fast box means. */
  function integral(px, w, h) {
    var I = new Float64Array((w + 1) * (h + 1));
    for (var y = 0; y < h; y++) {
      var row = 0;
      for (var x = 0; x < w; x++) { row += px[(y * w + x) * 4]; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + row; }
    }
    return I;
  }
  function boxMean(I, w, h, x, y, r) {
    var x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1), y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    return (I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0]) / ((x1 - x0) * (y1 - y0));
  }

  /** Ink pixels (dark on fairly bright paper) of a small copy, as [x, y, x, y, …] plus the scale. */
  function inkPoints(src, size, minLight) {
    var s = Math.min(1, size / Math.max(src.width, src.height));
    var w = Math.round(src.width * s), h = Math.round(src.height * s);
    var c = document.createElement('canvas'); c.width = w; c.height = h;
    var ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(src, 0, 0, w, h);
    var px = ctx.getImageData(0, 0, w, h).data, I = integral(px, w, h), pts = [];
    for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
      var m = boxMean(I, w, h, x, y, 9);
      if (m > minLight && px[(y * w + x) * 4] < m * 0.7) pts.push(x, y);
    }
    return { pts: pts, w: w, h: h, s: s };
  }

  /**
   * Straighten a tilted or bent receipt: find the slant of the text lines in horizontal bands
   * and shift each column up/down so every line becomes level.
   */
  function straighten(src) {
    var ink = inkPoints(src, 700, 120), pts = ink.pts, h = ink.h, cx = ink.w / 2;
    var BANDS = 8, half = h / BANDS * 0.8, est = [];
    for (var b = 0; b < BANDS; b++) {
      var yc = (b + 0.5) * h / BANDS, best = 0, bestS = -1;
      for (var a = -15; a <= 15; a += 0.5) {
        var t = Math.tan(a * Math.PI / 180), hist = new Float32Array(h + 200);
        for (var k = 0; k < pts.length; k += 2) {
          var y = pts[k + 1];
          if (Math.abs(y - yc) > half) continue;
          var ry = Math.round(y - t * (pts[k] - cx)) + 100;
          if (ry >= 0 && ry < hist.length) hist[ry]++;
        }
        var S = 0; // sharp rows = level text lines
        for (var i = 1; i < hist.length; i++) { var d = hist[i] - hist[i - 1]; S += d * d; }
        if (S > bestS) { bestS = S; best = a; }
      }
      est.push({ y: yc / ink.s, t: Math.tan(best * Math.PI / 180) });
    }
    var slope = function (y) {
      if (y <= est[0].y) return est[0].t;
      for (var i = 1; i < est.length; i++) {
        if (y <= est[i].y) { var f = (y - est[i - 1].y) / (est[i].y - est[i - 1].y); return est[i - 1].t * (1 - f) + est[i].t * f; }
      }
      return est[est.length - 1].t;
    };
    var W = src.width, H = src.height, CX = W / 2;
    var g = src.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
    var out = document.createElement('canvas'); out.width = W; out.height = H;
    var octx = out.getContext('2d'), od = octx.createImageData(W, H), o = od.data;
    for (var y2 = 0; y2 < H; y2++) {
      var tt = slope(y2);
      for (var x2 = 0; x2 < W; x2++) {
        var sy = y2 + tt * (x2 - CX), y0 = Math.floor(sy), f2 = sy - y0, v = 255;
        if (y0 >= 0 && y0 + 1 < H) v = g[(y0 * W + x2) * 4] * (1 - f2) + g[((y0 + 1) * W + x2) * 4] * f2;
        var j = (y2 * W + x2) * 4;
        o[j] = o[j + 1] = o[j + 2] = v; o[j + 3] = 255;
      }
    }
    octx.putImageData(od, 0, 0);
    return out;
  }

  /** Cut away hands, tables and bags: keep the area where the receipt text is. */
  function cropToText(src) {
    var ink = inkPoints(src, 600, 150), col = new Float32Array(ink.w), row = new Float32Array(ink.h);
    for (var k = 0; k < ink.pts.length; k += 2) { col[ink.pts[k]]++; row[ink.pts[k + 1]]++; }
    var range = function (a) {
      var sm = [], mx = 0, i, j;
      for (i = 0; i < a.length; i++) {
        var t = 0, n = 0;
        for (j = Math.max(0, i - 6); j <= Math.min(a.length - 1, i + 6); j++) { t += a[j]; n++; }
        sm.push(t / n); if (t / n > mx) mx = t / n;
      }
      var lo = 0, hi = a.length - 1;
      while (lo < hi && sm[lo] <= mx * 0.15) lo++;
      while (hi > lo && sm[hi] <= mx * 0.15) hi--;
      return [lo / ink.s, (hi + 1) / ink.s];
    };
    var cr = range(col), rr = range(row), padX = src.width * 0.03, padY = src.height * 0.03;
    var x0 = Math.max(0, Math.round(cr[0] - padX)), x1 = Math.min(src.width, Math.round(cr[1] + padX));
    var y0 = Math.max(0, Math.round(rr[0] - padY)), y1 = Math.min(src.height, Math.round(rr[1] + padY));
    if (x1 - x0 < src.width * 0.2 || y1 - y0 < src.height * 0.2) return src; // found nothing sensible
    var out = document.createElement('canvas');
    out.width = x1 - x0; out.height = y1 - y0;
    out.getContext('2d').drawImage(src, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
    return out;
  }

  /** Black text on white, judged against the local background (handles uneven light). */
  function threshold(src) {
    var W = src.width, H = src.height, ctx = src.getContext('2d', { willReadFrequently: true });
    var data = ctx.getImageData(0, 0, W, H), px = data.data, I = integral(px, W, H);
    var r = Math.max(15, Math.round(W * 0.02));
    var out = new Uint8ClampedArray(px.length);
    for (var y = 0; y < H; y++) for (var x = 0; x < W; x++) {
      var i = (y * W + x) * 4, v = px[i] < boxMean(I, W, H, x, y, r) * 0.8 ? 0 : 255;
      out[i] = out[i + 1] = out[i + 2] = v; out[i + 3] = 255;
    }
    data.data.set(out);
    ctx.putImageData(data, 0, 0);
    return src;
  }

  /**
   * The tilt of the whole receipt, in degrees: the angle at which the text lines (ink on
   * paper only, so tables and escalators barely count) line up into the sharpest rows.
   */
  function tiltAngle(src) {
    var ink = inkPoints(src, 800, 140), pts = ink.pts, h = ink.h, cx = ink.w / 2;
    if (pts.length < 400) return 0;
    var score = function (a) {
      var t = Math.tan(a * Math.PI / 180), off = ink.w, hist = new Float32Array(h + 2 * off);
      for (var k = 0; k < pts.length; k += 2) {
        var ry = Math.round(pts[k + 1] - t * (pts[k] - cx)) + off;
        if (ry >= 0 && ry < hist.length) hist[ry]++;
      }
      var S = 0;
      for (var i = 1; i < hist.length; i++) { var d = hist[i] - hist[i - 1]; S += d * d; }
      return S;
    };
    var best = 0, bestS = -1, a, S;
    for (a = -20; a <= 20; a += 1) { S = score(a); if (S > bestS) { bestS = S; best = a; } }
    var coarse = best;
    for (a = coarse - 1; a <= coarse + 1; a += 0.2) { S = score(a); if (S > bestS) { bestS = S; best = a; } }
    return best;
  }

  /**
   * Turn the photo so the text lines are level (a real rotation, not a shear), then cut away
   * the background. Item names read much better this way on tilted photos; small digits
   * lower down sometimes read worse, so this reading is used only for item names.
   */
  function levelPrepare(src) {
    var a = tiltAngle(src);
    if (Math.abs(a) < 0.4) return cropToText(src);
    var r = -a * Math.PI / 180, cos = Math.abs(Math.cos(r)), sin = Math.abs(Math.sin(r));
    var W = src.width, H = src.height;
    var out = document.createElement('canvas');
    out.width = Math.round(W * cos + H * sin); out.height = Math.round(W * sin + H * cos);
    var ctx = out.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, out.width, out.height);
    ctx.imageSmoothingQuality = 'high';
    ctx.translate(out.width / 2, out.height / 2);
    ctx.rotate(r);
    ctx.drawImage(src, -W / 2, -H / 2);
    return cropToText(out);
  }

  var DEEP_WIDTH = 1500, DEEP_MAX_HEIGHT = 4200;

  /** Straighten, crop to the receipt, enlarge so the text is big, then threshold. */
  function deepPrepare(canvas) {
    var c = cropToText(straighten(canvas));
    var k = Math.min(DEEP_WIDTH / c.width, DEEP_MAX_HEIGHT / c.height);
    var out = document.createElement('canvas');
    out.width = Math.round(c.width * k); out.height = Math.round(c.height * k);
    var ctx = out.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(c, 0, 0, out.width, out.height);
    return threshold(out);
  }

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
      .then(function (c) { check(); return opts.deep ? deepPrepare(c) : opts.level ? levelPrepare(c) : c; })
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
