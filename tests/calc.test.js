// Run with: node tests/calc.test.js   (optional – the app itself needs no Node)
'use strict';
var assert = require('assert');
var C = require('../calc.js');

var tests = [];
function test(name, fn) { tests.push([name, fn]); }

test('toSen parses amounts', function () {
  assert.strictEqual(C.toSen('12.90'), 1290);
  assert.strictEqual(C.toSen('RM 1,234.50'), 123450);
  assert.strictEqual(C.toSen('1.005'), 101);
  assert.strictEqual(C.toSen(''), null);
  assert.strictEqual(C.toSen('abc'), null);
  assert.strictEqual(C.toSen('-3.00'), -300);
});

test('divisor: empty or 0 counts as 1, no upper limit', function () {
  assert.strictEqual(C.divisor(''), 1);
  assert.strictEqual(C.divisor('0'), 1);
  assert.strictEqual(C.divisor(undefined), 1);
  assert.strictEqual(C.divisor('3'), 3);
  assert.strictEqual(C.divisor('250'), 250);
});

test('round5 follows Malaysian cash rounding', function () {
  assert.strictEqual(C.round5(1901), 1900);
  assert.strictEqual(C.round5(1902), 1900);
  assert.strictEqual(C.round5(1903), 1905);
  assert.strictEqual(C.round5(1904), 1905);
  assert.strictEqual(C.round5(1906), 1905);
  assert.strictEqual(C.round5(1907), 1905);
  assert.strictEqual(C.round5(1908), 1910);
  assert.strictEqual(C.round5(1909), 1910);
});

var receipt = {
  items: [
    { id: 'a', name: 'Nasi Lemak Ayam', qty: 1, priceSen: 1290 },
    { id: 'b', name: 'Teh Tarik', qty: 2, priceSen: 700 },
    { id: 'c', name: 'Roti Canai', qty: 1, priceSen: 300 },
    { id: 'd', name: 'Mee Goreng', qty: 1, priceSen: 1150 }
  ],
  charges: { subtotal: 3440, service: 344, tax: 206, discount: null, rounding: 0, total: 3990 }
};

test('my share with ÷ split and proportional service + tax', function () {
  var r = C.computeMyShare(receipt, { a: '1', b: '2' });
  // items: 12.90 + 7.00/2 = 16.40; extras 5.50 * 16.40/34.40 = 2.622 → raw 19.02 → 19.00
  assert.strictEqual(r.itemsSen, 1640);
  assert.strictEqual(r.rawSen, 1902);
  assert.strictEqual(r.totalSen, 1900);
  assert.strictEqual(r.roundingSen, -2);
  assert.strictEqual(r.itemsSen + r.serviceTaxSen - r.discountSen + r.roundingSen, r.totalSen);
  assert.strictEqual(r.lines[1].portionSen, 350);
  assert.strictEqual(r.lines[1].divisor, 2);
});

test('everyone together pays the receipt total', function () {
  var r = C.computeMyShare(receipt, { a: '', b: '', c: '0', d: '1' });
  assert.strictEqual(r.rawSen, 3990);
  assert.strictEqual(r.totalSen, 3990);
});

test('discount reduces my share proportionally', function () {
  var rc = { items: [{ id: 'x', name: 'A', priceSen: 1000 }, { id: 'y', name: 'B', priceSen: 1000 }],
    charges: { subtotal: 2000, discount: 400 } };
  var r = C.computeMyShare(rc, { x: '1' });
  assert.strictEqual(r.discountSen, 200);
  assert.strictEqual(r.totalSen, 800);
});

test('no subtotal: item sum is the base', function () {
  var rc = { items: [{ id: 'x', name: 'A', priceSen: 1000 }, { id: 'y', name: 'B', priceSen: 3000 }],
    charges: { service: 400 } };
  var r = C.computeMyShare(rc, { x: '1' });
  assert.strictEqual(r.serviceTaxSen, 100);
  assert.strictEqual(r.totalSen, 1100);
});

test('nothing selected → zero', function () {
  var r = C.computeMyShare(receipt, {});
  assert.strictEqual(r.totalSen, 0);
  assert.strictEqual(r.lines.length, 0);
});

test('checkReceipt flags mismatches', function () {
  assert.deepStrictEqual(C.checkReceipt(receipt), []);
  var bad = JSON.parse(JSON.stringify(receipt));
  bad.items[0].priceSen = 1390;
  assert.strictEqual(C.checkReceipt(bad).length, 1);
  bad.charges.total = 4500;
  assert.strictEqual(C.checkReceipt(bad).length, 2);
});

