/*
 * kirakira – turn OCR text into items and receipt totals.
 * Pure functions only. Works in the browser (window.ReceiptParser) and in Node (tests).
 *
 * Real receipts and real OCR are messy, so the parser is forgiving:
 *  - stray marks before/after a line are ignored ("a | G8.MINERAL WATER 3.90 1")
 *  - quantity and menu-code columns are removed ("1 256A. Sirap Bandung 10.90")
 *  - items printed over several lines are joined (StoreHub: name / options / "15.00 1 0.00 15.00")
 *  - nothing priced after the subtotal or total becomes an item
 */
(function (root) {
  'use strict';

  // A price token: 12.90, 1,234.50, 12,90, RM12.90, -0.02, (2.00), 2.00-
  var PRICE_TOKEN = /^\(?-?(?:RM)?-?\d{1,3}(?:,\d{3})*[.,]\d{2}\)?-?$/i;
  // OCR sometimes drops the last digit ("192.2"). Only trusted on total/charge lines.
  var WEAK_PRICE = /^-?\d{1,4}[.,]\d$/;
  var PRICE_IN_TEXT = /\d[.,]\d{2}/;

  // Line kinds, checked in this order against the text before the price.
  var PAYMENT = /\b(cash|change|tender(ed)?|paid|payment|visa|master(card)?|amex|card|debit|credit|balance|baki|tunai|e-?wallet|tng|touch\s*n\s*go|grab\s*pay|boost|duitnow|qr\s*pay)\b/;
  var SUBTOTAL = /sub\s*-?\s*t[o0]?ta?l?|total\s*(sales|before|excl?|exclusive|b4)|\bex[ce]l?\.?\s*(of\s*)?tax|before\s*tax/;
  var TAX = /\bsst\b|\bgst\b|\btax\b|\bcukai\b|\bvat\b|service\s*tax/;
  var SERVICE = /serv(ice|\.)?|\bsvc\b|\bs\/c\b|\bsc\b|\bchg\b|charge\W*\d+\s*%/;
  var DISCOUNT = /disc(ount)?\b|diskaun|promo|voucher|\bless\b/;
  var ROUNDING = /round/;
  var TOTAL = /total|amount\s*(due|payable)|jumlah|grand|\bnett?\b|\bttl\b/;

  // Header lines that are not the restaurant name.
  var NOT_A_NAME = /invoice|receipt|resit|\btel\b|phone|fax|\bgst\b|\bsst\b|\breg|sdn|bhd|jalan|\bjln\b|lot\b|floor|kuala|lumpur|www|@|\bdate\b|\btable\b|\bpax\b|cashier|order|\bno\b|business|company/i;
  var COMPANY = /\b(sdn\.?\s*bhd\.?|s\/b|berhad)\b/i;

  // ---------- small helpers ----------

  function letters(s) { return (String(s).match(/[A-Za-z]/g) || []).length; }

  function toSen(token) {
    var neg = /^\(|-|\)$/.test(token);
    var s = token.replace(/RM/i, '').replace(/[^\d.,]/g, '');
    // The last separator before 2 digits is the decimal point; others are thousands.
    var m = s.match(/^(.*)[.,](\d{2})$/);
    if (!m) return null;
    var whole = m[1].replace(/[.,]/g, '') || '0';
    var sen = parseInt(whole, 10) * 100 + parseInt(m[2], 10);
    return neg ? -sen : sen;
  }

  // Fix common OCR mix-ups inside a number: O→0, l/I/|→1.
  function fixNumber(token) {
    return token.replace(/[Oo]/g, '0').replace(/[lI|]/g, '1');
  }

  function cleanLine(line) {
    return String(line)
      .replace(/[‘’“”]/g, "'")
      .replace(/™/g, '*')
      .replace(/[®©]/g, '')
      .replace(/(\d)\s*([.,])\s+(\d{2})(?!\d)/g, '$1$2$3')
      // "RM1 41", "M131 50": the decimal point read as a space (R sometimes lost) …
      .replace(/(^|\s)R?M(\d{1,4}) (\d{2})(?=\s|$)/g, '$1RM$2.$3')
      // … or dropped ("RM3160"). Only with the RM prefix, where a plain number can't be meant.
      .replace(/(^|\s)RM(\d{1,4})(\d{2})(?=\s|$)/g, '$1RM$2.$3')
      .replace(/\s{4,}[^\s\d]{1,2}$/, '') // speck far out in the right margin ("Teow        Ca")
      .replace(/\s+/g, ' ')
      .trim();
  }

  // Short leftovers after a price: tax codes (SR, Z), a shifted qty column ("1"), OCR specks ("p'", "=", "2.2%").
  function isTrailingJunk(token) {
    return token.length <= 4 && !PRICE_IN_TEXT.test(token);
  }

  /** "Nasi Lemak 12.90 SR" → { label: "Nasi Lemak", sen: 1290, weak: false }, or null if no price at the end. */
  function splitPrice(line) {
    var tokens = line.split(' ');
    for (var drop = 0; drop <= 5 && drop < tokens.length; drop++) {
      var idx = tokens.length - 1 - drop;
      var tok = fixNumber(tokens[idx]);
      var strong = PRICE_TOKEN.test(tok) && /\d/.test(tok);
      var weak = !strong && WEAK_PRICE.test(tok);
      // Up to 3 specks after any price; up to 5 after an "RM12.34" price (a clear price).
      if ((strong || weak) && (drop <= 3 || (strong && /^\(?-?RM/i.test(tok)))) {
        var label = tokens.slice(0, idx);
        if (label.length && /^RM$/i.test(label[label.length - 1])) label.pop();
        var sen = toSen(weak ? tok + '0' : tok);
        if (sen === null) return null;
        return { label: label.join(' ').trim(), sen: sen, weak: weak };
      }
      if (!isTrailingJunk(tokens[idx])) return null;
    }
    return null;
  }

  function kindOf(label) {
    var l = label.toLowerCase();
    if (PAYMENT.test(l)) return 'payment';
    if (SUBTOTAL.test(l)) return 'subtotal';
    if (TAX.test(l)) return 'tax';
    if (SERVICE.test(l)) return 'service';
    if (DISCOUNT.test(l)) return 'discount';
    if (ROUNDING.test(l)) return 'rounding';
    if (TOTAL.test(l)) return 'total';
    return null;
  }

  /** "NASI LEMAK" → "Nasi Lemak", "crispy salmon rolls" → "Crispy Salmon Rolls"; "BH Unicorn" stays. */
  function niceCase(name) {
    var upper = (name.match(/[A-Z]/g) || []).length;
    if (letters(name) && upper >= 0.8 * letters(name)) name = name.toLowerCase(); // mostly CAPS
    return name.replace(/(^|\s)([a-z])/g, function (m, sp, ch) { return sp + ch.toUpperCase(); });
  }

  function tidyName(name) {
    return niceCase(name
      .replace(/[|_=~{}<>\[\]]/g, ' ')
      .replace(/^[^A-Za-z0-9(]+/, '')
      .replace(/^\([A-Z]\)\s*/i, '')        // StoreHub "(P)" tag
      .replace(/^(?:\S{1,2}\s+)?\W?\s*\S{0,2}\(?[Pp]\)\s+/, '') // …misread: "Lop)", "J *(P)"
      .replace(/[\s.:;,\-*~]+$/, '')
      .replace(/\s+/g, ' ')
      .trim());
  }

  /**
   * "2 x Teh Tarik", "Teh Tarik x2", "2 Teh Tarik 3.50", "wv 1 256A. Sirap Bandung", "— 1 £3.LE SIGNATURE"
   * → { name, qty, priceSen }, or null if there is no usable name.
   */
  function parseItem(label, sen, colQty) {
    var name = label, qty = 1, m, unitSen = null;
    if (colQty) {
      // The quantity has its own column ("XLB Chic*10     1     RM29.72"): the name is all text.
      qty = colQty;
      name = tidyName(name.replace(/\s+\d{1,2}$/, ''));
      if (letters(name) < 2) return null;
      return { name: name, qty: qty, priceSen: sen };
    }

    // Unit price just before the line total.
    m = name.match(/^(.*?)\s*@?\s*(\d{1,4}[.,]\d{2})$/);
    if (m && m[1]) { name = m[1]; unitSen = toSen(m[2]); }

    // OCR specks before the quantity / menu-code column ("a |", "R= Sa", "SB").
    var tokens = name.split(' ');
    var firstDigit = tokens.findIndex(function (t) { return /^[^\sA-Za-z0-9]?[A-Za-z]{0,2}\d/.test(t); });
    if (firstDigit > 0 && firstDigit <= 3 &&
        tokens.slice(0, firstDigit).every(function (t) {
          return t.length <= 2 || (t.length <= 4 && /[^A-Za-z0-9]/.test(t)); // "a", "|", "'WN"
        })) {
      name = tokens.slice(firstDigit).join(' ');
    }

    if ((m = name.match(/^(\d{1,3})\s*[xX×*@]\s*(.+)$/))) {
      qty = +m[1]; name = m[2];
    } else if ((m = name.match(/^(.+?)\s*[xX×*@]\s*(\d{1,3})$/))) {
      qty = +m[2]; name = m[1];
    } else if ((m = name.match(/^(.+?)\s+(\d{1,3})$/)) && unitSen && Math.abs(+m[2] * unitSen - sen) <= 1) {
      qty = +m[2]; name = m[1];
    } else if ((m = name.match(/^((?:[^\sA-Za-z0-9]?\d{1,2}\s+){1,3})(\S.*)$/))) {
      // Leading quantity column. OCR sometimes repeats it or adds a stray digit ("1 1 901B.",
      // "2 1 E3.LE", "$2 1 E3.LE"): the number next to the name is the quantity.
      var nums = m[1].trim().split(/\s+/).map(function (t) { return +t.replace(/\D/g, ''); });
      var q = nums[nums.length - 1];
      if (q >= 1 && q <= 20) { qty = q; name = m[2]; }
    }

    // Specks between the quantity and the menu code ("1 Wn B5 CHICKEN"): drop short
    // letter-only bits when a code follows.
    var codeLike = /^[^\sA-Za-z0-9]?[A-Za-z]{0,2}\d/;
    for (var k = 0; k < 2; k++) {
      var tk = name.split(' ');
      if (tk.length > 2 && tk[0].length <= 2 && !/\d/.test(tk[0]) && codeLike.test(tk[1])) name = tk.slice(1).join(' ');
    }

    // Menu code: "256A.", "702A,", "G8.MINERAL", "£3.LE", "C2 ", "B15.", "BV001", "89" (OCR for B9)
    name = name.replace(/^[^\w\s(£€$]+\s*/, '');
    var beforeCode = name;
    name = name
      .replace(/^[^\sA-Za-z0-9]?[A-Za-z]{0,2}\d[\dA-Za-z]{0,4}[.,!](?=[A-Za-z(])/, '')              // glued
      .replace(/^[^\sA-Za-z0-9]?[A-Za-z]{0,2}\d(?:[\dA-Za-z!|]{0,4}[\d.,!])?\s+(?=[A-Za-z(])/, ''); // spaced

    // "Ice Lemon Tea @3.20 x 3": unit price left over after removing the quantity.
    name = name.replace(/\s*@\s*\d{1,4}[.,]\d{2}$/, '');

    var coded = name !== beforeCode, rawName = name;
    name = tidyName(name);
    if (letters(name) < 2) return null;
    var item = { name: name, qty: qty > 0 ? qty : 1, priceSen: sen };
    // Remembered for fixMissedCodes(), removed before returning the receipt.
    Object.defineProperty(item, '_code', { value: { coded: coded, raw: rawName }, enumerable: false });
    return item;
  }

  /**
   * Most items had a menu code ("B5 CHICKEN…") but some didn't: there the code was probably
   * misread as letters ("BG GARLIC…" for B9). Drop a leading 2-character capital code.
   */
  function fixMissedCodes(items) {
    var withInfo = items.filter(function (it) { return it._code; });
    var coded = withInfo.filter(function (it) { return it._code.coded; }).length;
    if (withInfo.length < 3 || coded < withInfo.length / 2) return;
    withInfo.forEach(function (it) {
      if (it._code.coded) return;
      var m = it._code.raw.match(/^[A-Z][A-Z0-9]\s+([A-Z]{2,}.*)$/);
      if (m && letters(m[1]) >= 4) it.name = tidyName(m[1]);
    });
  }

  /**
   * "Set3 Kimchi fried rice 18.90 1 RM 18.90" → { label, qty: 1, sen: 1890 }.
   * The amount column is used when readable, otherwise price × qty. Price 0.00 lines
   * ("L Beef 0.00 1 RM 0.00") are options of the item above → sen 0.
   */
  var COLUMNS = /^(.*?[A-Za-z].*?)\s+(\d{1,4}[.,]\d{2})\s+(\d{1,3})(?=\s|$)(.*)$/;
  function splitColumns(line) {
    var m = line.match(COLUMNS);
    if (!m || !hasLongWord(m[1]) || kindOf(m[1])) return null;
    var unit = toSen(m[2]), qty = +m[3];
    if (!qty) return null;
    var amount = null;
    var rest = m[4].trim().split(' ');
    for (var i = 0; i < rest.length; i++) {
      var t = fixNumber(rest[i]);
      if (PRICE_TOKEN.test(t) && /\d/.test(t)) { amount = toSen(t); break; }
    }
    if (amount === null && qty > 1) return null; // "38.90 109": a stray number, not a quantity
    return { label: m[1], qty: qty, sen: unit === 0 ? 0 : (amount !== null ? amount : unit * qty) };
  }

  /** "16.00 1 0.00" or "" – the numbers row of an item whose name is on an earlier line. */
  function isNumbersRow(label) {
    var rest = label.replace(/\d+[.,]\d{2}/g, '');
    return letters(label) < 2 || (PRICE_IN_TEXT.test(label) && letters(rest) < 4);
  }

  /** Pick the item name from the unpriced lines above a numbers row. */
  function pickPendingName(pending, haveItems) {
    var c = pending.filter(function (l) { return hasLongWord(l) && !kindOf(l); });
    for (var i = c.length - 1; i >= 0; i--) if (/^[*+•]/.test(c[i])) return c[i];
    // Without a bullet, only trust this layout once items have been found.
    return haveItems ? c[0] : null;
  }

  function hasLongWord(s) { return /[A-Za-z]{4,}/.test(s); }

  // Common menu words. A misread word of 5+ letters one letter away (two for 6+ letters) from
  // exactly one of these, sharing its first or last 3 letters, is corrected: "Anrimp" → "Shrimp".
  // Shorter words are left alone, so real words like "Take" or "Chic" are never "fixed".
  var MENU_WORDS = ('add ais americano apple ayam bandung beef bihun black broth bun buns burger cake canai ' +
    'carbonara chai char charges cheese chicken chilli choc chocolate cincau coffee cold combo crispy ' +
    'curry daging dessert disposable drink dumpling dumplings egg extra fish french fried fries garlic ' +
    'goreng green honey iced ikan jelly juice kambing kampung kari kopi kuey kway laksa lamb large ' +
    'latte lemak lemon lemonade lime limau lychee mamak mango matcha mee milk milo mineral mocha ' +
    'mushroom mutton nasi noodle noodles orange pasta peach plain platter prawn regular rendang rice ' +
    'roll rolls roti salad salmon sambal satay sauce sayur set signature sirap small soup sour spaghetti ' +
    'sandwich shrimp smoothie sparkling special spicy spring squid steak sotong sweet takeaway tarik tauhu tea teh telur teow ' +
    'toast tofu udang vanilla waffle wanton water watermelon wings wonton yuzu cappuccino espresso omelette pancake').split(' ');

  function editDistance(a, b) {
    var prev = [], cur, i, j;
    for (j = 0; j <= b.length; j++) prev[j] = j;
    for (i = 1; i <= a.length; i++) {
      cur = [i];
      for (j = 1; j <= b.length; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      prev = cur;
    }
    return prev[b.length];
  }

  function fixWords(name) {
    return name.replace(/[A-Za-z]{5,}/g, function (word) {
      var w = word.toLowerCase();
      if (MENU_WORDS.indexOf(w) >= 0) return word;
      var limit = w.length >= 6 ? 2 : 1;
      var near = MENU_WORDS.filter(function (d) {
        return d.length >= 5 && Math.abs(d.length - w.length) <= limit &&
          (d.slice(0, 3) === w.slice(0, 3) || d.slice(-3) === w.slice(-3)) && editDistance(w, d) <= limit;
      });
      if (near.length !== 1) return word;
      var fixed = near[0];
      if (word === word.toUpperCase()) return fixed.toUpperCase();
      return /^[A-Z]/.test(word) ? fixed.charAt(0).toUpperCase() + fixed.slice(1) : fixed;
    });
  }

  // "Time:2026/12/01 13.56", "Date 01-12-26 14.05": a date line, not an item.
  var DATE = /\b\d{4}[\/.-]\d{1,2}[\/.-]\d{1,2}\b|\b\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4}\b/;

  // A quantity column between the name and the price, far from both:
  // "XB Chic*10        1          RM29.72". Returns the quantity or 0.
  function quantityColumn(rawLine) {
    var m = String(rawLine).match(/^(?=.*[A-Za-z]{2}).*?\S\s{3,}(\d{1,2})\s{3,}\(?-?(?:R?M\s?)?\d/);
    return m && +m[1] >= 1 && +m[1] <= 50 ? +m[1] : 0;
  }

  /** Restaurant name: the "… Sdn Bhd" company line if there is one, else the first clean header line. */
  function pickName(header) {
    var parts = [];
    header.forEach(function (h) {
      h.split(/\s{3,}/).forEach(function (seg) { seg = cleanLine(seg); if (seg) parts.push(seg); });
    });
    for (var i = 0; i < parts.length; i++) {
      if (!COMPANY.test(parts[i])) continue;
      var n = parts[i]
        .replace(/company\s*name\s*:?/i, '')
        .replace(new RegExp(COMPANY.source + '.*$', 'i'), '')
        .replace(/\(.*?\)/g, ' ');
      n = tidyName(n.split(' ').filter(function (t) { return t.length > 1 || /[A-Za-z]/.test(t); }).join(' '));
      if (letters(n) >= 3) return n;
    }
    for (var j = 0; j < header.length; j++) {
      var line = cleanLine(header[j]);
      var chars = line.replace(/\s/g, '').length;
      if (line.length <= 40 && hasLongWord(line) && !NOT_A_NAME.test(line) && letters(line) >= 0.75 * chars) {
        return tidyName(line);
      }
    }
    return null;
  }

  /**
   * parseReceipt(ocrText) → { name, items: [{name, qty, priceSen}], charges: {subtotal, service, tax, discount, rounding, total} }
   * Charge values are sen, or null when not found. Discount is positive; rounding keeps its sign.
   */
  function parseReceipt(text) {
    var raw = String(text || '').split(/\r?\n/);
    var items = [];
    var header = [];
    var pending = [];
    var totals = [];
    var itemsDone = false;
    var c = { subtotal: null, service: null, tax: null, discount: null, rounding: null, total: null };
    var add = function (key, sen) { c[key] = (c[key] || 0) + sen; };
    var sumItems = function () { return items.reduce(function (a, it) { return a + it.priceSen; }, 0); };

    var payments = [];
    var loose = []; // unlabelled amounts after the subtotal (labels OCR couldn't read)

    raw.forEach(function (rawLine) {
      var line = cleanLine(rawLine);
      if (!line) return;

      if (!itemsDone) {
        var col = splitColumns(line);
        if (col) {
          pending = [];
          if (col.sen <= 0) return;
          var ci = parseItem(col.label, col.sen);
          if (ci) { ci.qty = col.qty; items.push(ci); }
          return;
        }
      }

      var p = splitPrice(line);
      if (!p) {
        if (!items.length && header.length < 20) header.push(rawLine);
        if (!itemsDone) pending.push(line);
        return;
      }

      var kind = kindOf(p.label);
      if (kind && !itemsDone && items.length && (kind === 'subtotal' || kind === 'total')) {
        // A bulleted item name ("*(P) Take Away Charges") whose price row OCR couldn't read:
        // keep the item with no price so it can be filled in, rather than losing it.
        var orphan = pending.filter(function (l) { return /^[*+•«]/.test(l) && hasLongWord(l) && !kindOf(l); }).pop();
        if (orphan) {
          var on = tidyName(orphan);
          if (letters(on) >= 4) items.push({ name: on, qty: 1, priceSen: 0 });
        }
      }
      if (kind) pending = [];
      // Service/tax lines after the total belong to a summary ("SST @ 6% 102.00 6.12") when the
      // charge was already read; a "tax" as large as a third of the subtotal is the taxable amount.
      function isRealCharge(k, sen) {
        if (totals.length && c[k] !== null) return false;
        var base = c.subtotal !== null ? c.subtotal : sumItems();
        return !(base > 0 && sen > base * 0.3);
      }
      switch (kind) {
        case 'payment': payments.push(Math.abs(p.sen)); return;
        case 'subtotal': if (c.subtotal === null) c.subtotal = Math.abs(p.sen); itemsDone = true; return;
        case 'tax':
        case 'service':
          if (!isRealCharge(kind, Math.abs(p.sen))) return;
          add(kind, Math.abs(p.sen)); return;
        case 'discount': add('discount', Math.abs(p.sen)); return;
        case 'rounding': add('rounding', p.sen); return;
        case 'total': totals.push(Math.abs(p.sen)); itemsDone = true; return;
      }
      if (itemsDone && !p.weak && !payments.length) loose.push(p.sen);
      if (itemsDone || p.weak) return; // priced lines after the totals are payment info or noise
      if (DATE.test(p.label)) { pending = []; return; }

      if (p.sen < 0) { add('discount', -p.sen); pending = []; return; }

      if (isNumbersRow(p.label)) {
        var nm = pickPendingName(pending, items.length > 0);
        pending = [];
        if (!nm || p.sen === 0) return;
        var q = p.label.match(/(?:^|\s)(\d{1,3})(?=\s|$)/);
        var n = tidyName(nm);
        if (letters(n) >= 2) items.push({ name: n, qty: q ? +q[1] : 1, priceSen: p.sen });
        return;
      }
      pending = [];
      if (p.sen === 0) return;

      // An unlabelled (or unreadable) line worth about the sum of the items is the subtotal.
      if (c.subtotal === null && items.length >= 3 && !hasLongWord(p.label)) {
        var sum = sumItems();
        if (p.sen >= sum * 0.95 && p.sen <= sum * 1.15) { c.subtotal = p.sen; itemsDone = true; return; }
      }

      var item = parseItem(p.label, p.sen, quantityColumn(rawLine));
      if (item) items.push(item);
    });

    if (totals.length) {
      c.total = totals[totals.length - 1];
      // "Total 34.40 … Grand Total 39.90": the first total is really the subtotal.
      if (c.subtotal === null && totals.length > 1) c.subtotal = totals[0];
      // A "total" smaller than the subtotal is a misread line, not the total.
      var floor = (c.subtotal || 0) - (c.discount || 0);
      if (c.total < floor) {
        c.total = Math.max.apply(null, totals);
        if (c.total < floor) c.total = null;
      }
    }

    // Rounding printed with a dash OCR can't read ("— RM 0.02" → "~RM 0.02"): the total says which way.
    if (c.rounding && c.total !== null && c.subtotal !== null) {
      var off = expectedTotal(c) - c.total;
      if (Math.abs(off - 2 * c.rounding) <= 1) c.rounding = -c.rounding;
    }

    fillUnlabelled(c, loose);

    // Grand total unreadable, but the card/cash line shows the amount paid: use it if it adds up.
    if (c.total === null && c.subtotal !== null) {
      var expected = expectedTotal(c);
      var paid = payments.find(function (v) { return Math.abs(v - expected) <= 1; });
      if (paid !== undefined) c.total = paid;
    }

    fixMissedCodes(items);
    items.forEach(function (it) { it.name = fixWords(it.name); });
    return { name: pickName(header), items: items, charges: c };
  }

  /**
   * The labels under the subtotal were unreadable ("557 or RM7 44", "aren M131 50") but the
   * amounts were read. The largest is the total; a few sen is rounding; about 10% of the
   * subtotal is service, anything else tax. Used only when it all adds up to that total.
   */
  function fillUnlabelled(c, loose) {
    if (c.subtotal === null || !loose.length || c.tax !== null || c.service !== null) return;
    var sub = c.subtotal;
    var total = c.total;
    var bigs = loose.filter(function (v) { return v >= sub && v <= sub * 1.5; });
    if (total === null && bigs.length) total = Math.max.apply(null, bigs);
    if (total === null) return;
    var t = { subtotal: sub, service: null, tax: null, discount: c.discount, rounding: c.rounding, total: total };
    var roundingSeen = false;
    loose.forEach(function (v) {
      if (v === total || v === sub || v <= 0 || v >= sub * 0.3) return;
      if (v <= 9) { roundingSeen = true; return; }
      var key = Math.abs(v / sub - 0.10) <= 0.006 && t.service === null ? 'service' : t.tax === null ? 'tax' : 'service';
      if (t[key] === null) t[key] = v;
    });
    if (t.tax === null && t.service === null) return;
    // A rounding line was there but its digits are doubtful ("RMo.07" for 0.02): the total decides.
    if (roundingSeen && t.rounding === null) {
      var gap = total - expectedTotal(t);
      if (Math.abs(gap) <= 4) t.rounding = gap;
    }
    if (Math.abs(expectedTotal(t) - total) > 1) return;
    c.service = t.service; c.tax = t.tax; c.rounding = t.rounding; c.total = total;
  }

  function expectedTotal(c) {
    return (c.subtotal || 0) + (c.service || 0) + (c.tax || 0) - (c.discount || 0) + (c.rounding || 0);
  }

  /**
   * How trustworthy is a parse? Used to choose between two OCR readings of the same photo.
   * consistent = items add up to the subtotal and the charges add up to the total.
   */
  function scoreParse(r) {
    var c = r.charges;
    var sum = r.items.reduce(function (a, it) { return a + it.priceSen; }, 0);
    var itemsMatch = c.subtotal !== null && r.items.length > 0 && Math.abs(sum - c.subtotal) <= 1;
    var totalMatch = c.total !== null && c.subtotal !== null && Math.abs(expectedTotal(c) - c.total) <= 1;
    var score = (r.items.length ? 1 : 0) + (c.subtotal !== null ? 1 : 0) + (c.total !== null ? 1 : 0) +
      (itemsMatch ? 4 : 0) + (totalMatch ? 3 : 0) + (c.service !== null ? 0.5 : 0) + (c.tax !== null ? 0.5 : 0);
    return { score: score, consistent: itemsMatch && totalMatch };
  }

  function itemsMatchSubtotal(r) {
    var sum = r.items.reduce(function (a, it) { return a + it.priceSen; }, 0);
    return r.charges.subtotal !== null && r.items.length > 0 && Math.abs(sum - r.charges.subtotal) <= 1;
  }

  function chargesMatchTotal(r) {
    var c = r.charges;
    return c.total !== null && c.subtotal !== null && Math.abs(expectedTotal(c) - c.total) <= 1;
  }

  /**
   * Combine two readings of the same photo. When both agree on the subtotal, the items can come
   * from the reading whose items add up, and the charges from the one whose charges add up.
   * Otherwise the reading with the better score wins.
   */
  /**
   * Neither reading adds up: take items the other reading found that this one missed
   * (different name). Allow a small overshoot of the subtotal: another item may be misread,
   * and the "doesn't add up" warning stays so it can be checked.
   */
  function addMissedItems(items, others, subtotal) {
    var key = function (n) { return n.toLowerCase().replace(/[^a-z]/g, '').slice(0, 10); };
    var have = items.map(function (it) { return key(it.name); });
    var sum = items.reduce(function (t, it) { return t + it.priceSen; }, 0);
    var out = items.slice();
    others.forEach(function (it) {
      var k = key(it.name);
      if (k.length < 4 || have.some(function (h) { return h.indexOf(k.slice(0, 6)) >= 0 || k.indexOf(h.slice(0, 6)) >= 0; })) return;
      if (!hasLongWord(it.name) || sum + it.priceSen > subtotal * 1.05 + 1) return;
      out.push(it); have.push(k); sum += it.priceSen;
    });
    return out;
  }

  function mergeReadings(a, b) {
    var best = scoreParse(b).score > scoreParse(a).score ? b : a;
    var other = best === a ? b : a;
    if (a.charges.subtotal === null || a.charges.subtotal !== b.charges.subtotal) return best;
    var items = itemsMatchSubtotal(best) ? best.items : itemsMatchSubtotal(other) ? other.items :
      addMissedItems(best.items, other.items, a.charges.subtotal);
    var charges = chargesMatchTotal(best) ? best.charges : chargesMatchTotal(other) ? other.charges : best.charges;
    return { name: a.name || b.name, items: items, charges: charges };
  }

  /**
   * How clean an item name looks: menu words and real-looking words count for it; leftover
   * codes ("256A.", "C1.le"), stray digits, odd symbols and loose letters count against it.
   */
  function nameScore(name) {
    var tokens = String(name).split(/\s+/).filter(Boolean);
    var mixed = /[a-z]/.test(name) && /[A-Z]/.test(name);
    return tokens.reduce(function (sum, tok) {
      if (/[^A-Za-z0-9*()'&\-\/.,]/.test(tok)) return sum - 3;       // odd symbols
      if (/^\d|\d[.,]/.test(tok)) return sum - 3;                      // code or stray digit
      var core = tok.replace(/[^A-Za-z]/g, '');
      if (MENU_WORDS.indexOf(core.toLowerCase()) >= 0) return sum + 6;
      if (core.length <= 2) return sum - 1;                               // loose letters
      if (mixed && core === core.toUpperCase()) return sum - 1;           // "UTA" in "Yuzu Lei UTA"
      return sum + (/[aeiouy]/i.test(core) ? core.length : 1);
    }, 0);
  }

  /**
   * Item names from a second, straightened reading (better letters on tilted photos), matched
   * by price: used unless they look worse than the names we have. Prices, quantities and
   * totals are never taken from it. Only prices that occur once in both lists are matched.
   */
  function betterNames(items, others) {
    var count = function (list, sen) { return list.filter(function (it) { return it.priceSen === sen; }).length; };
    return items.map(function (it) {
      if (!it.priceSen || count(items, it.priceSen) !== 1 || count(others, it.priceSen) !== 1) return it;
      var o = others.find(function (x) { return x.priceSen === it.priceSen; });
      if (!o || o.name === it.name || letters(o.name) < 3) return it;
      if (nameScore(o.name) < nameScore(it.name) - 1) return it;
      var copy = {};
      Object.keys(it).forEach(function (k) { copy[k] = it[k]; });
      copy.name = o.name;
      return copy;
    });
  }

  var ReceiptParser = { parseReceipt: parseReceipt, scoreParse: scoreParse, mergeReadings: mergeReadings, betterNames: betterNames, nameScore: nameScore, splitPrice: splitPrice, parseItem: parseItem };

  if (typeof module !== 'undefined' && module.exports) module.exports = ReceiptParser;
  else root.ReceiptParser = ReceiptParser;
})(typeof window !== 'undefined' ? window : this);
