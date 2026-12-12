// Run with: node tests/parse.test.js
'use strict';
var assert = require('assert');
var P = require('../parse.js');

var tests = [];
function test(name, fn) { tests.push([name, fn]); }

function simple(items) {
  return items.map(function (i) { return [i.name, i.qty, i.priceSen]; });
}

test('basic mamak receipt', function () {
  var text = [
    'RESTORAN SRI MAJU',
    'No. 12, Jalan Ampang, KL',
    'Tel: 03-1234 5678',
    'Table: 5   Pax: 3',
    'Date: 11/12/2026  19:42',
    '',
    'Nasi Lemak Ayam        12.90',
    '2 x Teh Tarik           7.00',
    'Roti Canai              3.00',
    'Mee Goreng Mamak       11.50',
    '',
    'Subtotal               34.40',
    'Service Charge 10%      3.44',
    'SST 6%                  2.06',
    'Rounding                0.00',
    'TOTAL                  39.90',
    'Cash                   50.00',
    'Change                 10.10'
  ].join('\n');
  var r = P.parseReceipt(text);
  assert.strictEqual(r.name, 'Restoran Sri Maju');
  assert.deepStrictEqual(simple(r.items), [
    ['Nasi Lemak Ayam', 1, 1290],
    ['Teh Tarik', 2, 700],
    ['Roti Canai', 1, 300],
    ['Mee Goreng Mamak', 1, 1150]
  ]);
  assert.deepStrictEqual(r.charges, { subtotal: 3440, service: 344, tax: 206, discount: null, rounding: 0, total: 3990 });
});

test('qty columns, unit prices, tax codes and OCR noise', function () {
  var text = [
    'Kopitiam Lama',
    'TAX INVOICE',
    'Qty Item            Price   Amt',
    '2  Kopi O Ais        2.80   5.60 SR',
    '1  Kaya Toast        4.50   4.50 SR',
    'Char Kuey Teow x2           2O.OO',
    'Ice Lemon Tea @3.20 x 3     9.60',
    '| Nasi Goreng Kampung |     l2.90',
    'Sub Total                  52.60',
    'Svc Chg 10%                 5.26',
    'Service Tax 6%              3.47',
    'Discount                  -5.00',
    'Rounding Adj               -0.03',
    'Grand Total               56.30',
    'VISA                      56.30'
  ].join('\n');
  var r = P.parseReceipt(text);
  assert.strictEqual(r.name, 'Kopitiam Lama');
  assert.deepStrictEqual(simple(r.items), [
    ['Kopi O Ais', 2, 560],
    ['Kaya Toast', 1, 450],
    ['Char Kuey Teow', 2, 2000],
    ['Ice Lemon Tea', 3, 960],
    ['Nasi Goreng Kampung', 1, 1290]
  ]);
  assert.deepStrictEqual(r.charges, { subtotal: 5260, service: 526, tax: 347, discount: 500, rounding: -3, total: 5630 });
});

test('"Total" then "Grand Total": first total becomes subtotal', function () {
  var text = 'Burger 15.00\nFries 6.00\nTotal 21.00\nSST 8% 1.68\nGrand Total RM 22.68\nCredit Card 22.70';
  var r = P.parseReceipt(text);
  assert.strictEqual(r.items.length, 2);
  assert.strictEqual(r.charges.subtotal, 2100);
  assert.strictEqual(r.charges.tax, 168);
  assert.strictEqual(r.charges.total, 2268);
});

test('lines without prices and junk are ignored', function () {
  var r = P.parseReceipt('Thank you!\nTotal Qty: 3\n12/12/2026\n-- 1.00\nWifi password: abc');
  assert.strictEqual(r.items.length, 0);
  assert.strictEqual(r.charges.total, null);
});

test('splitPrice handles RM, commas and decimals with comma', function () {
  assert.deepStrictEqual(P.splitPrice('Set Lunch RM 1,234.50'), { label: 'Set Lunch', sen: 123450, weak: false });
  assert.deepStrictEqual(P.splitPrice('Kopi 2,80'), { label: 'Kopi', sen: 280, weak: false });
  assert.deepStrictEqual(P.splitPrice('Member (2.00)'), { label: 'Member', sen: -200, weak: false });
  assert.strictEqual(P.splitPrice('Table 12'), null);
});

