// public/js/calculators/rehab-board.js
// Ranks saved Rehab Calculator houses against one shared profit goal. Pure functions, no DOM.
// UMD: window.FCalc.rehabBoard + CommonJS.

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./rehab-math'));
  else { root.FCalc = root.FCalc || {}; root.FCalc.rehabBoard = factory(root.FCalc.rehab); }
})(typeof self !== 'undefined' ? self : this, function (math) {
  'use strict';

  function money(n) { return (n < 0 ? '-$' : '$') + Math.abs(Math.round(n)).toLocaleString('en-US'); }
  function amount(v) { var n = parseFloat(v); return isFinite(n) && n > 0 ? n : 0; }

  // Odds are compared as shown, so two houses that both read 100% are split by profit.
  var SORTS = [
    { key: 'odds', label: 'Best odds', by: function (r) { return r.odds; } },
    { key: 'profit', label: 'Most profit', by: function (r) { return r.sim.p50; } },
    { key: 'roi', label: 'Best ROI', by: function (r) { return r.sim.roiPct; } },
    { key: 'room', label: 'Most room on price', by: function (r) { return r.room; } }
  ];

  // The highest goal saved with any house, so no house is judged against an easier bar.
  function defaultGoal(houses) {
    return houses.reduce(function (m, h) { return Math.max(m, amount(h.state.deal.target)); }, 0);
  }

  // houses: [{ id, name, state }]. opts: { goal (blank for the default), sort }
  function rank(houses, opts) {
    opts = opts || {};
    var goal = opts.goal == null || opts.goal === '' ? defaultGoal(houses) : amount(opts.goal);
    var sort = SORTS.filter(function (s) { return s.key === opts.sort; })[0] || SORTS[0];
    var rows = houses.map(function (h) {
      var est = math.estimate(h.state), deal = math.dealOf(h.state, est);
      deal.targetProfit = goal;
      var sim = math.simulate(deal), purchase = amount(h.state.deal.purchase);
      return {
        id: h.id, name: h.name, property: est.property, purchase: purchase, arv: amount(h.state.deal.arv),
        rehabLow: est.totalLow, rehabHigh: est.totalHigh, ready: sim.valid, sim: sim,
        odds: sim.valid ? Math.round(sim.chanceOfTarget * 100) : null,
        room: sim.valid ? sim.maxOffer - purchase : null,
        noWork: !est.lines.length && !est.allowance,
        unpriced: est.unpricedTrades.map(function (t) { return t.label; }),
        tradeCosts: est.tradeCosts, unassignedAllowance: est.unassignedAllowance
      };
    });
    var ready = rows.filter(function (r) { return r.ready; });
    ready.sort(function (a, b) { return sort.by(b) - sort.by(a) || b.sim.p50 - a.sim.p50; });
    ready.forEach(function (r, i) { r.rank = i + 1; });

    // One dollar scale for every house, so the bars can be compared by eye.
    var lo = Math.min.apply(null, [0].concat(ready.map(function (r) { return r.sim.p10; })));
    var hi = Math.max.apply(null, [goal, 1].concat(ready.map(function (r) { return r.sim.p90; })));
    var pad = (hi - lo) * 0.04;
    return { goal: goal, sort: sort.key, scale: { min: lo - pad, max: hi + pad },
      rows: ready.concat(rows.filter(function (r) { return !r.ready; })), ready: ready.length };
  }

  function goalText(goal) { return goal ? 'make at least ' + money(goal) : 'break even or better'; }

  function headline(board) {
    var top = board.rows[0];
    if (!board.ready) return board.rows.some(function (r) { return r.unpriced.length; }) ?
      'Price every flagged trade before ranking incomplete houses.' : 'Add a purchase price and an ARV to a house to rank it.';
    if (board.ready === 1) return top.name + ': ' + math.oddsText(top.sim.chanceOfTarget) + ' chance to ' + goalText(board.goal) + '. Price another house to compare.';
    var best = board.rows.slice(0, board.ready).reduce(function (m, r) { return Math.max(m, r.odds); }, 0);
    if (best < 50) return 'None of these is likely to ' + goalText(board.goal) + ' at its current price.';
    if (board.sort === 'profit') return top.name + ' has the highest typical profit, ' + money(top.sim.p50) + '.';
    if (board.sort === 'roi') return top.name + ' has the best typical return, ' + top.sim.roiPct + '%.';
    if (board.sort === 'room') return top.room >= 0 ? top.name + ' has the most room on price, ' + money(top.room) + '.' : 'Every house is priced above what you should pay. ' + top.name + ' is closest.';
    return top.name + ' has the best odds: ' + math.oddsText(top.sim.chanceOfTarget) + ' chance to ' + goalText(board.goal) + '.';
  }

  // What to do about the price of one house.
  function advice(row, goal) {
    if (!row.ready) return 'Complete the costs and deal inputs before deciding on an offer.';
    var pct = Math.round(row.sim.offerConfidence * 100) + '%';
    if (!row.sim.maxOffer) return 'No price gives you ' + pct + ' odds to ' + goalText(goal) + '.';
    if (row.room >= 0) return 'You could pay up to ' + money(row.sim.maxOffer) + ' and keep ' + pct + ' odds.';
    return 'Offer ' + money(row.sim.maxOffer) + ' or less for ' + pct + ' odds. That’s ' + money(-row.room) + ' under this price.';
  }

  return { SORTS: SORTS, rank: rank, headline: headline, advice: advice, defaultGoal: defaultGoal };
});
