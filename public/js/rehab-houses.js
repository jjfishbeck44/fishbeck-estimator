// public/js/rehab-houses.js
// Saved houses for the Rehab Calculator: storage, the name bar, and the comparison board.
// A saved house keeps itself up to date while it is open, so there is no "save changes" step.
(function () {
  'use strict';

  var KEY = 'fishbeck_rehab_houses', MAX = 20, NAME_MAX = 60, HASH = '#houses';

  // app: { clean, state, open(state, id), fresh, linked, onShow(bool), startId, ui: { $, el, button, money, range, download } }
  function create(app) {
    var ui = app.ui, $ = ui.$, el = ui.el, board = window.FCalc.rehabBoard, math = window.FCalc.rehab;
    var current = null, open = false, undo = null, typing = 0;

    // Storage is untrusted: rebuild every house from known fields.
    function read() {
      var raw = null, seen = {}, out = { houses: [], goal: '', sort: 'odds' };
      try { raw = JSON.parse(localStorage.getItem(KEY)); } catch (e) { return out; }
      if (!raw || typeof raw !== 'object') return out;
      (Array.isArray(raw.houses) ? raw.houses : []).slice(0, MAX).forEach(function (h) {
        if (!h || typeof h.id !== 'string' || !/^[a-z0-9]{4,24}$/.test(h.id) || seen['h' + h.id]) return;
        seen['h' + h.id] = true;
        out.houses.push({ id: h.id, name: cleanName(h.name) || 'House', state: app.clean(h.state) });
      });
      var g = parseFloat(raw.goal);
      if (isFinite(g) && g >= 0) out.goal = String(g);
      if (board.SORTS.some(function (s) { return s.key === raw.sort; })) out.sort = raw.sort;
      return out;
    }
    function write(data) {
      try { localStorage.setItem(KEY, JSON.stringify(data)); return true; } catch (e) {
        note('This browser is blocking storage, so houses can’t be saved.');
        return false;
      }
    }
    function cleanName(v) { return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, NAME_MAX) : ''; }
    function find(data, id) { return data.houses.filter(function (h) { return h.id === id; })[0] || null; }
    function newId() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6).replace(/[^a-z0-9]/g, '') + 'h'; }

    function note(text, onUndo) {
      undo = onUndo || null;
      $('note-text').textContent = text || '';
      $('note').classList.toggle('hidden', !text);
      $('note-undo').classList.toggle('hidden', !undo);
    }
    $('note-undo').addEventListener('click', function () { var f = undo; note(''); if (f) f(); });

    // --- Name bar ---
    function renderBar() {
      var data = read(), h = current && find(data, current), n = data.houses.length;
      if (!h) current = null;
      $('house-name').value = h ? h.name : '';
      $('house-save').classList.toggle('hidden', !!h);
      $('house-saved').classList.toggle('hidden', !h);
      $('house-new').classList.toggle('hidden', !h);
      $('board-count').textContent = n ? String(n) : '';
    }
    function saveNew() {
      var data = read();
      if (data.houses.length >= MAX) { note('You can keep ' + MAX + ' houses. Remove one to save another.'); return; }
      var id = newId();
      data.houses.push({ id: id, name: cleanName($('house-name').value) || 'House ' + (data.houses.length + 1), state: app.clean(app.state()) });
      if (!write(data)) return;
      current = id;
      note('');
      app.linked();
      renderBar();
    }
    $('house-save').addEventListener('click', saveNew);
    $('house-name').addEventListener('keydown', function (e) { if (e.key === 'Enter') { if (current) e.target.blur(); else saveNew(); } });
    $('house-name').addEventListener('change', function () {
      if (!current) return;
      var data = read(), h = find(data, current), name = cleanName($('house-name').value);
      if (h && name) { h.name = name; write(data); }
      renderBar();
    });
    $('house-new').addEventListener('click', function () { note(''); app.fresh(); });

    function autosave(state) {
      if (!current) return;
      var data = read(), h = find(data, current);
      if (!h) { link(null); return; }   // removed in another tab
      h.state = state;
      write(data);
    }
    function link(id) { current = id; renderBar(); }

    // --- Pictures: one small off-screen model draws each house in turn ---
    var thumbs = {}, queue = [], job = null, model;
    function thumb(h) {
      var key = JSON.stringify([h.state.property, h.state.picks]), t = thumbs[h.id];
      if (t && t.key === key) return t.canvas;
      var c = el('canvas', 'deal-pic');
      c.width = 300; c.height = 190;
      c.setAttribute('aria-hidden', 'true');
      thumbs[h.id] = { key: key, canvas: c };
      queue.push({ state: h.state, canvas: c });
      return c;
    }
    function drawThumbs() {
      if (model === undefined) {
        var host = el('canvas', 'deal-model');
        host.setAttribute('aria-hidden', 'true');
        document.body.appendChild(host);
        model = window.FRehabScene ? window.FRehabScene.create(host, { still: true, onPick: function () {}, onFrame: function () {
          if (!job) return;
          job.canvas.getContext('2d').drawImage(host, 0, 0, job.canvas.width, job.canvas.height);
          job = null;
          next();
        } }) : null;
        if (!model) host.remove();
      }
      $('board').classList.toggle('no-pics', !model);
      if (model && !job) next();
    }
    function next() {
      job = queue.shift() || null;
      if (!job) return;
      var picks = job.state.picks;
      model.setPlan(math.floorPlan(job.state.property));
      model.setLook(picks, function (id) {
        var def = math.ITEMS.filter(function (d) { return d.id === id; })[0];
        return !!def && math.isCovered(def, picks);
      });
    }

    // --- Board ---
    function result(data) { return board.rank(data.houses, { goal: data.goal, sort: data.sort }); }

    function renderBoard() {
      var data = read(), b = result(data), list = $('board-list'), was = {};
      [].forEach.call(list.children, function (li) { was[li.dataset.id] = li.getBoundingClientRect().top; });
      $('board-empty').classList.toggle('hidden', !!data.houses.length);
      $('board-body').classList.toggle('hidden', !data.houses.length);
      var missing = b.rows.filter(function (r) { return r.unpriced.length; }).length;
      $('board-headline').textContent = data.houses.length ? board.headline(b) +
        (b.ready && missing ? ' ' + missing + (missing === 1 ? ' house has' : ' houses have') + ' unpriced trades and cannot be ranked.' : '') : '';
      // Leave the box alone while someone is typing in it or its value is still waiting to be read.
      if (!typing && document.activeElement !== $('board-goal')) $('board-goal').value = b.goal || '';
      $('legend-goal').classList.toggle('hidden', !b.goal);
      $('legend-goal-text').textContent = 'Your goal, ' + ui.money(b.goal);
      [].forEach.call($('board-sort').children, function (s) { s.setAttribute('aria-pressed', String(s.dataset.sort === b.sort)); });

      list.textContent = '';
      b.rows.forEach(function (r) { list.appendChild(row(r, b, find(data, r.id))); });
      drawThumbs();

      // Slide houses to their new places so a change of order is easy to follow.
      if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      [].forEach.call(list.children, function (li) {
        var d = was[li.dataset.id] == null ? 0 : was[li.dataset.id] - li.getBoundingClientRect().top;
        if (d && li.animate) li.animate([{ transform: 'translateY(' + d + 'px)' }, { transform: 'none' }], { duration: 380, easing: 'cubic-bezier(.2,.8,.2,1)' });
      });
    }

    function row(r, b, h) {
      var li = el('li', 'deal' + (r.rank === 1 && b.ready > 1 ? ' is-top' : '')), p = r.property;
      li.dataset.id = r.id;
      li.appendChild(el('span', 'deal-rank', r.rank ? String(r.rank) : '–'));
      li.appendChild(thumb(h));

      var info = el('div', 'deal-info');
      info.appendChild(el('h3', 'deal-name', r.name));
      info.appendChild(el('p', 'deal-sub', p.sqft.toLocaleString('en-US') + ' sq ft, ' + p.beds + ' bed, ' + p.baths + ' bath'));
      var acts = el('div', 'deal-acts');
      function act(text, fn) {
        var a = ui.button('link-btn', text, fn);
        a.setAttribute('aria-label', text + ' ' + r.name);
        acts.appendChild(a);
      }
      act('Open', function () { show(false); app.open(h.state, h.id); });
      act('Duplicate', function () { duplicate(r.id); });
      act('Remove', function () { remove(r.id); });
      info.appendChild(acts);
      li.appendChild(info);

      if (r.ready) li.appendChild(odds(r, b));
      else li.appendChild(el('p', 'deal-todo', r.unpriced.length ? 'Not ranked: price each flagged trade first.' : 'Open this house and add a purchase price and an ARV to rank it.'));

      var facts = el('dl', 'deal-facts');
      [['Price', r.purchase ? ui.money(r.purchase) : 'Not set'], ['Rehab', r.unpriced.length ? 'Partial: ' + ui.range(r.rehabLow, r.rehabHigh) : r.noWork ? 'None picked' : ui.range(r.rehabLow, r.rehabHigh)], ['ARV', r.arv ? ui.money(r.arv) : 'Not set']]
        .concat(r.ready ? [['Typical profit', ui.money(r.sim.p50)], ['Typical ROI', r.sim.roiPct + '%']] : [])
        .forEach(function (f) { var d = el('div'); d.appendChild(el('dt', null, f[0])); d.appendChild(el('dd', null, f[1])); facts.appendChild(d); });
      li.appendChild(facts);
      if (r.unpriced.length) li.appendChild(el('p', 'deal-warn', 'Costs not counted: ' + r.unpriced.join(', ').toLowerCase() + '. Deal figures are withheld until each is priced.'));
      return li;
    }

    function odds(r, b) {
      var tone = { likely: 'good', tossup: 'mid', unlikely: 'bad' }[r.sim.verdict], wrap = el('div', 'deal-odds'), s = b.scale;
      function at(v) { return Math.min(100, Math.max(0, (v - s.min) / (s.max - s.min) * 100)); }
      function mark(cls, v) { var m = el('span', cls); m.style.left = at(v) + '%'; return m; }
      var top = el('p', 'deal-chance');
      top.appendChild(el('strong', 'deal-pct tone-' + tone, math.oddsText(r.sim.chanceOfTarget)));
      top.appendChild(el('span', null, b.goal ? 'chance to hit your goal' : 'chance to break even'));
      wrap.appendChild(top);
      var plot = el('div', 'plot');
      plot.setAttribute('role', 'img');
      plot.setAttribute('aria-label', 'Profit usually lands between ' + ui.money(r.sim.p10) + ' and ' + ui.money(r.sim.p90) + ', typically ' + ui.money(r.sim.p50));
      var bar = mark('plot-bar bar-' + tone, r.sim.p10);
      bar.style.width = at(r.sim.p90) - at(r.sim.p10) + '%';
      plot.appendChild(bar);
      plot.appendChild(mark('plot-zero', 0));
      if (b.goal) plot.appendChild(mark('plot-goal', b.goal));
      plot.appendChild(mark('plot-dot', r.sim.p50));
      wrap.appendChild(plot);
      wrap.appendChild(el('p', 'deal-range', ui.money(r.sim.p10) + ' to ' + ui.money(r.sim.p90)));
      wrap.appendChild(el('p', 'deal-advice', board.advice(r, b.goal)));
      return wrap;
    }

    function duplicate(id) {
      var data = read(), h = find(data, id);
      if (!h) { renderBoard(); return; }
      if (data.houses.length >= MAX) { note('You can keep ' + MAX + ' houses. Remove one to add another.'); return; }
      var copy = { id: newId(), name: cleanName(h.name.slice(0, NAME_MAX - 7) + ' (copy)'), state: h.state };
      data.houses.splice(data.houses.indexOf(h) + 1, 0, copy);
      if (!write(data)) return;
      note(''); renderBar(); renderBoard();
      var again = $('board-list').querySelector('[data-id="' + copy.id + '"] .link-btn');
      if (again) again.focus();
    }
    function remove(id) {
      var data = read(), h = find(data, id), i = data.houses.indexOf(h), wasOpen = current === id;
      if (h) {
        data.houses.splice(i, 1);
        if (!write(data)) return;
        if (wasOpen) { link(null); app.linked(); }
        note('Removed ' + h.name + '.', function () {
          var now = read();
          if (!find(now, id) && now.houses.length < MAX) { now.houses.splice(i, 0, h); write(now); }
          // The calculator may have moved on since, so only relink if it still shows this house.
          if (wasOpen && !current && JSON.stringify(app.clean(app.state())) === JSON.stringify(h.state)) { link(id); app.linked(); }
          renderBar();
          if (open) renderBoard();
        });
        $('note-undo').focus();
      }
      renderBar(); renderBoard();
    }

    function setting(k, v) { var data = read(); data[k] = v; write(data); renderBoard(); }
    board.SORTS.forEach(function (s) {
      var b = ui.button('seg-btn', s.label, function () { setting('sort', s.key); });
      b.dataset.sort = s.key;
      $('board-sort').appendChild(b);
    });
    // Rebuilding the list between press and release would swallow the click on a house's button.
    var pressed = false;
    document.addEventListener('pointerdown', function () { pressed = true; }, true);
    ['pointerup', 'pointercancel'].forEach(function (n) { document.addEventListener(n, function () { pressed = false; }, true); });
    function readGoal() {
      if (pressed) { typing = setTimeout(readGoal, 100); return; }
      typing = 0;
      var v = parseFloat($('board-goal').value);
      setting('goal', isFinite(v) && v >= 0 ? String(v) : '');
    }
    $('board-goal').addEventListener('input', function () { clearTimeout(typing); typing = setTimeout(readGoal, 200); });

    $('board-csv').addEventListener('click', function () {
      var b = result(read());
      var rows = [['Rank', 'House', 'Sq ft', 'Beds', 'Baths', 'Price', 'Known rehab low', 'Known rehab high', 'ARV', 'Profit goal', 'Chance of goal %', 'Typical profit', 'Typical ROI %', 'Most you should pay', 'Costs not counted', 'Cost status', 'Named trade allowances (user)', 'Additional unassigned allowance']];
      b.rows.forEach(function (r) {
        var s = r.sim;
        // A leading = + - @ would run as a formula in a spreadsheet.
        rows.push([r.rank || '', r.name.replace(/^([=+\-@])/, "'$1"), r.property.sqft, r.property.beds, r.property.baths, r.purchase || '', r.rehabLow, r.rehabHigh, r.arv || '', b.goal]
          .concat(r.ready ? [r.odds, s.p50, s.roiPct, s.maxOffer] : ['', '', '', ''], r.unpriced.join('; '), r.unpriced.length ? 'Incomplete' : 'No flagged trade missing',
            r.tradeCosts.filter(function (t) { return t.amount; }).map(function (t) { return t.label + ': ' + t.amount; }).join('; '), r.unassignedAllowance || ''));
      });
      ui.download('fishbeck-house-comparison.csv', new Blob([rows.map(function (r) { return r.map(function (c) { return '"' + String(c).replace(/"/g, '""') + '"'; }).join(','); }).join('\r\n')], { type: 'text/csv' }));
    });

    // The board has its own address, so the browser's Back button leaves it.
    function show(on, focus) {
      if (on === open) return;
      open = on;
      if (on && window.location.hash !== HASH) window.location.hash = HASH;
      if (!on && window.location.hash === HASH) window.history.replaceState(null, '', window.location.pathname + window.location.search);
      app.onShow(on);
      $('board').classList.toggle('hidden', !on);
      $('layout').classList.toggle('hidden', on);
      $('house-bar').classList.toggle('hidden', on);
      note('');
      if (on) { renderBoard(); $('board-title').focus({ preventScroll: true }); }
      else { renderBar(); if (focus) $('board-btn').focus({ preventScroll: true }); }
      if (window.scrollTo) window.scrollTo(0, 0);
    }
    $('board-btn').addEventListener('click', function () { show(true); });
    $('board-back').addEventListener('click', function () { show(false, true); });
    window.addEventListener('hashchange', function () { show(window.location.hash === HASH); });
    window.addEventListener('storage', function (e) {
      if (e.key !== KEY && e.key !== null) return;
      renderBar();
      if (open) renderBoard();
    });

    if (app.startId && find(read(), app.startId)) current = app.startId;
    renderBar();
    return {
      id: function () { return current; },
      state: function () { var h = current && find(read(), current); return h ? h.state : null; },
      link: link, autosave: autosave, note: note,
      start: function () { if (window.location.hash === HASH) show(true); }
    };
  }

  window.FRehabHouses = { create: create };
})();
