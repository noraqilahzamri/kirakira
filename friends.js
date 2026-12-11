/* kirakira – "Split with friends" mode.
 * Separate from the my-share (÷) mode: it keeps its own people and assignments in state.friends.
 */
(function () {
  'use strict';

  var App = window.App;
  var C = window.Calc;
  var $ = function (id) { return document.getElementById(id); };

  var NAMES_KEY = 'splitReceipt.names.v1';
  // Dark enough for white text (WCAG AA) and distinct from each other.
  var COLORS = ['#b5530f', '#0b7a4b', '#2e6a9e', '#7b3fb5', '#b3261e', '#00727a', '#a3166d', '#4a5568'];

  function F() { return App.state().friends; }
  function receipt() { return App.state().receipt; }

  function person(id) {
    return F().people.find(function (p) { return p.id === id; });
  }

  function colorOf(p) { return COLORS[(p && p.color || 0) % COLORS.length]; }

  function initials(name) {
    var parts = name.trim().split(/\s+/);
    return (parts.length > 1 ? parts[0][0] + parts[1][0] : name.slice(0, 2)).toUpperCase();
  }

  // ---------- Remembered names for quick chips ----------

  function recentNames() {
    try { return JSON.parse(localStorage.getItem(NAMES_KEY)) || []; } catch (e) { return []; }
  }

  function rememberName(name) {
    var list = recentNames().filter(function (n) { return n.toLowerCase() !== name.toLowerCase(); });
    list.unshift(name);
    try {
      localStorage.setItem(NAMES_KEY, JSON.stringify(list.slice(0, 12)));
    } catch (e) { /* ignore */ }
  }

  /** Remove a name from the quick-add chips for good ("Me" always stays). */
  function forgetName(name) {
    var list = recentNames().filter(function (n) { return n.toLowerCase() !== name.toLowerCase(); });
    try {
      localStorage.setItem(NAMES_KEY, JSON.stringify(list));
    } catch (e) { /* ignore */ }
  }

  // ---------- People ----------

  function addPerson(name) {
    name = name.trim().replace(/\s+/g, ' ').slice(0, 20);
    if (!name) return;
    var f = F();
    var existing = f.people.find(function (p) { return p.name.toLowerCase() === name.toLowerCase(); });
    if (existing) { f.active = existing.id; save(); render(); return; }
    var used = f.people.map(function (p) { return p.color; });
    var color = 0;
    while (used.indexOf(color) >= 0 && color < COLORS.length) color++;
    var p = { id: App.uid(), name: name, color: color % COLORS.length };
    f.people.push(p);
    f.active = p.id;
    rememberName(name);
    save();
    render();
  }

  function removePerson(id) {
    var f = F();
    f.people = f.people.filter(function (p) { return p.id !== id; });
    Object.keys(f.assign).forEach(function (itemId) {
      f.assign[itemId] = f.assign[itemId].filter(function (pid) { return pid !== id; });
      if (!f.assign[itemId].length) delete f.assign[itemId];
    });
    if (f.active === id) f.active = f.people.length ? f.people[0].id : null;
    save();
    render();
  }

  $('add-person').addEventListener('submit', function (e) {
    e.preventDefault();
    addPerson($('person-name').value);
    $('person-name').value = '';
  });

  // ---------- Assigning items ----------

  function toggleItem(itemId) {
    var f = F();
    if (!f.active || !person(f.active)) {
      $('person-name').focus();
      flashHint();
      return;
    }
    var owners = f.assign[itemId] || [];
    var i = owners.indexOf(f.active);
    if (i >= 0) owners.splice(i, 1); else owners.push(f.active);
    if (owners.length) f.assign[itemId] = owners; else delete f.assign[itemId];
    save();
    render();
  }

  function flashHint() {
    var h = $('friends-hint');
    h.textContent = 'Add a person first, then tap their items.';
    h.classList.add('flash');
    setTimeout(function () { h.classList.remove('flash'); render(); }, 1500);
  }

  function save() { App.save(); }

  // ---------- Rendering ----------

  function render() {
    var f = F();
    if (f.active && !person(f.active)) f.active = null;
    if (!f.active && f.people.length) f.active = f.people[0].id;
    var split = C.computeFriendsSplit(receipt(), f.people, f.assign);
    if (!$('friends-hint').classList.contains('flash')) {
      var p = person(f.active);
      $('friends-hint').textContent = p ? 'Tap what ' + p.name + ' had. Tap a name to switch.'
        : 'Add people, pick one, then tap what they had.';
    }
    renderPeople();
    renderSuggestions();
    renderItems(split);
    renderTotals(split);
    renderWarning(split);
  }

  function renderPeople() {
    var f = F();
    var box = $('people-list');
    box.textContent = '';
    f.people.forEach(function (p) {
      var group = document.createElement('span');
      group.className = 'chip-group' + (p.id === f.active ? ' active' : '');
      group.style.setProperty('--pc', colorOf(p));

      var chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'chip';
      chip.setAttribute('aria-pressed', String(p.id === f.active));
      chip.innerHTML = '<span class="dot" aria-hidden="true"></span><span></span>';
      chip.lastChild.textContent = p.name;
      chip.addEventListener('click', function () { f.active = p.id; save(); render(); });

      var del = document.createElement('button');
      del.type = 'button';
      del.className = 'chip-remove';
      del.setAttribute('aria-label', 'Remove ' + p.name);
      del.textContent = '×';
      del.addEventListener('click', function () { removePerson(p.id); });

      group.appendChild(chip);
      group.appendChild(del);
      box.appendChild(group);
    });
  }

  function renderSuggestions() {
    var taken = F().people.map(function (p) { return p.name.toLowerCase(); });
    var names = recentNames();
    try { localStorage.removeItem('splitReceipt.hideMe.v1'); } catch (e) { /* ignore */ }
    if (names.every(function (n) { return n.toLowerCase() !== 'me'; })) names.push('Me');
    names = names.filter(function (n) { return taken.indexOf(n.toLowerCase()) < 0; }).slice(0, 8);
    var box = $('name-suggestions');
    box.textContent = '';
    box.hidden = !names.length;
    names.forEach(function (n) {
      var group = document.createElement('span');
      group.className = 'suggestion-group';
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip suggestion';
      b.textContent = '+ ' + n;
      b.setAttribute('aria-label', 'Add ' + n);
      b.addEventListener('click', function () { addPerson(n); });
      group.appendChild(b);
      if (n.toLowerCase() !== 'me') {
        var x = document.createElement('button');
        x.type = 'button';
        x.className = 'chip-remove';
        x.textContent = '×';
        x.setAttribute('aria-label', 'Remove ' + n + ' from the name list');
        x.addEventListener('click', function () { forgetName(n); render(); });
        group.appendChild(x);
      } else {
        b.classList.add('solo');
      }
      box.appendChild(group);
    });
  }

  function renderItems(split) {
    var f = F();
    var list = $('friends-items');
    list.textContent = '';
    receipt().items.forEach(function (item) {
      var owners = (f.assign[item.id] || []).map(person).filter(Boolean);
      var mine = owners.some(function (p) { return p.id === f.active; });
      var li = document.createElement('li');
      li.className = 'item' + (mine ? ' selected' : '') + (owners.length ? '' : ' unowned');
      if (mine) li.style.setProperty('--pc', colorOf(person(f.active)));

      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'item-main';
      btn.setAttribute('aria-pressed', String(mine));
      btn.innerHTML = '<span class="check" aria-hidden="true"></span>' +
        '<span class="name"><span class="item-name"></span><span class="owners"></span></span>' +
        '<span class="price"></span>';
      btn.querySelector('.item-name').textContent = App.displayName(item);
      btn.querySelector('.price').textContent = C.formatAmount(item.priceSen);

      var ownersEl = btn.querySelector('.owners');
      owners.forEach(function (p) {
        var b = document.createElement('span');
        b.className = 'badge';
        b.style.background = colorOf(p);
        b.textContent = initials(p.name);
        b.title = p.name;
        ownersEl.appendChild(b);
      });
      var note = document.createElement('span');
      note.className = 'note';
      if (owners.length > 1) {
        note.textContent = '÷ ' + owners.length + ' · ' + C.formatAmount(Math.round(item.priceSen / owners.length)) + ' each';
      } else if (!owners.length) {
        note.textContent = 'No one yet';
      }
      ownersEl.appendChild(note);
      btn.setAttribute('aria-label', App.displayName(item) + ', ' + C.formatAmount(item.priceSen) +
        (owners.length ? ', shared by ' + owners.map(function (p) { return p.name; }).join(', ') : ', no one yet'));

      btn.addEventListener('click', function () { toggleItem(item.id); });
      li.appendChild(btn);
      list.appendChild(li);
    });
  }

  function renderTotals(split) {
    var f = F();
    var list = $('friends-totals');
    list.textContent = '';
    split.people.forEach(function (r) {
      var p = person(r.id);
      var li = document.createElement('li');
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'person-total' + (r.id === f.active ? ' active' : '');
      b.style.setProperty('--pc', colorOf(p));
      b.innerHTML = '<span class="dot" aria-hidden="true"></span><span class="pt-name"></span><span class="pt-amt"></span>';
      b.querySelector('.pt-name').textContent = r.name;
      b.querySelector('.pt-amt').textContent = C.formatRM(r.totalSen);
      b.addEventListener('click', function () { f.active = r.id; save(); render(); });
      li.appendChild(b);
      list.appendChild(li);
    });
    if (split.people.length) {
      var sum = document.createElement('li');
      sum.className = 'pt-sum';
      sum.textContent = 'Together ' + C.formatRM(split.totalSen) +
        (split.matchesReceipt ? ' · matches receipt ✓' :
          (typeof receipt().charges.total === 'number' ? ' · receipt ' + C.formatRM(receipt().charges.total) : ''));
      list.appendChild(sum);
    }
    $('friends-share').disabled = !split.people.length;
    // Keep the last items visible above the fixed panel.
    requestAnimationFrame(function () {
      $('screen-friends').style.paddingBottom = ($('friends-bar').offsetHeight + 24) + 'px';
    });
  }

  function renderWarning(split) {
    var msgs = [];
    if (split.unassigned.length && F().people.length) {
      msgs.push(split.unassigned.length === 1 ? '1 item has no owner yet.' : split.unassigned.length + ' items have no owner yet.');
    }
    msgs = msgs.concat(C.checkReceipt(receipt()));
    var w = $('friends-warning');
    w.hidden = !msgs.length;
    w.textContent = msgs.length ? '⚠ ' + msgs.join(' ') : '';
  }

  // ---------- Share ----------

  function shareText(split) {
    var r = receipt();
    var out = ['*' + (r.name || 'Receipt') + ' – split*', ''];
    split.people.forEach(function (p) {
      out.push('*' + p.name + ': ' + C.formatRM(p.totalSen) + '*');
      p.items.forEach(function (it) {
        var name = (it.qty > 1 ? it.qty + ' × ' : '') + it.name;
        out.push('• ' + name + (it.splitCount > 1 ? ' (÷' + it.splitCount + ')' : '') + ' ' + C.formatAmount(it.shareSen));
      });
      if (p.serviceTaxSen) out.push('• Service + tax ' + C.formatAmount(p.serviceTaxSen));
      if (p.discountSen) out.push('• Discount ' + C.formatAmount(-p.discountSen));
      if (p.roundingSen) out.push('• Rounding ' + C.formatAmount(p.roundingSen));
      out.push('');
    });
    out.push('Total: ' + C.formatRM(split.totalSen));
    if (split.unassigned.length) {
      out.push('Not assigned: ' + split.unassigned.map(function (i) { return i.name; }).join(', '));
    }
    return out.join('\n');
  }

  $('friends-share').addEventListener('click', function () {
    var f = F();
    var split = C.computeFriendsSplit(receipt(), f.people, f.assign);
    if (split.unassigned.length &&
        !confirm(split.unassigned.length + ' item(s) have no owner. Share anyway?')) return;
    App.share(shareText(split));
  });

  App.onShow('friends', render);
})();