test('formatting', function () {
  assert.strictEqual(C.formatRM(1900), 'RM 19.00');
  assert.strictEqual(C.formatAmount(-2), '-0.02');
  assert.strictEqual(C.formatRM(-5), '-RM 0.05');
});

// ---- Friends mode ----
var people = [{ id: 'p1', name: 'Aina' }, { id: 'p2', name: 'Ben' }, { id: 'p3', name: 'Chen' }];

test('friends: totals add up to the receipt total', function () {
  // Aina: nasi lemak; Ben: mee goreng; teh tarik shared by all 3; roti canai Chen
  var r = C.computeFriendsSplit(receipt, people, { a: ['p1'], b: ['p1', 'p2', 'p3'], c: ['p3'], d: ['p2'] });
  assert.strictEqual(r.unassigned.length, 0);
  var totals = r.people.map(function (p) { return p.totalSen; });
  assert.strictEqual(totals.reduce(function (a, b) { return a + b; }, 0), 3990);
  assert.ok(r.matchesReceipt);
  // Aina: 12.90 + 2.333 = 15.233; extras 5.50 * 15.233/34.40 = 2.436 → 17.67 → 17.65 (+ any leftover)
  assert.strictEqual(r.people[0].rawSen, 1767);
  r.people.forEach(function (p) {
    assert.strictEqual(p.itemsSen + p.serviceTaxSen - p.discountSen + p.roundingSen, p.totalSen);
  });
});

test('friends: leftover rounding goes to one person only', function () {
  var r = C.computeFriendsSplit(receipt, people, { a: ['p1'], b: ['p1', 'p2', 'p3'], c: ['p3'], d: ['p2'] });
  var adjusted = r.people.filter(function (p) { return p.totalSen % 5 !== 0; });
  assert.ok(adjusted.length <= 1);
  if (r.adjustedId) assert.strictEqual(r.adjustedId, r.people.reduce(function (a, p) { return p.totalSen > a.totalSen ? p : a; }).id);
});

test('friends: unassigned items are reported and no adjustment is made', function () {
  var r = C.computeFriendsSplit(receipt, people, { a: ['p1'], d: ['p2'] });
  assert.deepStrictEqual(r.unassigned.map(function (i) { return i.id; }), ['b', 'c']);
  assert.strictEqual(r.targetSen, null);
  assert.strictEqual(r.adjustedId, null);
  assert.strictEqual(r.people[2].totalSen, 0);
});

test('friends: a big mismatch (misread price) is not dumped on one person', function () {
  var bad = JSON.parse(JSON.stringify(receipt));
  bad.charges.total = 4990;
  var r = C.computeFriendsSplit(bad, people, { a: ['p1'], b: ['p2'], c: ['p3'], d: ['p3'] });
  assert.strictEqual(r.adjustedId, null);
  assert.ok(!r.matchesReceipt);
});

test('friends: no leftover is moved when items do not match the subtotal', function () {
  var bad = JSON.parse(JSON.stringify(receipt));
  bad.items[0].priceSen = 1280; // OCR misread 12.90 → 12.80
  var r = C.computeFriendsSplit(bad, people, { a: ['p1'], b: ['p1', 'p2', 'p3'], c: ['p3'], d: ['p2'] });
  assert.strictEqual(r.adjustedId, null);
  r.people.forEach(function (p) { assert.strictEqual(p.totalSen % 5, 0); });
});

test('friends: removed people and items are ignored', function () {
  var r = C.computeFriendsSplit(receipt, people.slice(0, 2), { a: ['p1', 'gone'], b: ['p3'], zzz: ['p1'] });
  assert.strictEqual(r.people[0].items.length, 1);
  assert.strictEqual(r.people[0].items[0].splitCount, 1);
  assert.strictEqual(r.unassigned.length, 3);
});

var failed = 0;
tests.forEach(function (t) {
  try { t[1](); console.log('  ok  ' + t[0]); }
  catch (e) { failed++; console.log('FAIL  ' + t[0] + '\n      ' + e.message); }
});
console.log(failed ? '\n' + failed + ' failed' : '\nAll ' + tests.length + ' tests passed');
process.exit(failed ? 1 : 0);
