// public/js/calculators/rehab-math.js
// Rehab Calculator math: property -> floor plan -> quantities -> budget -> deal odds.
// Pure functions, no DOM. Rates live in pricing.js (rehab). UMD with dependency.
//
// The floor plan is the single source for quantities AND for the 3D model, so what the
// user sees is what gets priced.

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./pricing'));
  else { root.FCalc = root.FCalc || {}; root.FCalc.rehab = factory(root.FCalc.pricing); }
})(typeof self !== 'undefined' ? self : this, function (pricing) {
  'use strict';

  var CEILING_FT = 8;
  var STORY_FT = 9;             // exterior wall height per story, including the floor system
  var OPENINGS = 0.15;          // share of wall area lost to doors and windows
  var ROOF_SLOPE = 1.118;       // 6/12 pitch: roof surface per sq ft of footprint
  var PLAN_ASPECT = 1.5;        // width : depth
  var HALL_FT = 3.5;
  var BATH_WEIGHT = 0.55;       // bath width relative to a bedroom
  var MAX_BATH_FT = 10;
  var SIM_RUNS = 10000;
  var OFFER_CONFIDENCE = 0.8;

  var LIMITS = {
    sqft: [400, 6000, 1400], beds: [1, 6, 3], baths: [1, 4, 2], stories: [1, 2, 1]
  };

  function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }
  function num(v) { var n = typeof v === 'number' ? v : parseFloat(v); return isFinite(n) ? n : 0; }
  function money(v) { return Math.max(0, num(v)); }

  function property(p) {
    p = p || {};
    var out = {};
    Object.keys(LIMITS).forEach(function (k) {
      var l = LIMITS[k], n = Math.round(num(p[k]));
      out[k] = n ? clamp(n, l[0], l[1]) : l[2];
    });
    return out;
  }

  // Rooms as rectangles in feet; x runs along the width, z along the depth (z = depth is the front).
  function floorPlan(p) {
    p = property(p);
    var W = Math.sqrt(p.sqft * PLAN_ASPECT), D = p.sqft / W;
    var queue = [], beds = p.beds, baths = p.baths;
    while (beds || baths) {
      if (beds) { queue.push('bedrooms'); beds--; }
      if (beds) { queue.push('bedrooms'); beds--; }
      if (baths) { queue.push('baths'); baths--; }
    }
    var rows = [[], []], load = [0, 0];
    queue.forEach(function (area) {
      var r = load[0] <= load[1] ? 0 : 1;
      rows[r].push(area);
      load[r] += area === 'baths' ? BATH_WEIGHT : 1;
    });

    var wing = clamp(Math.max(load[0], load[1]) * 12, W * 0.3, W * 0.6);
    var left = W - wing, rowD = (D - HALL_FT) / 2, kitchenD = D * 0.42;
    var rooms = [
      { area: 'kitchen', name: 'Kitchen', x: 0, z: 0, w: left, d: kitchenD, open: true },
      { area: 'living', name: 'Living room', x: 0, z: kitchenD, w: left, d: D - kitchenD, open: true },
      { area: 'living', name: 'Hall', x: left, z: rowD, w: wing, d: HALL_FT, open: true, hall: true }
    ];
    rows.forEach(function (row, r) {
      var x = left, z = r === 0 ? 0 : rowD + HALL_FT, total = load[r] || 1;
      row.forEach(function (area) {
        var w = wing * (area === 'baths' ? BATH_WEIGHT : 1) / total;
        if (area === 'baths') w = Math.min(w, MAX_BATH_FT);
        rooms.push({ area: area, name: area === 'baths' ? 'Bath' : 'Bedroom', x: x, z: z, w: w, d: rowD, row: r });
        x += w;
      });
      if (W - x > 1e-9) {
        var last = rooms[rooms.length - 1];
        // Widen the last room for a sliver; anything bigger becomes a flex room.
        if (last.row === r && (last.area === 'bedrooms' || W - x < 3)) last.w = W - last.x;
        else rooms.push({ area: 'living', name: 'Flex room', x: x, z: z, w: W - x, d: rowD, row: r });
      }
    });
    return { width: W, depth: D, rooms: rooms, property: p };
  }

  function takeoff(p) {
    var plan = floorPlan(p);
    p = plan.property;
    var q = { floor: {}, wall: {}, trim: {} };
    plan.rooms.forEach(function (r) {
      // Open rooms share a boundary with no wall, so drop that side.
      var perim = 2 * (r.w + r.d) - (r.hall ? r.d * 2 : r.open ? r.w : 0);
      q.floor[r.area] = (q.floor[r.area] || 0) + r.w * r.d;
      q.wall[r.area] = (q.wall[r.area] || 0) + perim * CEILING_FT * (1 - OPENINGS);
      q.trim[r.area] = (q.trim[r.area] || 0) + perim * (1 - OPENINGS);
    });
    var footprint = p.sqft / p.stories;
    var fw = Math.sqrt(footprint * PLAN_ASPECT);
    q.exteriorWall = 2 * (fw + footprint / fw) * STORY_FT * p.stories * (1 - OPENINGS);
    q.roof = footprint * ROOF_SLOPE;
    q.property = p;
    return q;
  }

  function areaQty(kind, area) { return function (t) { return t[kind][area]; }; }
  function fixed(n) { return function () { return n; }; }
  function one(label, rate, qty) { return { label: label, options: [{ key: 'on', rate: rate }], qty: qty }; }
  function choice(label, options, qty) { return { label: label, options: options, qty: qty }; }
  function item(id, area, def, extra) {
    def.id = id; def.area = area;
    Object.keys(extra || {}).forEach(function (k) { def[k] = extra[k]; });
    return def;
  }

  var FLOORS = [
    { key: 'lvp', label: 'Vinyl plank', rate: 'lvp' },
    { key: 'hardwood', label: 'Hardwood', rate: 'hardwood' },
    { key: 'carpet', label: 'Carpet', rate: 'carpet' }
  ];
  var LEVELS = function (prefix) {
    return [
      { key: 'cosmetic', label: 'Cosmetic', rate: prefix + 'Cosmetic' },
      { key: 'gut', label: 'Gut & rebuild', rate: prefix + 'Gut' }
    ];
  };

  // How involved a remodel is. Each size prices one third of the full range, so "easy" and
  // "hard" stay inside Fishbeck's own low and high.
  var JOB_SIZES = [
    { key: 'easy', label: 'Easy', from: 0, to: 1 / 3 },
    { key: 'typical', label: 'Typical', from: 1 / 3, to: 2 / 3 },
    { key: 'hard', label: 'Hard', from: 2 / 3, to: 1 }
  ];

  var AREAS = [
    { key: 'living', label: 'Living & hall', short: 'Living' },
    { key: 'kitchen', label: 'Kitchen' },
    { key: 'bedrooms', label: 'Bedrooms' },
    { key: 'baths', label: 'Baths' },
    { key: 'exterior', label: 'Exterior & roof', short: 'Exterior' },
    { key: 'general', label: 'Whole house', short: 'Other' }
  ];

  var ITEMS = [
    item('living.floor', 'living', choice('New flooring', FLOORS, areaQty('floor', 'living'))),
    item('living.tearout', 'living', one('Remove old carpet', 'carpetRemoval', areaQty('floor', 'living'))),
    item('living.paint', 'living', one('Paint walls', 'paint', areaQty('wall', 'living'))),
    item('living.trim', 'living', one('New trim', 'trim', areaQty('trim', 'living'))),
    item('living.popcorn', 'living', one('Remove popcorn ceiling', 'popcorn', areaQty('floor', 'living'))),
    item('living.patch', 'living', one('Patch drywall', 'patch', fixed(3))),
    item('living.lights', 'living', one('Light fixtures', 'light', fixed(3))),

    item('kitchen.level', 'kitchen', choice('Kitchen remodel', LEVELS('kitchen'), fixed(1)), { graded: true }),
    // A gut rebuild already covers these, so pricing them again would double count.
    item('kitchen.floor', 'kitchen', choice('New flooring', [FLOORS[0], { key: 'tile', label: 'Tile', rate: 'tile' }], areaQty('floor', 'kitchen')), { coveredBy: ['kitchen.level', 'gut'] }),
    item('kitchen.paint', 'kitchen', one('Paint walls', 'paint', areaQty('wall', 'kitchen')), { coveredBy: ['kitchen.level', 'gut'] }),
    item('kitchen.lights', 'kitchen', one('Light fixtures', 'light', fixed(2)), { coveredBy: ['kitchen.level', 'gut'] }),
    item('kitchen.appliances', 'kitchen', one('Install appliances you supply', 'appliance', fixed(4))),

    item('bedrooms.floor', 'bedrooms', choice('New flooring', FLOORS, areaQty('floor', 'bedrooms'))),
    item('bedrooms.tearout', 'bedrooms', one('Remove old carpet', 'carpetRemoval', areaQty('floor', 'bedrooms'))),
    item('bedrooms.paint', 'bedrooms', one('Paint walls', 'paint', areaQty('wall', 'bedrooms'))),
    item('bedrooms.trim', 'bedrooms', one('New trim', 'trim', areaQty('trim', 'bedrooms'))),
    item('bedrooms.popcorn', 'bedrooms', one('Remove popcorn ceiling', 'popcorn', areaQty('floor', 'bedrooms'))),
    item('bedrooms.doors', 'bedrooms', one('New interior doors', 'door', function (t) { return t.property.beds; })),
    item('bedrooms.lights', 'bedrooms', one('Light fixtures', 'light', function (t) { return t.property.beds; })),

    item('baths.level', 'baths', choice('Bathroom remodel', LEVELS('bath'), function (t) { return t.property.baths; }), { graded: true }),
    item('baths.doors', 'baths', one('New interior doors', 'door', function (t) { return t.property.baths; }), { coveredBy: ['baths.level', 'gut'] }),

    item('exterior.roof', 'exterior', choice('Roof', [
      { key: 'repair', label: 'Minor repair', rate: 'roofRepair', qty: fixed(1) },
      { key: 'asphalt', label: 'New asphalt', rate: 'roofAsphalt' },
      { key: 'metal', label: 'New metal', rate: 'roofMetal' }
    ], function (t) { return t.roof; })),
    item('exterior.paint', 'exterior', one('Paint exterior', 'exteriorPaint', function (t) { return t.exteriorWall; })),
    item('exterior.wash', 'exterior', one('Power wash', 'powerWash', fixed(1))),
    item('exterior.gutters', 'exterior', one('Clean gutters', 'gutters', fixed(1))),
    item('exterior.deck', 'exterior', one('Repair and stain deck', 'deck', fixed(1))),
    item('exterior.fence', 'exterior', one('Repair fence', 'fence', fixed(3))),
    item('exterior.drive', 'exterior', one('New concrete driveway', 'flatwork', fixed(400))),

    item('general.cleanout', 'general', one('Junk removal and cleanout', 'cleanout', fixed(1)))
  ];

  // Work the estimator excludes (lib/prompt.js rule 2). Flagged for the user, never priced.
  var TRADES = [
    { key: 'electrical', label: 'Electrical panel or wiring' },
    { key: 'plumbing', label: 'Plumbing rough-in' },
    { key: 'hvac', label: 'Heating and cooling' },
    { key: 'windows', label: 'Window replacement' },
    { key: 'structural', label: 'Structural or foundation' }
  ];

  var PRESETS = {
    refresh: { label: 'Rental refresh', picks: {
      'living.floor': 'lvp', 'living.tearout': 'on', 'living.paint': 'on', 'living.patch': 'on',
      'kitchen.level': 'cosmetic', 'kitchen.paint': 'on',
      'bedrooms.floor': 'carpet', 'bedrooms.tearout': 'on', 'bedrooms.paint': 'on',
      'baths.level': 'cosmetic', 'exterior.wash': 'on', 'exterior.gutters': 'on', 'general.cleanout': 'on'
    } },
    flip: { label: 'Fix & flip', picks: {
      'living.floor': 'lvp', 'living.tearout': 'on', 'living.paint': 'on', 'living.trim': 'on', 'living.patch': 'on', 'living.lights': 'on',
      'kitchen.level': 'gut', 'kitchen.appliances': 'on',
      'bedrooms.floor': 'lvp', 'bedrooms.tearout': 'on', 'bedrooms.paint': 'on', 'bedrooms.doors': 'on', 'bedrooms.lights': 'on',
      'baths.level': 'gut', 'exterior.paint': 'on', 'exterior.deck': 'on', 'exterior.gutters': 'on', 'general.cleanout': 'on'
    } },
    full: { label: 'Top to bottom', picks: {
      'living.floor': 'hardwood', 'living.tearout': 'on', 'living.paint': 'on', 'living.trim': 'on', 'living.popcorn': 'on', 'living.patch': 'on', 'living.lights': 'on',
      'kitchen.level': 'gut', 'kitchen.appliances': 'on',
      'bedrooms.floor': 'hardwood', 'bedrooms.tearout': 'on', 'bedrooms.paint': 'on', 'bedrooms.trim': 'on', 'bedrooms.popcorn': 'on', 'bedrooms.doors': 'on', 'bedrooms.lights': 'on',
      'baths.level': 'gut', 'exterior.roof': 'asphalt', 'exterior.paint': 'on', 'exterior.deck': 'on', 'exterior.gutters': 'on',
      'exterior.fence': 'on', 'exterior.drive': 'on', 'general.cleanout': 'on'
    } }
  };

  function optionOf(def, key) { return def.options.filter(function (o) { return o.key === key; })[0] || null; }
  function isCovered(def, picks) { return !!def.coveredBy && picks[def.coveredBy[0]] === def.coveredBy[1]; }

  function defaultQty(def, optionKey, t) {
    var opt = optionOf(def, optionKey) || def.options[0];
    return Math.round((opt.qty || def.qty)(t));
  }

  function sizeOf(def, key) { return def.graded ? JOB_SIZES.filter(function (s) { return s.key === key; })[0] || null : null; }
  function sizedRange(range, size) {
    if (!size) return range;
    var span = range[1] - range[0];
    return [Math.round(range[0] + span * size.from), Math.round(range[0] + span * size.to)];
  }

  // state: { property, picks: {itemId: optionKey}, qty: {itemId: number}, job: {itemId: sizeKey}, trades: [key], allowance }
  function estimate(state) {
    state = state || {};
    var t = takeoff(state.property), picks = state.picks || {}, overrides = state.qty || {};
    var rates = pricing.rehab.rates, cont = pricing.rehab.contingencyPct;
    var lines = [], byArea = {}, low = 0, high = 0;
    ITEMS.forEach(function (def) {
      var opt = optionOf(def, picks[def.id]);
      if (!opt || isCovered(def, picks)) return;
      var rate = rates[opt.rate], size = sizeOf(def, (state.job || {})[def.id]), price = sizedRange(rate.range, size);
      var q = overrides[def.id] != null ? Math.max(0, num(overrides[def.id])) : defaultQty(def, opt.key, t);
      var line = {
        id: def.id, area: def.area, label: def.label + (opt.label ? ': ' + opt.label.toLowerCase() : '') + (size ? ' (' + size.key + ' job)' : ''),
        qty: q, unit: rate.unit, rate: price,
        low: Math.round(q * price[0]), high: Math.round(q * price[1])
      };
      lines.push(line);
      low += line.low; high += line.high;
      var a = byArea[def.area] = byArea[def.area] || { low: 0, high: 0, count: 0 };
      a.low += line.low; a.high += line.high; a.count++;
    });
    var contLow = Math.round(low * cont[0] / 100), contHigh = Math.round(high * cont[1] / 100);
    // Preserve old aggregate allowances as unassigned; they never resolve a named trade.
    var unassignedAllowance = Math.round(money(state.allowance));
    var trades = TRADES.filter(function (x) { return (state.trades || []).indexOf(x.key) !== -1; });
    var tradeCosts = trades.map(function (t) {
      var raw = (state.tradeAllowances || {})[t.key];
      var amount = typeof raw === 'number' || typeof raw === 'string' ? Number(raw) : 0;
      return { key: t.key, label: t.label, amount: Number.isFinite(amount) && amount > 0 ? Math.round(amount) : 0 };
    });
    var unpricedTrades = tradeCosts.filter(function (t) { return !t.amount; });
    var allowance = unassignedAllowance + tradeCosts.reduce(function (sum, t) { return sum + t.amount; }, 0);
    return {
      property: t.property, takeoff: t, lines: lines, byArea: byArea,
      subtotalLow: low, subtotalHigh: high,
      contingencyLow: contLow, contingencyHigh: contHigh, contingencyPct: cont,
      allowance: allowance, unassignedAllowance: unassignedAllowance, trades: trades, tradeCosts: tradeCosts,
      unpricedTrades: unpricedTrades, costsComplete: unpricedTrades.length === 0,
      totalLow: low + contLow + allowance, totalHigh: high + contHigh + allowance
    };
  }

  // Seeded so the same deal always shows the same odds.
  function rng(seed) {
    return function () {
      seed = (seed + 0x6D2B79F5) | 0;
      var x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
      return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Triangular draw peaking at the midpoint of [lo, hi].
  function triangular(u, lo, hi) {
    var w = hi - lo;
    return u < 0.5 ? lo + w * Math.sqrt(u / 2) : hi - w * Math.sqrt((1 - u) / 2);
  }

  function percentile(sorted, p) { return sorted[clamp(Math.floor(p * sorted.length), 0, sorted.length - 1)]; }
  function ascending(a, b) { return a - b; }

  // An estimate is never certain, so the ends read as 99%+ and under 1%.
  function oddsText(chance) {
    var n = Math.round(chance * 100);
    return n >= 100 ? '99%+' : n <= 0 ? 'under 1%' : n + '%';
  }

  // simulate() input from a saved calculator state and its estimate().
  function dealOf(state, result) {
    var d = state.deal || {};
    return { purchase: d.purchase, arv: d.arv, targetProfit: d.target, arvSpreadPct: d.spread,
      sellingPct: d.selling, holdingPct: d.holding, rehabLow: result.totalLow, rehabHigh: result.totalHigh,
      unpricedTrades: result.unpricedTrades || [] };
  }

  // deal: { purchase, arv, arvSpreadPct, sellingPct, holdingPct, targetProfit, rehabLow, rehabHigh }
  // Same profit formula as flip-math.js, run over the rehab range and the ARV uncertainty.
  function simulate(deal) {
    deal = deal || {};
    if (deal.unpricedTrades && deal.unpricedTrades.length) return { valid: false, reason: 'unpriced-trades' };
    var purchase = money(deal.purchase), arv = money(deal.arv), target = money(deal.targetProfit);
    if (!purchase || !arv) return { valid: false };
    var spread = clamp(num(deal.arvSpreadPct), 0, 50) / 100;
    var sell = clamp(deal.sellingPct == null || deal.sellingPct === '' ? pricing.flip.sellingCostPct : num(deal.sellingPct), 0, 50) / 100;
    var hold = clamp(deal.holdingPct == null || deal.holdingPct === '' ? pricing.flip.holdingCostPct : num(deal.holdingPct), 0, 50) / 100;
    var lo = money(deal.rehabLow), hi = Math.max(lo, money(deal.rehabHigh));

    var next = rng(20240701), profits = [], offers = [], wins = 0, hits = 0;
    for (var i = 0; i < SIM_RUNS; i++) {
      var sale = triangular(next(), arv * (1 - spread), arv * (1 + spread));
      var rehab = triangular(next(), lo, hi);
      var profit = sale * (1 - sell) - (purchase + rehab) * (1 + hold);
      profits.push(profit);
      offers.push((sale * (1 - sell) - target) / (1 + hold) - rehab);
      if (profit > 0) wins++;
      if (profit >= target) hits++;
    }
    profits.sort(ascending); offers.sort(ascending);

    var min = profits[0], max = profits[profits.length - 1], BINS = 36, width = (max - min) / BINS || 1;
    var bins = [];
    for (var b = 0; b < BINS; b++) bins.push({ from: min + b * width, to: min + (b + 1) * width, count: 0 });
    profits.forEach(function (v) { bins[clamp(Math.floor((v - min) / width), 0, BINS - 1)].count++; });

    var median = percentile(profits, 0.5), cash = (purchase + (lo + hi) / 2) * (1 + hold);
    var chance = hits / SIM_RUNS;
    return {
      valid: true, runs: SIM_RUNS, bins: bins, target: target,
      chanceOfProfit: wins / SIM_RUNS, chanceOfTarget: chance,
      p10: Math.round(percentile(profits, 0.1)), p50: Math.round(median), p90: Math.round(percentile(profits, 0.9)),
      roiPct: Math.round(median / cash * 1000) / 10,
      maxOffer: Math.max(0, Math.round(percentile(offers, 1 - OFFER_CONFIDENCE))),
      offerConfidence: OFFER_CONFIDENCE,
      verdict: chance >= OFFER_CONFIDENCE ? 'likely' : chance >= 0.5 ? 'tossup' : 'unlikely'
    };
  }

  return {
    AREAS: AREAS, ITEMS: ITEMS, JOB_SIZES: JOB_SIZES, TRADES: TRADES, PRESETS: PRESETS, LIMITS: LIMITS,
    property: property, floorPlan: floorPlan, takeoff: takeoff, defaultQty: defaultQty,
    isCovered: isCovered, estimate: estimate, dealOf: dealOf, oddsText: oddsText, simulate: simulate
  };
});
