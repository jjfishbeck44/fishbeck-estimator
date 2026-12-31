// public/js/rehab-calculator.js — UI for the Rehab Calculator.
// State lives in one object; every change saves it, re-prices, and re-renders.
(function () {
  'use strict';

  var math = window.FCalc && window.FCalc.rehab;
  var pricing = window.FCalc && window.FCalc.pricing;
  if (!math || !pricing) return;

  var STORE_KEY = 'fishbeck_rehab_draft';
  var PREFILL_MAX = 1000;   // estimator.js input limit
  var DEAL_FIELDS = ['purchase', 'arv', 'target', 'spread', 'selling', 'holding'];
  var PROP_FIELDS = ['sqft', 'beds', 'baths', 'stories'];

  function $(id) { return document.getElementById(id); }
  function money(n) { return (n < 0 ? '-$' : '$') + Math.abs(Math.round(n)).toLocaleString('en-US'); }
  function rate(n) { return '$' + (n % 1 ? n.toFixed(2) : n.toLocaleString('en-US')); }
  function range(lo, hi) { return lo === hi ? money(lo) : money(lo) + '–' + money(hi); }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function button(cls, text, onClick) {
    var b = el('button', cls, text);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  }

  function blank() {
    return { property: math.property(), picks: {}, qty: {}, job: {}, trades: [], allowance: 0, tradeAllowances: {},
      deal: { purchase: '', arv: '', target: '', spread: '10', selling: String(pricing.flip.sellingCostPct), holding: String(pricing.flip.holdingCostPct) } };
  }

  // Saved drafts and shared links are untrusted: keep only known keys and plain values.
  function clean(raw) {
    var s = blank();
    if (!raw || typeof raw !== 'object') return s;
    s.property = math.property(raw.property);
    math.ITEMS.forEach(function (def) {
      var pick = raw.picks && raw.picks[def.id], q = raw.qty && raw.qty[def.id];
      if (def.options.some(function (o) { return o.key === pick; })) s.picks[def.id] = pick;
      var size = raw.job && raw.job[def.id];
      if (def.graded && math.JOB_SIZES.some(function (j) { return j.key === size; })) s.job[def.id] = size;
      if (typeof q === 'number' && isFinite(q) && q >= 0) s.qty[def.id] = q;
    });
    s.trades = math.TRADES.map(function (t) { return t.key; }).filter(function (k) { return Array.isArray(raw.trades) && raw.trades.indexOf(k) !== -1; });
    var legacy = parseFloat(raw.allowance);
    s.allowance = isFinite(legacy) && legacy > 0 ? legacy : 0;
    s.trades.forEach(function (k) {
      var v = raw.tradeAllowances && raw.tradeAllowances[k];
      if (typeof v !== 'number' && typeof v !== 'string') return;
      var n = Number(v);
      if (isFinite(n) && n > 0) s.tradeAllowances[k] = Math.round(n);
    });
    DEAL_FIELDS.forEach(function (k) {
      var v = raw.deal && parseFloat(raw.deal[k]);
      if (isFinite(v) && v >= 0) s.deal[k] = String(v);
    });
    if (['5', '10', '20'].indexOf(s.deal.spread) === -1) s.deal.spread = '10';
    return s;
  }

  function encode(s) { return btoa(JSON.stringify(s)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
  // Returns { state, houseId }; houseId is set when the draft was a saved house.
  function load() {
    var m = /[#&]d=([\w-]+)/.exec(window.location.hash);
    if (m) {
      // Drop the link from the address, or a reload would undo later edits.
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
      try { return { state: clean(JSON.parse(atob(m[1].replace(/-/g, '+').replace(/_/g, '/')))) }; } catch (e) { /* bad link: use the saved draft */ }
    }
    try { var raw = JSON.parse(localStorage.getItem(STORE_KEY)); return { state: clean(raw), houseId: raw && raw.houseId }; } catch (e) { return { state: blank() }; }
  }
  function saveDraft() {
    var draft = clean(state);
    draft.houseId = houses.id();
    try { localStorage.setItem(STORE_KEY, JSON.stringify(draft)); } catch (e) { /* storage blocked */ }
  }
  function save() { houses.autosave(clean(state)); saveDraft(); }

  var loaded = load(), state = loaded.state;
  var houses = window.FRehabHouses.create({
    startId: loaded.houseId, clean: clean, linked: saveDraft,
    state: function () { return state; },
    open: function (next, id) { swap(next, id); },
    fresh: function () { swap(blank(), null); },
    onShow: function (on) { if (on) { stopExample(); stopFilm(); if (walking) stopWalk(); } },
    ui: { $: $, el: el, button: button, money: money, range: range, download: download }
  });
  // Another tab may have changed the house since this draft was written.
  state = houses.state() || state;

  function hasWork(s) { return !!(Object.keys(s.picks).length || s.trades.length || s.allowance || s.deal.purchase || s.deal.arv); }

  // Show a different house. Work that was never saved can be brought back with Undo.
  function swap(next, id) {
    var before = clean(state), lost = !houses.id() && hasWork(before);
    houses.link(id);
    showState(next);
    if (lost) houses.note('The house you were working on wasn’t saved.', function () { houses.link(null); showState(before); });
  }
  function showState(next) {
    stopExample(); clearTimeout(typing); stopFilm();
    if (walking) stopWalk();
    setSplit(null);
    state = clean(next);
    $('describe').value = ''; $('heard').textContent = '';
    syncInputs();
    if (scene) scene.setPlan(math.floorPlan(state.property));
    update();
  }
  function syncInputs() {
    PROP_FIELDS.forEach(function (k) { $(k).value = state.property[k]; });
    DEAL_FIELDS.forEach(function (k) { $(k).value = state.deal[k]; });
  }

  var area = 'living', result = null, scene = null, tween = 0, shown = [0, 0];

  // --- 3D model ---
  var labels = {};
  var LABELED = ['living', 'kitchen', 'bedrooms', 'baths', 'exterior'];
  function initScene() {
    scene = window.FRehabScene ? window.FRehabScene.create($('scene'), { onPick: pickFromModel, onFrame: placeLabels, onLost: sceneLost }) : null;
    if (!scene) { sceneLost(); return; }
    LABELED.forEach(function (k) {
      var info = math.AREAS.filter(function (a) { return a.key === k; })[0];
      var b = button('stage-label', '', function () { pickFromModel(k); });
      // The tabs offer the same action to keyboard and screen reader users.
      b.tabIndex = -1;
      b.setAttribute('aria-hidden', 'true');
      b.appendChild(el('span', 'stage-label-name', info.label));
      b.appendChild(el('span', 'stage-label-cost'));
      labels[k] = b;
      $('stage-labels').appendChild(b);
    });
    $('rotate-left').addEventListener('click', function () { scene.rotate(-Math.PI / 4); });
    $('rotate-right').addEventListener('click', function () { scene.rotate(Math.PI / 4); });
    scene.setPlan(math.floorPlan(state.property));
  }
  function sceneLost() {
    scene = null;
    $('stage').classList.add('stage-off');
    $('stage-fallback').classList.remove('hidden');
  }
  function placeLabels(project) {
    if (film) film.frame();
    var w = $('scene').clientWidth;
    LABELED.forEach(function (k) {
      var p = project(k), b = labels[k], hide = !p || !!film || splitAt != null || (area === 'exterior' && k !== 'exterior');
      b.classList.toggle('is-hidden', hide);
      if (hide) return;
      var half = b.offsetWidth / 2 + 6;
      b.style.transform = 'translate(-50%, -50%) translate(' + Math.round(Math.min(w - half, Math.max(half, p.x))) + 'px,' + Math.round(p.y) + 'px)';
    });
  }

  function pickArea(key) {
    stopFilm();
    area = key;
    if (walking) { if (key === 'exterior' || key === 'general') stopWalk(); else showRoom(scene.enter(key, 0)); }
    $('stage-hint').classList.add('hidden');
    if (scene) scene.select(key);
    renderTabs(); renderItems(); renderLabels();
  }

  // A click on the model can happen while the panel is scrolled elsewhere, so bring the list back.
  function pickFromModel(key) {
    pickArea(key);
    showItems();
  }
  function showItems() {
    var top = $('area-tabs').getBoundingClientRect().top;
    if (top < 60 || top > window.innerHeight * 0.75) $('area-tabs').scrollIntoView({ block: 'start' });
  }

  // --- Rendering ---
  function covered(id) {
    var def = math.ITEMS.filter(function (d) { return d.id === id; })[0];
    return !!def && math.isCovered(def, state.picks);
  }

  function update(opts) {
    opts = opts || {};
    if (!opts.fromText) textBase = null;   // a manual change becomes the new starting point
    stopFilm();
    result = math.estimate(state);
    save();
    if (scene) scene.setLook(state.picks, covered);
    renderPresets(); renderTabs(); renderLabels(); renderBudget(); renderDeal(); renderQuote();
    if (!opts.keepItems) renderItems();
    $('play-btn').disabled = !scene || !result.lines.length;
    $('stage-total-label').textContent = result.costsComplete ? 'Rehab budget' : 'Partial rehab budget';
    animateTotal();
  }

  function animateTotal() {
    var from = shown.slice(), to = [result.totalLow, result.totalHigh], start = null;
    cancelAnimationFrame(tween);
    function put(k) {
      shown = [from[0] + (to[0] - from[0]) * k, from[1] + (to[1] - from[1]) * k];
      $('stage-total').textContent = to[1] || k < 1 ? range(shown[0], shown[1]) : '$0';
    }
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) { put(1); return; }
    tween = requestAnimationFrame(function tick(now) {
      start = start || now;
      var t = Math.min(1, (now - start) / 450);
      put(1 - Math.pow(1 - t, 3));
      if (t < 1) tween = requestAnimationFrame(tick);
    });
  }

  function samePicks(a, b) {
    var ka = Object.keys(a), kb = Object.keys(b);
    return ka.length === kb.length && ka.every(function (k) { return a[k] === b[k]; });
  }
  function renderPresets() {
    var box = $('presets');
    if (!box.firstChild) {
      Object.keys(math.PRESETS).forEach(function (k) {
        var b = button('preset', math.PRESETS[k].label, function () { setPicks(math.PRESETS[k].picks); });
        b.dataset.preset = k;
        box.appendChild(b);
      });
      box.appendChild(button('preset preset-clear', 'Clear', function () { setPicks({}); }));
    }
    [].forEach.call(box.querySelectorAll('[data-preset]'), function (b) {
      b.setAttribute('aria-pressed', String(samePicks(state.picks, math.PRESETS[b.dataset.preset].picks)));
    });
  }
  function setPicks(picks) {
    state.picks = {};
    Object.keys(picks).forEach(function (k) { state.picks[k] = picks[k]; });
    state.qty = {}; state.job = {};
    update();
  }

  function renderTabs() {
    var box = $('area-tabs');
    if (!box.firstChild) {
      math.AREAS.forEach(function (a) {
        var b = button('area-tab', '', function () { pickArea(a.key); });
        b.id = 'tab-' + a.key;
        b.setAttribute('role', 'tab');
        b.setAttribute('aria-controls', 'area-items');
        b.appendChild(el('span', null, a.short || a.label));
        b.appendChild(el('span', 'area-count'));
        box.appendChild(b);
      });
      box.addEventListener('keydown', function (e) {
        var step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
        if (!step) return;
        e.preventDefault();
        var keys = math.AREAS.map(function (a) { return a.key; });
        pickArea(keys[(keys.indexOf(area) + step + keys.length) % keys.length]);
        $('tab-' + area).focus();
      });
    }
    math.AREAS.forEach(function (a) {
      var b = $('tab-' + a.key), on = a.key === area, sum = result && result.byArea[a.key];
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
      b.lastChild.textContent = sum ? String(sum.count) : '';
    });
    $('area-items').setAttribute('aria-labelledby', 'tab-' + area);
    var tab = $('tab-' + area);
    if (tab.offsetLeft < box.scrollLeft || tab.offsetLeft + tab.offsetWidth > box.scrollLeft + box.clientWidth) box.scrollLeft = tab.offsetLeft - 20;
  }

  function renderLabels() {
    LABELED.forEach(function (k) {
      if (!labels[k]) return;
      var sum = result && result.byArea[k];
      labels[k].classList.toggle('is-active', k === area);
      labels[k].lastChild.textContent = sum ? range(sum.low, sum.high) : '';
    });
    if (scene) scene.invalidate();
  }

  function renderItems() {
    var box = $('area-items'), focus = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.focus : null;
    box.textContent = '';
    math.ITEMS.filter(function (d) { return d.area === area; }).forEach(function (def) { box.appendChild(itemRow(def)); });
    if (area === 'general') box.appendChild(tradesBlock());
    if (focus) { var again = box.querySelector('[data-focus="' + focus + '"]'); if (again) again.focus(); }
  }

  function itemRow(def) {
    var pick = state.picks[def.id], isCov = math.isCovered(def, state.picks), on = !!pick && !isCov;
    var row = el('div', 'work' + (on ? ' is-on' : '') + (isCov ? ' is-covered' : ''));
    var head = el('div', 'work-head');
    var single = def.options.length === 1;

    if (single) {
      var label = el('label', 'work-name');
      var box = el('input', 'work-check');
      box.type = 'checkbox'; box.checked = on; box.disabled = isCov; box.dataset.focus = def.id;
      box.addEventListener('change', function () { setPick(def.id, box.checked ? def.options[0].key : null); });
      label.appendChild(box); label.appendChild(el('span', null, def.label));
      head.appendChild(label);
    } else {
      head.appendChild(el('span', 'work-name', def.label));
    }
    var cost = el('span', 'work-cost');
    head.appendChild(cost);
    row.appendChild(head);

    if (!single && !isCov) {
      var seg = el('div', 'seg');
      seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', def.label);
      [{ key: null, label: 'None' }].concat(def.options).forEach(function (o) {
        var b = button('seg-btn', o.label, function () { setPick(def.id, o.key); });
        b.setAttribute('aria-pressed', String((pick || null) === o.key));
        b.dataset.focus = def.id + ':' + (o.key || 'none');
        seg.appendChild(b);
      });
      row.appendChild(seg);
    }
    if (isCov) { cost.textContent = 'Included in the full rebuild'; return row; }
    if (!on) return row;
    if (def.graded) {
      var sizes = el('div', 'job');
      sizes.setAttribute('role', 'group'); sizes.setAttribute('aria-label', 'How hard is the job?');
      sizes.appendChild(el('span', 'job-label', 'How hard is the job?'));
      [{ key: null, label: 'Not sure' }].concat(math.JOB_SIZES).forEach(function (j) {
        var jb = button('job-btn', j.label, function () { if (j.key) state.job[def.id] = j.key; else delete state.job[def.id]; update(); });
        jb.setAttribute('aria-pressed', String((state.job[def.id] || null) === j.key));
        jb.dataset.focus = def.id + ':job:' + (j.key || 'any');
        sizes.appendChild(jb);
      });
      row.appendChild(sizes);
    }

    var line = result.lines.filter(function (l) { return l.id === def.id; })[0];
    cost.textContent = range(line.low, line.high);
    var detail = el('div', 'work-detail'), qty = el('input', 'work-qty');
    qty.type = 'number'; qty.min = '0'; qty.step = 'any'; qty.inputMode = 'decimal'; qty.value = line.qty;
    qty.setAttribute('aria-label', def.label + ' quantity in ' + line.unit); qty.dataset.focus = def.id + ':qty';
    qty.addEventListener('input', function () {
      var v = parseFloat(qty.value);
      if (isFinite(v) && v >= 0) state.qty[def.id] = v; else delete state.qty[def.id];
      update({ keepItems: true });
      var l = result.lines.filter(function (x) { return x.id === def.id; })[0];
      cost.textContent = range(l.low, l.high);
    });
    qty.addEventListener('change', renderItems);
    detail.appendChild(qty);
    detail.appendChild(el('span', null, line.unit + ' × ' + rate(line.rate[0]) + '–' + rate(line.rate[1])));
    if (state.qty[def.id] != null) {
      detail.appendChild(button('link-btn', 'Reset', function () { delete state.qty[def.id]; update(); }));
    }
    row.appendChild(detail);
    return row;
  }

  function setPick(id, key) {
    if (key) state.picks[id] = key; else delete state.picks[id];
    delete state.qty[id];
    if (!key) delete state.job[id];
    update();
  }

  function tradesBlock() {
    var wrap = el('div', 'trades');
    wrap.appendChild(el('h3', 'trades-title', 'Needs a licensed trade?'));
    wrap.appendChild(el('p', 'trades-note', 'We don’t price these. Flag needed trades and enter a separate allowance for each. Blank means unpriced.'));
    var grid = el('div', 'check-grid');
    math.TRADES.forEach(function (t) {
      var l = el('label', 'check-row'), c = el('input');
      c.type = 'checkbox'; c.checked = state.trades.indexOf(t.key) !== -1; c.dataset.focus = 'trade:' + t.key;
      c.addEventListener('change', function () {
        state.trades = state.trades.filter(function (k) { return k !== t.key; });
        if (c.checked) state.trades.push(t.key);
        else delete state.tradeAllowances[t.key];
        update();
      });
      l.appendChild(c); l.appendChild(el('span', null, t.label));
      grid.appendChild(l);
    });
    wrap.appendChild(grid);
    state.trades.forEach(function (key) {
      var t = math.TRADES.filter(function (x) { return x.key === key; })[0];
      var field = el('div', 'form-field'), label = el('label', 'form-label', t.label + ' allowance ($)'), input = el('input', 'form-input');
      input.id = 'trade-allowance-' + key; label.htmlFor = input.id;
      input.type = 'number'; input.min = '1'; input.step = '1'; input.inputMode = 'numeric'; input.placeholder = 'Not priced';
      input.value = state.tradeAllowances[key] || '';
      input.dataset.focus = 'trade-allowance:' + key;
      input.addEventListener('input', function () {
        var n = Number(input.value);
        if (isFinite(n) && Math.round(n) > 0) state.tradeAllowances[key] = Math.round(n);
        else delete state.tradeAllowances[key];
        update({ keepItems: true });
      });
      field.appendChild(label); field.appendChild(input); wrap.appendChild(field);
    });
    var f = el('div', 'form-field'), lab = el('label', 'form-label', 'Additional / unassigned allowance ($)'), inp = el('input', 'form-input');
    lab.htmlFor = 'allowance'; inp.id = 'allowance'; inp.type = 'number'; inp.min = '0'; inp.step = 'any'; inp.inputMode = 'numeric';
    inp.placeholder = '0'; inp.value = state.allowance || '';
    inp.addEventListener('input', function () { var n = Number(inp.value); state.allowance = isFinite(n) && n > 0 ? n : 0; update({ keepItems: true }); });
    f.appendChild(lab); f.appendChild(inp); wrap.appendChild(f);
    wrap.appendChild(el('p', 'trades-note', 'This amount is added separately and never clears a flagged trade. If moving an old allowance to named trades, reduce this amount to avoid counting it twice.'));
    return wrap;
  }

  function renderBudget() {
    var box = $('budget');
    box.textContent = '';
    if (!result.lines.length && !result.allowance && !result.trades.length) {
      box.appendChild(el('p', 'empty', 'Pick some work above to build your budget.'));
      return;
    }
    var max = Math.max.apply(null, math.AREAS.map(function (a) { return (result.byArea[a.key] || {}).high || 0; }).concat(1));
    var bars = el('div', 'bars');
    math.AREAS.forEach(function (a) {
      var s = result.byArea[a.key];
      if (!s) return;
      var row = button('bar-row', '', function () { pickArea(a.key); showItems(); });
      row.appendChild(el('span', 'bar-name', a.label));
      var track = el('span', 'bar-track'), lo = el('span', 'bar-low'), hi = el('span', 'bar-high');
      lo.style.width = s.low / max * 100 + '%'; hi.style.width = s.high / max * 100 + '%';
      track.appendChild(hi); track.appendChild(lo);
      row.appendChild(track);
      row.appendChild(el('span', 'bar-value', range(s.low, s.high)));
      bars.appendChild(row);
    });
    box.appendChild(bars);

    var list = el('dl', 'sums');
    function sum(name, lo, hi, cls) {
      var d = el('div', cls); d.appendChild(el('dt', null, name)); d.appendChild(el('dd', null, range(lo, hi))); list.appendChild(d);
    }
    if (result.lines.length) {
      sum('Work', result.subtotalLow, result.subtotalHigh);
      sum('Contingency (' + result.contingencyPct.join('–') + '%)', result.contingencyLow, result.contingencyHigh);
    }
    result.tradeCosts.forEach(function (t) {
      if (t.amount) sum(t.label + ' allowance', t.amount, t.amount);
    });
    if (result.unassignedAllowance) sum('Additional / unassigned allowance', result.unassignedAllowance, result.unassignedAllowance);
    sum(result.costsComplete ? 'Total' : 'Known costs only (incomplete)', result.totalLow, result.totalHigh, 'sums-total');
    box.appendChild(list);
    if (!result.costsComplete) {
      box.appendChild(el('p', 'warn', 'Not in this total: ' + result.unpricedTrades.map(function (t) { return t.label.toLowerCase(); }).join(', ') + '. Price each flagged trade to unlock deal figures.'));
    }

    var tools = el('div', 'budget-tools');
    tools.appendChild(button('btn btn-secondary btn-sm', 'Download PDF', downloadPdf));
    tools.appendChild(button('btn btn-secondary btn-sm', 'Download CSV', downloadCsv));
    var share = button('btn btn-secondary btn-sm', 'Copy link', function () {
      var url = window.location.origin + window.location.pathname + '#d=' + encode(state);
      var done = function (msg) { share.textContent = msg; setTimeout(function () { share.textContent = 'Copy link'; }, 1600); };
      if (!navigator.clipboard) { window.prompt('Copy this link', url); return; }
      navigator.clipboard.writeText(url).then(function () { done('Copied'); }, function () { window.prompt('Copy this link', url); });
    });
    tools.appendChild(share);
    box.appendChild(tools);
  }

  var VERDICTS = {
    likely: { cls: 'good', title: 'Likely to hit your goal' },
    tossup: { cls: 'mid', title: 'Could go either way' },
    unlikely: { cls: 'bad', title: 'Unlikely at this price' }
  };
  function simulate() {
    return math.simulate(math.dealOf(state, result));
  }
  function renderDeal() {
    var box = $('deal'), s = simulate();
    box.textContent = '';
    if (!result.costsComplete) {
      box.appendChild(el('p', 'warn', 'Deal figures withheld: price each flagged trade (' + result.unpricedTrades.map(function (t) { return t.label; }).join(', ') + ') in General.'));
      box.appendChild(button('link-btn', 'Price flagged trades', function () { pickArea('general'); showItems(); }));
      return;
    }
    if (!s.valid) { box.appendChild(el('p', 'empty', 'Enter a purchase price and an ARV to see your odds.')); return; }
    var v = VERDICTS[s.verdict], pct = math.oddsText(s.chanceOfTarget);
    var goal = s.target ? 'make at least ' + money(s.target) : 'break even or better';
    var head = el('div', 'verdict verdict-' + v.cls);
    head.appendChild(el('span', 'verdict-pct', pct));
    var t = el('div');
    t.appendChild(el('strong', 'verdict-title', v.title));
    t.appendChild(el('span', 'verdict-sub', 'chance to ' + goal + ', based on ' + s.runs.toLocaleString('en-US') + ' runs'));
    head.appendChild(t); box.appendChild(head);
    box.appendChild(histogram(s));

    var stats = el('div', 'result-grid');
    [[money(s.p50), 'typical profit'], [s.roiPct + '%', 'typical ROI'], [money(s.maxOffer), 'most you should pay']].forEach(function (x) {
      var d = el('div', 'result-stat'); d.appendChild(el('span', 'result-num', x[0])); d.appendChild(el('span', 'result-label', x[1])); stats.appendChild(d);
    });
    box.appendChild(stats);
    box.appendChild(el('p', 'result-note', 'Eight times out of ten, profit lands between ' + money(s.p10) + ' and ' + money(s.p90) + '. Paying ' +
      money(s.maxOffer) + ' or less gives you an ' + Math.round(s.offerConfidence * 100) + '% chance to ' + goal + '.' +
      (result.totalHigh ? '' : ' You haven’t picked any rehab work yet, so this assumes none.')));
  }

  function histogram(s) {
    var NS = 'http://www.w3.org/2000/svg', W = 520, H = 150, base = 122;
    function node(tag, attrs, text) {
      var n = document.createElementNS(NS, tag);
      Object.keys(attrs).forEach(function (k) { n.setAttribute(k, attrs[k]); });
      if (text != null) n.textContent = text;
      return n;
    }
    var svg = node('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'hist', role: 'img', 'aria-label': 'Spread of possible profits, from ' + money(s.bins[0].from) + ' to ' + money(s.bins[s.bins.length - 1].to) });
    var lo = s.bins[0].from, hi = s.bins[s.bins.length - 1].to, span = hi - lo || 1;
    var peak = Math.max.apply(null, s.bins.map(function (b) { return b.count; })), bw = W / s.bins.length;
    s.bins.forEach(function (b, i) {
      var h = b.count / peak * 96, mid = (b.from + b.to) / 2;
      svg.appendChild(node('rect', { x: i * bw + 1, y: base - h, width: bw - 2, height: h, rx: 1.5, class: mid < 0 ? 'hist-loss' : mid < s.target ? 'hist-short' : 'hist-win' }));
    });
    svg.appendChild(node('line', { x1: 0, x2: W, y1: base, y2: base, class: 'hist-axis' }));
    var marks = [{ v: 0, t: 'Break even' }];
    if (s.target) marks.push({ v: s.target, t: 'Goal' });
    var used = [];
    marks.forEach(function (m) {
      if (m.v <= lo || m.v >= hi) return;
      var x = (m.v - lo) / span * W;
      svg.appendChild(node('line', { x1: x, x2: x, y1: 16, y2: base, class: 'hist-mark' }));
      var anchor = x > W - 60 ? 'end' : x < 60 ? 'start' : 'middle', crowd = used.some(function (u) { return Math.abs(u - x) < 80; });
      svg.appendChild(node('text', { x: crowd ? x + 4 : x, y: crowd ? 26 : 11, 'text-anchor': crowd ? 'start' : anchor, class: 'hist-text' }, m.t));
      used.push(x);
    });
    svg.appendChild(node('text', { x: 0, y: H - 10, class: 'hist-text' }, money(lo)));
    svg.appendChild(node('text', { x: W, y: H - 10, 'text-anchor': 'end', class: 'hist-text' }, money(hi)));
    return svg;
  }

  // --- Hand-off and exports ---
  function houseText() {
    var p = result.property;
    return p.sqft.toLocaleString('en-US') + ' sq ft, ' + p.beds + ' bed, ' + p.baths + ' bath, ' + p.stories + '-story house';
  }
  function renderQuote() {
    var link = $('quote-link');
    if (!result.lines.length && !result.trades.length && !result.allowance) { link.href = '/'; return; }
    var head = 'Rehab for a ' + houseText() + ' in the Twin Cities. ';
    // Reserve space for trade status before the room list; it must survive long scopes.
    var tradeText = result.tradeCosts.map(function (t) {
      return t.label + (t.amount ? ': user allowance ' + money(t.amount) + ' (verify)' : ': UNPRICED (quote required)');
    });
    if (result.unassignedAllowance) tradeText.push('Additional unassigned allowance ' + money(result.unassignedAllowance));
    if (tradeText.length) head += 'Trade budgets: ' + tradeText.join('; ') + '. ';
    if (!result.costsComplete) head += 'Incomplete budget; do not treat unknown trade costs as zero. ';
    if (result.lines.length) head += 'Scope: ';
    var parts = [], used = head.length;
    result.lines.every(function (l) {
      var t = l.label + ' (' + l.qty.toLocaleString('en-US') + ' ' + l.unit + ')';
      if (used + t.length + 2 > PREFILL_MAX - 20) { parts.push('and more'); return false; }
      parts.push(t); used += t.length + 2;
      return true;
    });
    link.href = '/?prefill=' + encodeURIComponent(head + parts.join('; ') + '.');
  }

  function download(name, blob) {
    var a = el('a'), url = URL.createObjectURL(blob);
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }
  function lineNote(l) { return l.qty.toLocaleString('en-US') + ' ' + l.unit + ' x ' + rate(l.rate[0]) + '-' + rate(l.rate[1]); }
  function extraLines() {
    var out = [];
    if (result.lines.length) out.push({ label: 'Contingency', description: result.contingencyPct.join('-') + '% of the work', range_low: result.contingencyLow, range_high: result.contingencyHigh });
    result.tradeCosts.forEach(function (t) {
      if (t.amount) out.push({ label: t.label + ' allowance', description: 'User-provided trade budget, not a quote', range_low: t.amount, range_high: t.amount });
    });
    if (result.unassignedAllowance) out.push({ label: 'Additional / unassigned allowance', description: 'Separate user allowance; does not resolve flagged trades', range_low: result.unassignedAllowance, range_high: result.unassignedAllowance });
    return out;
  }
  function exportLines() {
    return result.lines.map(function (l) {
      var a = math.AREAS.filter(function (x) { return x.key === l.area; })[0].label;
      return { label: a + ' - ' + l.label, description: lineNote(l), range_low: l.low, range_high: l.high };
    }).concat(extraLines());
  }
  function downloadPdf() {
    var s = simulate(), notes = ['Quantities are estimated from a simple floor plan. Prices are 2024 Twin Cities market ranges.'];
    if (!result.costsComplete) notes.push('INCOMPLETE: known costs only. Missing: ' + result.unpricedTrades.map(function (t) { return t.label; }).join(', ') + '. Deal figures withheld until priced.');
    if (s.valid) {
      notes.push('Deal: buy at ' + money(+state.deal.purchase) + ', ARV ' + money(+state.deal.arv) + ' (+/-' + state.deal.spread + '%). ' +
        math.oddsText(s.chanceOfTarget) + ' chance to ' + (s.target ? 'make at least ' + money(s.target) : 'break even or better') +
        '. Typical profit ' + money(s.p50) + '. Max offer for 80% odds: ' + money(s.maxOffer) + '.');
    }
    var pdf = window.FPdf.buildEstimatePdf(
      { line_items: exportLines(), total_low: result.totalLow, total_high: result.totalHigh, notes: notes.join(' '), total_label: result.costsComplete ? 'Total estimate' : 'Known costs (incomplete)', out_of_scope: result.tradeCosts.map(function (t) { return t.label + (t.amount ? ' - user allowance included, quote required' : ' - UNPRICED, not included'); }) },
      { projectName: 'Rehab budget', description: houseText(), date: new Date().toLocaleDateString('en-US'),
        disclaimer: 'For planning only. Not a quote or financial advice. Contact jimmy@fishbeckinnovations.com for a formal proposal.' });
    download('fishbeck-rehab-budget.pdf', new Blob([window.FPdf.toBytes(pdf)], { type: 'application/pdf' }));
  }
  function downloadCsv() {
    var rows = [['Item', 'Detail', 'Low', 'High']].concat(exportLines().map(function (l) { return [l.label, l.description, l.range_low, l.range_high]; }));
    result.unpricedTrades.forEach(function (t) { rows.push([t.label, 'UNPRICED - excluded from known costs; deal figures withheld', '', '']); });
    rows.push([result.costsComplete ? 'Total' : 'Known costs only (incomplete)', '', result.totalLow, result.totalHigh]);
    var csv = rows.map(function (r) { return r.map(function (c) { return '"' + String(c).replace(/"/g, '""') + '"'; }).join(','); }).join('\r\n');
    download('fishbeck-rehab-budget.csv', new Blob([csv], { type: 'text/csv' }));
  }

  // --- Step inside ---
  var walking = false, room = null;
  function showRoom(spot) {
    if (!spot) return;
    room = spot;
    $('walk-room').textContent = spot.name + (spot.count > 1 ? ' ' + (spot.index + 1) + ' of ' + spot.count : '');
  }
  function startWalk() {
    stopFilm();
    walking = true;
    if (area === 'exterior' || area === 'general') area = 'living';
    var key = area;
    scene.select(key); pickArea(key);
    $('walk-btn').textContent = 'Back outside'; $('walk-btn').setAttribute('aria-pressed', 'true');
    $('walk-bar').classList.remove('hidden');
    $('stage').classList.add('is-walking');
  }
  function stopWalk() {
    walking = false; room = null;
    if (scene) scene.leave();
    $('walk-btn').textContent = 'Step inside'; $('walk-btn').setAttribute('aria-pressed', 'false');
    $('walk-bar').classList.add('hidden');
    $('stage').classList.remove('is-walking');
  }
  $('walk-btn').addEventListener('click', function () { if (!scene) return; if (walking) stopWalk(); else startWalk(); });
  $('walk-next').addEventListener('click', function () {
    var order = ['living', 'kitchen', 'bedrooms', 'baths'];
    if (room.index + 1 < room.count) { showRoom(scene.enter(room.area, room.index + 1)); return; }
    pickArea(order[(order.indexOf(room.area) + 1) % order.length]);
  });

  // --- Before / after ---
  var splitAt = null;
  function setSplit(x) {
    splitAt = x == null ? null : Math.min(1, Math.max(0, x));
    if (scene) scene.setSplit(splitAt);
    $('split').classList.toggle('hidden', splitAt == null);
    $('compare-btn').setAttribute('aria-pressed', String(splitAt != null));
    if (splitAt == null) return;
    $('split').style.setProperty('--at', splitAt * 100 + '%');
    $('split-handle').setAttribute('aria-valuenow', String(Math.round(splitAt * 100)));
  }
  $('compare-btn').addEventListener('click', function () { if (!scene) return; stopFilm(); setSplit(splitAt == null ? 0.5 : null); });
  (function () {
    var handle = $('split-handle'), on = false;
    handle.addEventListener('pointerdown', function (e) { on = true; handle.setPointerCapture(e.pointerId); e.preventDefault(); handle.focus(); });
    handle.addEventListener('pointermove', function (e) {
      if (!on) return;
      var r = $('scene').getBoundingClientRect();
      setSplit((e.clientX - r.left) / r.width);
    });
    ['pointerup', 'pointercancel'].forEach(function (n) { handle.addEventListener(n, function () { on = false; }); });
    handle.addEventListener('keydown', function (e) {
      var by = { ArrowLeft: -0.05, ArrowRight: 0.05, Home: -1, End: 1 }[e.key];
      if (by) { e.preventDefault(); setSplit(splitAt + by); }
    });
  })();

  // --- Play the renovation ---
  var film = null, video = null;
  function playFilm() {
    var list = window.FRehabFilm.steps(result);
    if (!scene || !list.length) return;
    stopFilm();
    if (walking) stopWalk();
    setSplit(null);
    var chosen = state.picks, rec = window.FRehabFilm.recorder($('scene')), at = -1, began = 0, shownAt = [0, 0], from = [0, 0], done = 0;
    var total = list.reduce(function (n, s) { return n + s.ms; }, 0) + 1600, start = performance.now();
    video = null;
    function subset(ids) {
      if (!ids) return chosen;
      var p = {};
      ids.forEach(function (id) { p[id] = chosen[id]; });
      if (p['kitchen.level'] && chosen['kitchen.floor']) p['kitchen.floor'] = chosen['kitchen.floor'];
      return p;
    }
    function shoot(shot) {
      if (shot.inside) { scene.select(shot.inside); scene.enter(shot.inside, 0); } else { scene.leave(); scene.shot(shot); }
    }
    function go(i) {
      at = i; began = performance.now(); from = shownAt.slice();
      var s = list[i];
      if (!s) { finish(); return; }
      $('film-title').textContent = s.title;
      shoot(s.shot);
      // Let the camera arrive before the work appears.
      var wait = s.shot.inside ? 1100 : 350;
      me.timers = [setTimeout(function () { scene.setLook(subset(s.picks), covered); }, wait), setTimeout(function () { done += s.ms; go(i + 1); }, s.ms)];
    }
    function finish() {
      $('film').classList.add('is-done');
      $('film-end').classList.remove('hidden');
      $('film-end-total').textContent = range(result.totalLow, result.totalHigh);
      $('film-end-label').textContent = result.costsComplete ? 'Your finished house' : 'Partial budget - trade costs missing';
      $('film-save').classList.toggle('hidden', !rec);
      $('film-save').disabled = true;
      $('film-again').focus({ preventScroll: true });
      if (rec) me.timers = [setTimeout(function () { rec.stop().then(function (v) { rec = null; video = v; $('film-save').disabled = !v; }); }, 700)];
    }
    var me = film = {
      timers: [],
      frame: function () {
        var s = list[Math.min(Math.max(at, 0), list.length - 1)], k = at < 0 ? 0 : Math.min(1, Math.max(0, (performance.now() - began - 500) / 1100));
        k = 1 - Math.pow(1 - k, 3);
        if (at >= list.length) shownAt = [result.totalLow, result.totalHigh];
        else if (at >= 0) shownAt = [from[0] + (s.totalLow - from[0]) * k, from[1] + (s.totalHigh - from[1]) * k];
        $('stage-total').textContent = shownAt[1] ? range(shownAt[0], shownAt[1]) : '$0';
        $('film-progress').style.width = Math.min(100, (performance.now() - start) / total * 100) + '%';
        if (rec) rec.frame({ title: at < 0 ? 'How it looks today' : at >= list.length ? 'Your finished house' : s.title, low: shownAt[0], high: shownAt[1], incomplete: !result.costsComplete });
      },
      stop: function () { me.timers.forEach(clearTimeout); if (rec) { rec.stop(); rec = null; } }
    };
    cancelAnimationFrame(tween);
    $('stage').classList.add('is-film');
    $('film').classList.remove('hidden', 'is-done'); $('film-end').classList.add('hidden');
    $('film-title').textContent = 'How it looks today';
    scene.setLook({}, function () { return false; });
    scene.shot({ pitch: 0.7, zoom: 1 });
    scene.setFilm(true, 0.16);
    if (rec) rec.start();
    me.timers = [setTimeout(function () { go(0); }, 1600)];
  }
  function stopFilm() {
    if (!film) return;
    film.stop(); film = null;
    scene.setFilm(false);
    scene.leave(); scene.select(area);
    scene.setLook(state.picks, covered);
    $('stage').classList.remove('is-film');
    $('film').classList.add('hidden');
    animateTotal();
  }
  $('play-btn').addEventListener('click', playFilm);
  $('film-again').addEventListener('click', playFilm);
  $('film-stop').addEventListener('click', stopFilm);
  $('film-close').addEventListener('click', stopFilm);
  $('film-save').addEventListener('click', function () { if (video) download('fishbeck-renovation.' + video.ext, video.blob); });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    if (film) stopFilm(); else if (walking) stopWalk();
  });

  // --- Tell us about the house ---
  // Text is layered over whatever was picked before typing began, so deleting words undoes them.
  var textBase = null, parser = window.FCalc.rehabParse, typing = 0;
  function describe() {
    if (!textBase) textBase = clean(state);
    var said = parser.parse($('describe').value), next = clean(textBase), before = state.picks, moved = null;
    Object.keys(said.property).forEach(function (k) { next.property[k] = said.property[k]; });
    said.remove.forEach(function (id) { delete next.picks[id]; });
    Object.keys(said.picks).forEach(function (id) {
      next.picks[id] = said.picks[id];
      if (before[id] !== said.picks[id]) moved = id.split('.')[0];
    });
    Object.keys(said.job).forEach(function (id) { if (next.picks[id]) next.job[id] = said.job[id]; });
    said.trades.forEach(function (t) { if (next.trades.indexOf(t) === -1) next.trades.push(t); });
    Object.keys(said.deal).forEach(function (k) { next.deal[k] = String(said.deal[k]); });
    var resized = PROP_FIELDS.some(function (k) { return next.property[k] !== state.property[k]; });
    state = next;
    syncInputs();
    if (scene && resized) scene.setPlan(math.floorPlan(state.property));
    update({ fromText: true });
    if (moved && moved !== area) pickArea(moved);
    renderHeard(said);
  }
  function renderHeard(said) {
    var box = $('heard'), out = [], p = said.property, d = said.deal, groups = {};
    if (p.sqft) out.push(p.sqft.toLocaleString('en-US') + ' sq ft');
    if (p.beds) out.push(p.beds + ' bed');
    if (p.baths) out.push(p.baths + ' bath');
    if (p.stories) out.push(p.stories + (p.stories > 1 ? ' stories' : ' story'));
    math.ITEMS.forEach(function (def) {
      if (!said.picks[def.id]) return;
      var o = def.options.filter(function (x) { return x.key === said.picks[def.id]; })[0], j = said.job[def.id];
      var name = def.label + (o.label ? ': ' + o.label.toLowerCase() : '') + (j ? ', ' + j + ' job' : '');
      (groups[name] = groups[name] || []).push(math.AREAS.filter(function (a) { return a.key === def.area; })[0]);
    });
    Object.keys(groups).forEach(function (name) {
      var g = groups[name], show = g[0].key !== 'exterior' && g[0].key !== 'general' && !/remodel|appliances/.test(name);
      out.push(name + (show ? ' (' + g.map(function (a) { return (a.short || a.label).toLowerCase(); }).join(', ') + ')' : ''));
    });
    said.trades.forEach(function (t) { out.push('Flagged: ' + math.TRADES.filter(function (x) { return x.key === t; })[0].label.toLowerCase()); });
    if (d.purchase) out.push('Buy at ' + money(d.purchase));
    if (d.arv) out.push('ARV ' + money(d.arv));
    if (d.target) out.push('Goal ' + money(d.target));
    box.textContent = '';
    out.forEach(function (t) { box.appendChild(el('li', null, t)); });
    if (!out.length && $('describe').value.trim().length > 25) box.appendChild(el('li', 'heard-none', 'Nothing we can price yet. Try naming a room and what it needs.'));
  }
  $('describe').addEventListener('input', function () { stopExample(); clearTimeout(typing); typing = setTimeout(describe, 180); });

  var EXAMPLE = 'It’s a 3 bed 2 bath rambler, 1,600 square feet. Rip out the old carpet. Gut the kitchen and baths. Hardwood in the living room, carpet in the bedrooms. Paint everything. New metal roof, paint the exterior and fix the deck. The furnace is dead. Buying at 190, ARV 340, want to make 25k.';
  var example = 0;
  function stopExample() { clearInterval(example); example = 0; }
  $('example').addEventListener('click', function () {
    swap(blank(), null);   // never type the example over a saved house
    var i = 0, box = $('describe');
    box.value = '';
    example = setInterval(function () {
      i += 1;
      box.value = EXAMPLE.slice(0, i);
      box.scrollTop = box.scrollHeight;
      // Re-read at natural pauses so the house changes phrase by phrase.
      if (/[.,]/.test(EXAMPLE[i - 1]) || i >= EXAMPLE.length) describe();
      if (i >= EXAMPLE.length) stopExample();
    }, 45);
  });

  (function voice() {
    var Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Speech) return;
    var mic = $('mic'), ear = null, lead = '';
    mic.classList.remove('hidden');
    function off(note) {
      ear = null;
      mic.textContent = 'Speak'; mic.setAttribute('aria-pressed', 'false');
      $('mic-note').textContent = note || '';
    }
    mic.addEventListener('click', function () {
      if (ear) { ear.stop(); return; }
      stopExample();
      lead = $('describe').value.trim();
      ear = new Speech();
      ear.lang = 'en-US'; ear.continuous = true; ear.interimResults = true;
      ear.onresult = function (e) {
        var heard = [].map.call(e.results, function (r) { return r[0].transcript.trim(); }).join(', ');
        $('describe').value = ((lead ? lead + ' ' : '') + heard).slice(0, 2000);
        describe();
      };
      ear.onerror = function (e) { off(e.error === 'not-allowed' ? 'Your browser blocked the microphone. You can type instead.' : e.error === 'no-speech' ? 'We didn’t hear anything. Try again.' : 'Speech isn’t working right now. You can type instead.'); };
      ear.onend = function () { if (ear) off(); };
      try { ear.start(); } catch (err) { off('Speech isn’t working right now. You can type instead.'); return; }
      mic.textContent = 'Stop'; mic.setAttribute('aria-pressed', 'true');
      $('mic-note').textContent = 'Listening. Your browser turns speech into text.';
    });
  })();

  // --- Inputs ---
  PROP_FIELDS.forEach(function (k) {
    var input = $(k);
    input.value = state.property[k];
    input.addEventListener('input', function () {
      var n = parseFloat(input.value), l = math.LIMITS[k];
      if (!isFinite(n) || n < l[0] || n > l[1]) return;   // wait for a usable number
      state.property[k] = Math.round(n);
      state.qty = {};
      if (scene) scene.setPlan(math.floorPlan(state.property));
      update();
    });
    input.addEventListener('change', function () {
      var next = {}; next[k] = input.value;
      state.property[k] = math.property(next)[k];
      input.value = state.property[k];
      if (scene) scene.setPlan(math.floorPlan(state.property));
      update();
    });
  });
  DEAL_FIELDS.forEach(function (k) {
    var input = $(k);
    input.value = state.deal[k];
    input.addEventListener('input', function () { state.deal[k] = input.value; save(); renderDeal(); });
  });

  $('footer-year').textContent = new Date().getFullYear();
  initScene();
  update();
  houses.start();
})();