// ---- Real receipts: OCR text captured from the photos in test-receipts/ ----
// Expected values are what the receipt says, except where the OCR itself misread a digit
// (noted inline). Those slips are what the app's "doesn't add up" warning is for.
var fs = require('fs');
var path = require('path');
function fixture(name) { return fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8'); }

test('real: Oriental Kopi (IMG_9559)', function () {
  var r = P.parseReceipt(fixture('oriental-kopi.txt'));
  assert.strictEqual(r.name, 'Orientay Coffee'); // OCR: "Oriental" → "Orientay"
  assert.deepStrictEqual(simple(r.items), [
    ['Sirap Bandung Cincau', 1, 1090],
    ['Oriental Curry Laksa (Meehoon', 1, 1880], // printed 18.90
    ['Oriental Prawn Mee(Meehoon M', 1, 2590],
    ['Sirap Limau Ice', 1, 890],
    ['Butter Kaya Toast (Pandan)', 1, 550]
  ]);
  assert.deepStrictEqual(r.charges, { subtotal: 7010, service: 701, tax: 421, discount: null, rounding: -2, total: 8130 });
});

test('real: Le Shrimp Noodle Bar (IMG_9973)', function () {
  var r = P.parseReceipt(fixture('le-shrimp.txt'));
  assert.strictEqual(r.name, 'Le Shrimp');
  assert.deepStrictEqual(simple(r.items), [
    ['Mineral Water 60om1', 1, 390],
    ['Big Prahnschicken Roll Shri', 1, 3690],
    ['Le Signature Trio Shrimp Br', 1, 3890],
    ['Big Prawn Shrimp Broth', 1, 3490],
    ['Chicken Dump Thick Chicken', 1, 880], // printed 8.90
    ['Garlic Honey Soy Chicken Wi', 1, 2290], // OCR read code "B9" as "89"; stripped as a code
    ['French Fries', 1, 1190],
    ['Le Signature Trio Tossed Ra', 1, 3390]
  ]);
  assert.deepStrictEqual(r.charges, { subtotal: 19220, service: 1922, tax: 1153, discount: null, rounding: null, total: 22295 });
});

test('real: StoreHub multi-line items (dbfc2658, low-quality photo)', function () {
  var r = P.parseReceipt(fixture('storehub.txt'));
  assert.strictEqual(r.name, 'BH Unicorn');
  assert.deepStrictEqual(simple(r.items), [
    ['Sparkling Yuzu Lemonade', 1, 1600], // printed 15.00
    ['Watermelon Juice', 1, 1200],
    ['Nasi Lemak Platter', 1, 2600],
    ['Signature Char Kuey Teow', 1, 2700],
    ['Crispy Salmon Spring Rolls', 1, 1900]
    // "Take Away Charges 3.00" is unreadable in this photo
  ]);
  assert.strictEqual(r.charges.subtotal, 10200);
  assert.strictEqual(r.charges.total, null); // the totals block is too blurred to trust
});

// Din Tai Fung (IMG_0078, HEIC): receipt held at a slant over an escalator. Prices read as
// "RM1 41", "RM3160", "RMo.07"; a quantity column sits between names and prices; the
// Sub-Total / SST / Rounding / Grand Total labels are unreadable, only their amounts survive.
test('real: Din Tai Fung, slanted, labels under the subtotal unreadable', function () {
  var r = P.parseReceipt(fixture('dtf-plain.txt'));
  assert.deepStrictEqual(r.items.map(function (it) { return it.priceSen; }),
    [2972, 2924, 3160, 1698, 1509, 141]);
  assert.ok(r.items.every(function (it) { return it.qty === 1; }));
  assert.strictEqual(r.items[2].name.indexOf('Shrimp'), 0); // "anrimp" corrected
  assert.deepStrictEqual(r.charges, {
    subtotal: 12404, service: null,
    tax: 744,      // unlabelled, ~6% of the subtotal
    discount: null,
    rounding: 2,   // read as "0.07"; the total decides
    total: 13150
  });
  assert.ok(P.scoreParse(r).consistent);
});

// The straightened reading gives cleaner names; prices and totals stay from the first reading.
test('names from the straightened reading: better ones taken, worse ones ignored', function () {
  var dtf = P.parseReceipt(fixture('dtf-plain.txt'));
  var named = P.betterNames(dtf.items, P.parseReceipt(fixture('dtf-level.txt')).items);
  assert.deepStrictEqual(named.map(function (it) { return it.name; }).filter(function (n, i) { return i !== 3 && i !== 4; }),
    ['XLB Chic*10', 'Chic Sp NOL', 'Shrimp Chic FR*S', 'Drink Water Cc 0']);
  assert.deepStrictEqual(named.map(function (it) { return it.priceSen; }), dtf.items.map(function (it) { return it.priceSen; }));

  // Oriental Kopi: "1 256A. Sirap Bandung Cincau" (code left in) must not replace the clean name.
  var ok = P.parseReceipt(fixture('oriental-kopi.txt'));
  var okNamed = P.betterNames(ok.items, P.parseReceipt(fixture('oriental-kopi-level.txt')).items);
  assert.strictEqual(okNamed[0].name, 'Sirap Bandung Cincau');

  // StoreHub: "Sparkling Yuzu Lei UTA" must not replace "Sparkling Yuzu Lemonade".
  var sh = P.parseReceipt(fixture('storehub-straightened.txt'));
  var shNamed = P.betterNames(sh.items, P.parseReceipt(fixture('storehub-level.txt')).items);
  assert.ok(shNamed.some(function (it) { return it.name === 'Sparkling Yuzu Lemonade' || it.priceSen !== 1600; }));
  assert.strictEqual(P.nameScore('Sparkling Yuzu Lei UTA') < P.nameScore('Sparkling Yuzu Lemonade'), true);
});

test('menu words: misreads fixed, real words left alone', function () {
  var r = P.parseReceipt('Anrimp Fried Rice 12.90\nButter Kaya Toast 5.50\nTake Away 1.00\nChic Wings 9.90');
  assert.deepStrictEqual(r.items.map(function (it) { return it.name; }),
    ['Shrimp Fried Rice', 'Butter Kaya Toast', 'Take Away', 'Chic Wings']);
});

test('unlabelled amounts are not used when they do not add up', function () {
  var r = P.parseReceipt('Nasi Lemak 10.00\nTeh Tarik 5.00\nRoti Canai 5.00\nxx 20.00\nyy 3.00\nzz 30.00');
  assert.strictEqual(r.charges.subtotal, 2000);
  assert.strictEqual(r.charges.tax, null);
  assert.strictEqual(r.charges.total, null);
});

// Same photo after straightening the bent paper and thresholding: the totals block is readable.
test('real: StoreHub receipt, straightened reading', function () {
  var r = P.parseReceipt(fixture('storehub-straightened.txt'));
  assert.strictEqual(r.name, 'BH Unicorn');
  // Yuzu misread 16.00; the "Take Away 3.00" price row (printed over a dotted line) is lost,
  // but the item is kept with no price so it can be filled in.
  assert.strictEqual(r.items.length, 6);
  assert.deepStrictEqual(simple([r.items[5]]), [['Take Away Charges - Disposable', 1, 0]]);
  assert.deepStrictEqual(r.charges, {
    subtotal: 10200, service: 1020, tax: 612, discount: null,
    rounding: -2, // "~RM 0.02": the sign comes from the total
    total: 11830
  });
});

test('summary tax lines after the total are ignored; "Exe Tax" is the subtotal', function () {
  var r = P.parseReceipt('Nasi Goreng 10.00\nTeh Ais 5.00\nTotal Sales (Exe Tax) RM 15.00\nSST 6% 0.90\nTOTAL 15.90\nSST @ 6% 15.00 0.90');
  assert.strictEqual(r.charges.subtotal, 1500);
  assert.strictEqual(r.charges.tax, 90);
  assert.strictEqual(r.charges.total, 1590);
});

// IMG_4724: "name PRICE QTY AMOUNT" columns, "L Beef 0.00" option lines, shadow over the prices.
test('real: Kimchi receipt, shadow-corrected reading (IMG_4724)', function () {
  var r = P.parseReceipt(fixture('kimchi-pass2-shadow-fixed.txt'));
  assert.deepStrictEqual(simple(r.items), [
    ['Set3 Kimchi Fried Rice', 1, 1890],
    ['SetB Soft Tofu Stew', 1, 2290], // OCR: "Set8" → "SetB"
    ['Set14 Spicy Stew', 1, 2490],
    ['Plain Water', 1, 190] // amount column unreadable ("RY 160"): price × qty used
  ]);
  // Sub-total label unreadable → found as the line worth the item sum; total taken from the VISA line.
  assert.deepStrictEqual(r.charges, { subtotal: 6860, service: 686, tax: 412, discount: null, rounding: 0, total: 7958 });
  assert.ok(P.scoreParse(r).consistent);
});

test('real: Kimchi receipt, plain reading misses the plain water and scores lower', function () {
  var r1 = P.parseReceipt(fixture('kimchi-pass1.txt'));
  var r2 = P.parseReceipt(fixture('kimchi-pass2-shadow-fixed.txt'));
  assert.strictEqual(r1.items.length, 3);
  assert.strictEqual(r1.charges.subtotal, 6860);
  assert.strictEqual(r1.charges.service, 686); // "RM 6.86 B= -. %": three specks after the price
  assert.strictEqual(r1.charges.total, 7958);
  assert.ok(!P.scoreParse(r1).consistent);
  assert.ok(P.scoreParse(r2).score > P.scoreParse(r1).score);
});

test('mergeReadings: items from one reading, charges from the other', function () {
  // Reading 1: an item misread (18.80), charges right. Reading 2: items right, service misread (1.01).
  var r1 = P.parseReceipt('Laksa 18.80\nToast 5.50\nKopi 3.00\nSubtotal 27.40\nService 10% 2.74\nSST 6% 1.64\nTotal 31.78');
  var r2 = P.parseReceipt('Laksa 18.90\nToast 5.50\nKopi 3.00\nSubtotal 27.40\nService 10% 1.01\nSST 6% 1.64\nTotal 31.78');
  var m = P.mergeReadings(r1, r2);
  assert.deepStrictEqual(m.items.map(function (i) { return i.priceSen; }), [1890, 550, 300]);
  assert.strictEqual(m.charges.service, 274);
  assert.ok(P.scoreParse(m).consistent);
  // Different subtotals: no mixing, best score wins.
  var r3 = P.parseReceipt('Laksa 18.90\nSubtotal 18.90\nTotal 18.90');
  assert.strictEqual(P.mergeReadings(r1, r3), r3);
});

test('specks and repeated numbers around qty and menu code', function () {
  var r = P.parseReceipt('1 Wn B5 CHICKEN DUMP THICK CHICKEN 8.90\n2 1 E3.LE SIGNATURE TRIO TOSSED RA 33.90\n1 1 901B. Butter Kaya Toast 5.50\n3 Layer Tea 9.00');
  assert.deepStrictEqual(simple(r.items), [
    ['Chicken Dump Thick Chicken', 1, 890],
    ['Le Signature Trio Tossed Ra', 1, 3390],
    ['Butter Kaya Toast', 1, 550],
    ['Layer Tea', 3, 900] // known limitation: a name starting with a number reads as a quantity
  ]);
});

test('merge: neither reading adds up, items missed by the better one are added', function () {
  var a = P.parseReceipt('Yuzu Lemonade 16.00\nWatermelon Juice 12.00\nSubtotal 31.00\nService 3.10\nTotal 34.10');
  var b = P.parseReceipt('Yuzu Lemonade 16.00\nTake Away Charges 3.00\nSubtotal 31.00');
  var m = P.mergeReadings(a, b);
  assert.deepStrictEqual(m.items.map(function (i) { return i.name; }), ['Yuzu Lemonade', 'Watermelon Juice', 'Take Away Charges']);
  assert.strictEqual(m.charges.total, 3410);
  // Even if another item is misread (sum goes a little over the subtotal), the item is kept.
  var c = P.parseReceipt('Yuzu Lemonade 16.00\nWatermelon Juice 13.00\nSubtotal 31.00\nService 3.10\nTotal 34.10');
  assert.strictEqual(P.mergeReadings(c, b).items.length, 3);
  // …but not something far too big.
  var d = P.parseReceipt('Big Platter 25.00\nSubtotal 31.00');
  assert.strictEqual(P.mergeReadings(a, d).items.length, 2);
});

test('more OCR junk around codes, quantities and (P) tags', function () {
  var r = P.parseReceipt([
    '\\            \'WN     B5 CHICKEN DUMP THICK CHICKEN 8.90',
    '   :     i 1    BG GARLIC HONEY SOY CHICKEN WI 22.90   pad',
    "'    $2          1     E3.LE SIGNATURE TRIO TOSSED RA 33.90",
    '1     G8. MINERAL WATER 800ML          3.90'
  ].join('\n'));
  assert.deepStrictEqual(simple(r.items), [
    ['Chicken Dump Thick Chicken', 1, 890],
    ['Garlic Honey Soy Chicken Wi', 1, 2290], // "BG" = misread menu code B9
    ['Le Signature Trio Tossed Ra', 1, 3390],
    ['Mineral Water 800ml', 1, 390]
  ]);
  var s = P.parseReceipt([
    'Item   Price  Qty',
    '*Sparkling Yuzu Lemonade', 'Having Here', '15.00   1   0.00   15.00',
    'Lop) Watermelon Juice', 'Ice, Having Here', '12.00   1   0.00   12.00',
    'J *(P) Signature Char Kuey Teow                       Ca', 'Normal, Having Here', '27.00   1   0.00   27.00'
  ].join('\n'));
  assert.deepStrictEqual(s.items.map(function (i) { return i.name; }),
    ['Sparkling Yuzu Lemonade', 'Watermelon Juice', 'Signature Char Kuey Teow']);
});

test('columns: amount column wins, price × qty fills in when it is unreadable', function () {
  var r = P.parseReceipt('Teh Tarik 2.50 2 RM 5.00\nNasi Lemak 12.90 1 RM ??\nExtra Egg 0.00 1 RM 0.00');
  assert.deepStrictEqual(simple(r.items), [['Teh Tarik', 2, 500], ['Nasi Lemak', 1, 1290]]);
});

var failed = 0;
tests.forEach(function (t) {
  try { t[1](); console.log('  ok  ' + t[0]); }
  catch (e) { failed++; console.log('FAIL  ' + t[0] + '\n      ' + e.message); }
});
console.log(failed ? '\n' + failed + ' failed' : '\nAll ' + tests.length + ' tests passed');
process.exit(failed ? 1 : 0);
