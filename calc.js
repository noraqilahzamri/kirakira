/*
 * Split Receipt – calculation logic.
 * Pure functions only: no DOM, no storage. All money is handled in sen (integer cents).
 * Works in the browser (window.Calc) and in Node (module.exports) for tests.
 */
(function (root) {
  'use strict';

  /** Parse "12.90", "RM 1,234.50", 12.9 → sen (integer). Empty or invalid → null. */
  function toSen(value) {
    if (value === null || value === undefined) return null;
    var s = String(value).replace(/[^0-9.\-]/g, '');
    if (s === '' || s === '.' || s === '-' || s === '-.') return null;
    var n = Number(s);
    if (!isFinite(n)) return null;
    return Math.round(n * 100 + (n >= 0 ? 1e-7 : -1e-7));
  }

  /** "÷ [ ]" input → number of people. Empty, 0 or junk counts as 1. No upper limit. */
  function divisor(value) {
    var n = parseInt(String(value === null || value === undefined ? '' : value).replace(/\D/g, ''), 10);
    return n > 0 ? n : 1;
  }

  /** Malaysian cash rounding to the nearest 5 sen. */
  function round5(sen) {
    return Math.round(sen / 5) * 5;
  }

  /** 1290 → "12.90", -5 → "-0.05" */
  function formatAmount(sen) {
    var v = Math.round(sen || 0);
    var sign = v < 0 ? '-' : '';
    return sign + (Math.abs(v) / 100).toFixed(2);
  }

  /** 1290 → "RM 12.90" */
  function formatRM(sen) {
    var v = Math.round(sen || 0);
    return (v < 0 ? '-RM ' : 'RM ') + formatAmount(Math.abs(v));
  }

  function sumItems(items) {
    return (items || []).reduce(function (acc, it) { return acc + (it.priceSen || 0); }, 0);
  }

  function num(v) { return typeof v === 'number' && isFinite(v) ? v : 0; }

  /**
   * My share of a receipt.
   * receipt: { items: [{id, name, qty, priceSen}], charges: {subtotal, service, tax, discount, rounding, total} (sen or null) }
   * mine:    { [itemId]: divisorInput }   – items I ate, with the "÷" value as typed
   *
   * Service, tax and discount are spread in proportion to my share of the item subtotal.
   * The receipt's subtotal is the base when given (it is what the rates were applied to),
   * otherwise the sum of the items.
   */
  function computeMyShare(receipt, mine) {
    var items = (receipt && receipt.items) || [];
    var c = (receipt && receipt.charges) || {};
    mine = mine || {};

    var lines = [];
    var exactItems = 0;
    items.forEach(function (item) {
      if (!Object.prototype.hasOwnProperty.call(mine, item.id)) return;
      var d = divisor(mine[item.id]);
      var portion = num(item.priceSen) / d;
      exactItems += portion;
      lines.push({
        id: item.id,
        name: item.name,
        qty: item.qty || 1,
        priceSen: num(item.priceSen),
        divisor: d,
        portionSen: Math.round(portion)
      });
    });

    var itemsSum = sumItems(items);
    var base = num(c.subtotal) > 0 ? c.subtotal : itemsSum;
    var ratio = base > 0 ? exactItems / base : 0;

    var exactServiceTax = (num(c.service) + num(c.tax)) * ratio;
    var exactDiscount = Math.abs(num(c.discount)) * ratio;

    var rawSen = Math.round(exactItems + exactServiceTax - exactDiscount);
    var itemsSen = Math.round(exactItems);
    var discountSen = Math.round(exactDiscount);
    // Let service + tax absorb sub-sen leftovers so the breakdown always adds up.
    var serviceTaxSen = rawSen - itemsSen + discountSen;

    var totalSen = round5(rawSen);

    return {
      lines: lines,
      itemsSen: itemsSen,
      serviceTaxSen: serviceTaxSen,
      discountSen: discountSen,
      rawSen: rawSen,
      roundingSen: totalSen - rawSen,
      totalSen: totalSen
    };
  }

  /**
   * Sanity checks so OCR / typing mistakes are easy to spot.
   * Returns a list of short warning messages (empty when everything adds up).
   */
  function checkReceipt(receipt) {
    var items = (receipt && receipt.items) || [];
    var c = (receipt && receipt.charges) || {};
    var warnings = [];
    if (!items.length) return warnings;

    var itemsSum = sumItems(items);
    var extras = num(c.service) + num(c.tax) - Math.abs(num(c.discount)) + num(c.rounding);
    var hasSubtotal = typeof c.subtotal === 'number';
    var hasTotal = typeof c.total === 'number';

    if (hasSubtotal && Math.abs(itemsSum - c.subtotal) > 1) {
      warnings.push('Items add up to ' + formatRM(itemsSum) + ', but the subtotal is ' + formatRM(c.subtotal) + '.');
    }
    if (hasTotal) {
      var base = hasSubtotal ? c.subtotal : itemsSum;
      var expected = base + extras;
      if (Math.abs(expected - c.total) > 1) {
        warnings.push((hasSubtotal ? 'Subtotal' : 'Items') + ' plus charges come to ' + formatRM(expected) +
          ', but the total is ' + formatRM(c.total) + '.');
      }
    }
    return warnings;
  }

  /**
   * Friends mode: split a receipt between several people.
   * people: [{id, name}]
   * assign: { [itemId]: [personId, ...] } – an item with several people is split equally among them.
   *
   * Each person pays their items plus a proportional share of service, tax and discount,
   * rounded to 5 sen. When every item has an owner and the receipt has a total, the small
   * leftover from rounding goes to the person paying the most, so the totals match the receipt.
   * A big gap (a misread price) is not pushed onto anyone; checkReceipt() warns about it instead.
   */
  function computeFriendsSplit(receipt, people, assign) {
    var items = (receipt && receipt.items) || [];
    var c = (receipt && receipt.charges) || {};
    people = people || [];
    assign = assign || {};

    var byId = {};
    var rows = people.map(function (p) {
      var row = { id: p.id, name: p.name, items: [], exact: 0 };
      byId[p.id] = row;
      return row;
    });

    var unassigned = [];
    items.forEach(function (item) {
      var owners = (assign[item.id] || []).filter(function (pid) { return byId[pid]; });
      if (!owners.length) { unassigned.push(item); return; }
      var share = num(item.priceSen) / owners.length;
      owners.forEach(function (pid) {
        byId[pid].items.push({ id: item.id, name: item.name, qty: item.qty || 1, priceSen: num(item.priceSen), splitCount: owners.length, shareSen: Math.round(share) });
        byId[pid].exact += share;
      });
    });

    var itemsSum = sumItems(items);
    var base = num(c.subtotal) > 0 ? c.subtotal : itemsSum;
    var extras = num(c.service) + num(c.tax);
    var discount = Math.abs(num(c.discount));

    rows.forEach(function (r) {
      var ratio = base > 0 ? r.exact / base : 0;
      var exactDiscount = discount * ratio;
      r.rawSen = Math.round(r.exact + extras * ratio - exactDiscount);
      r.itemsSen = Math.round(r.exact);
      r.discountSen = Math.round(exactDiscount);
      r.serviceTaxSen = r.rawSen - r.itemsSen + r.discountSen;
      r.totalSen = round5(r.rawSen);
      delete r.exact;
    });

    var sum = rows.reduce(function (a, r) { return a + r.totalSen; }, 0);
    var targetSen = !unassigned.length && typeof c.total === 'number' && rows.length ? c.total : null;
    var adjustedId = null;
    // Only true rounding leftovers are moved; if the receipt itself doesn't add up, leave it visible.
    if (targetSen !== null && targetSen !== sum && !checkReceipt(receipt).length) {
      var diff = targetSen - sum;
      if (Math.abs(diff) <= 3 * rows.length + 5) {
        var payer = rows.reduce(function (a, r) { return r.totalSen > a.totalSen ? r : a; }, rows[0]);
        payer.totalSen += diff;
        adjustedId = payer.id;
        sum = targetSen;
      }
    }
    rows.forEach(function (r) { r.roundingSen = r.totalSen - r.rawSen; });

    return {
      people: rows,
      unassigned: unassigned,
      totalSen: sum,
      targetSen: targetSen,
      matchesReceipt: targetSen !== null && sum === targetSen,
      adjustedId: adjustedId
    };
  }

  var Calc = {
    computeFriendsSplit: computeFriendsSplit,
    toSen: toSen,
    divisor: divisor,
    round5: round5,
    formatAmount: formatAmount,
    formatRM: formatRM,
    sumItems: sumItems,
    computeMyShare: computeMyShare,
    checkReceipt: checkReceipt
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = Calc;
  else root.Calc = Calc;
})(typeof window !== 'undefined' ? window : this);
