const fs = require('fs');
const path = require('path');
const rehab = require('../public/js/calculators/rehab-math');
const flip = require('../public/js/calculators/flip-math');
const pricing = require('../public/js/calculators/pricing');
const { buildSystemPrompt } = require('../lib/prompt');

const KB = path.join(__dirname, '..', 'Fishbeck_AI_OS', '09_Knowledge_Base', 'Pricing');
const csv = Object.fromEntries(fs.readFileSync(path.join(KB, 'Market_Rates_2024.csv'), 'utf8').trim().split('\n').slice(1)
  .map((l) => l.split(',')).map((c) => [c[0], { low: +c[4], high: +c[5], scope: c[6] }]));
const PROPERTY = { sqft: 1400, beds: 3, baths: 2, stories: 1 };

describe('rates come from the Knowledge Base', () => {
  test.each(Object.entries(pricing.rehab.rates))('%s matches its source', (_, rate) => {
    if (rate.source === 'estimator') {
      const line = buildSystemPrompt().split('\n').find((l) => l.startsWith('- ' + rate.line));
      const [low, high] = line.match(/\$([\d,.]+)–\$([\d,.]+)/).slice(1).map((s) => Number(s.replace(/,/g, '')));
      expect(rate.range).toEqual([low, high]);
    } else {
      expect(rate.range).toEqual([csv[rate.source].low, csv[rate.source].high]);
      expect(csv[rate.source].scope).toBe('in-scope');
    }
  });

  test('contingency matches the bidding guidance', () => {
    const [lo, hi] = pricing.rehab.contingencyPct;
    expect(fs.readFileSync(path.join(KB, 'Market_Rates_2024.md'), 'utf8')).toContain(`**${lo}–${hi}% renovation**`);
  });

  test('every item option and preset pick refers to something real', () => {
    rehab.ITEMS.forEach((i) => i.options.forEach((o) => expect(pricing.rehab.rates[o.rate]).toBeDefined()));
    Object.values(rehab.PRESETS).forEach((p) => Object.entries(p.picks).forEach(([id, opt]) => {
      expect(rehab.ITEMS.find((i) => i.id === id).options.map((o) => o.key)).toContain(opt);
    }));
  });
});

describe('floor plan', () => {
  const cases = [];
  for (const sqft of [400, 900, 1400, 2600, 6000]) for (const beds of [1, 3, 6]) for (const baths of [1, 2, 4]) cases.push([sqft, beds, baths]);

  test.each(cases)('%i sq ft, %i bed, %i bath tiles the house exactly', (sqft, beds, baths) => {
    const plan = rehab.floorPlan({ sqft, beds, baths });
    const area = plan.rooms.reduce((s, r) => s + r.w * r.d, 0);
    expect(area).toBeCloseTo(sqft, 3);
    expect(plan.rooms.filter((r) => r.area === 'bedrooms')).toHaveLength(beds);
    expect(plan.rooms.filter((r) => r.area === 'baths')).toHaveLength(baths);
    plan.rooms.forEach((r) => {
      expect(r.w).toBeGreaterThan(0);
      expect(r.d).toBeGreaterThan(0);
      expect(r.x + r.w).toBeLessThanOrEqual(plan.width + 1e-6);
      expect(r.z + r.d).toBeLessThanOrEqual(plan.depth + 1e-6);
    });
    plan.rooms.forEach((a, i) => plan.rooms.slice(i + 1).forEach((b) => {
      const overlap = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.z + a.d, b.z + b.d) - Math.max(a.z, b.z));
      expect(overlap).toBeLessThan(1e-6);
    }));
  });

  test('bad input falls back to safe values', () => {
    expect(rehab.property({ sqft: 'abc', beds: -4, baths: 99, stories: null })).toEqual({ sqft: 1400, beds: 1, baths: 4, stories: 1 });
    expect(rehab.property()).toEqual(PROPERTY);
  });

  test('a second story halves the roof and adds exterior wall', () => {
    const a = rehab.takeoff(PROPERTY), b = rehab.takeoff({ ...PROPERTY, stories: 2 });
    expect(b.roof).toBeCloseTo(a.roof / 2);
    expect(b.exteriorWall).toBeGreaterThan(a.exteriorWall);
  });
});

describe('estimate', () => {
  test('nothing picked costs nothing', () => {
    const r = rehab.estimate({ property: PROPERTY });
    expect([r.lines.length, r.totalLow, r.totalHigh]).toEqual([0, 0, 0]);
  });

  test('two gut baths, by hand', () => {
    const r = rehab.estimate({ property: PROPERTY, picks: { 'baths.level': 'gut' } });
    expect([r.subtotalLow, r.subtotalHigh]).toEqual([12000, 28000]);
    expect([r.contingencyLow, r.contingencyHigh]).toEqual([600, 2240]);
    expect([r.totalLow, r.totalHigh]).toEqual([12600, 30240]);
  });

  test('a gut kitchen does not charge separately for floor, paint, or lights', () => {
    const extras = { 'kitchen.floor': 'tile', 'kitchen.paint': 'on', 'kitchen.lights': 'on' };
    const gut = rehab.estimate({ property: PROPERTY, picks: { 'kitchen.level': 'gut', ...extras } });
    const cosmetic = rehab.estimate({ property: PROPERTY, picks: { 'kitchen.level': 'cosmetic', ...extras } });
    expect(gut.lines.map((l) => l.id)).toEqual(['kitchen.level']);
    expect(cosmetic.lines).toHaveLength(4);
  });

  test('quantity override replaces the takeoff, and zero is respected', () => {
    const picks = { 'living.patch': 'on' };
    expect(rehab.estimate({ property: PROPERTY, picks, qty: { 'living.patch': 10 } }).subtotalLow).toBe(750);
    expect(rehab.estimate({ property: PROPERTY, picks, qty: { 'living.patch': 0 } }).subtotalLow).toBe(0);
  });

  test('allowance is added without contingency; trades are listed but not priced', () => {
    const r = rehab.estimate({ property: PROPERTY, trades: ['hvac', 'nope'], allowance: 9000 });
    expect([r.totalLow, r.totalHigh]).toEqual([9000, 9000]);
    expect(r.trades.map((t) => t.key)).toEqual(['hvac']);
  });

  test('legacy allowance remains in budget but never resolves a named trade', () => {
    const state = { property: PROPERTY, trades: ['hvac', 'electrical'], allowance: 9000, tradeAllowances: { hvac: 10000 }, deal: { purchase: 200000, arv: 320000 } };
    const r = rehab.estimate(state);
    expect(r).toMatchObject({ totalLow: 19000, totalHigh: 19000, unassignedAllowance: 9000, costsComplete: false });
    expect(r.unpricedTrades.map(t => t.key)).toEqual(['electrical']);
    expect(rehab.simulate(rehab.dealOf(state, r))).toEqual({ valid: false, reason: 'unpriced-trades' });
  });

  test.each([0, -10, 0.2, 'NaN', Infinity, true, '100x', null])('invalid trade cost %s stays unresolved', (amount) => {
    const r = rehab.estimate({ property: PROPERTY, trades: ['hvac'], tradeAllowances: { hvac: amount, electrical: 20000 } });
    expect(r.costsComplete).toBe(false);
    expect(r.totalLow).toBe(0);
    expect(r.unpricedTrades[0].key).toBe('hvac');
  });

  test('explicit trade costs are separate from extra allowances and ignored when not flagged', () => {
    const r = rehab.estimate({ property: PROPERTY, trades: ['hvac', 'electrical'], allowance: 1000, tradeAllowances: { hvac: 10000, electrical: 15000, plumbing: 5000 } });
    expect(r.costsComplete).toBe(true);
    expect(r.unpricedTrades).toEqual([]);
    expect([r.totalLow, r.totalHigh]).toEqual([26000, 26000]);
  });

  test.each(Object.keys(rehab.PRESETS))('%s preset totals add up', (key) => {
    const r = rehab.estimate({ property: PROPERTY, picks: rehab.PRESETS[key].picks });
    expect(r.subtotalLow).toBe(r.lines.reduce((s, l) => s + l.low, 0));
    expect(r.subtotalHigh).toBe(Object.values(r.byArea).reduce((s, a) => s + a.high, 0));
    expect(r.totalLow).toBeLessThan(r.totalHigh);
  });
});

describe('simulate', () => {
  const DEAL = { purchase: 200000, arv: 320000, rehabLow: 50000, rehabHigh: 50000, arvSpreadPct: 0 };

  test('with no uncertainty it equals the Fix & Flip calculator', () => {
    const s = rehab.simulate(DEAL), f = flip.calculate({ purchase: 200000, rehab: 50000, arv: 320000 });
    expect(s.p50).toBe(f.profit);
    expect([s.p10, s.p90]).toEqual([f.profit, f.profit]);
    expect(s.roiPct).toBe(f.roiPct);
    expect(s.chanceOfProfit).toBe(1);
  });

  test('buying at the max offer meets the goal at the stated confidence', () => {
    const deal = { ...DEAL, rehabLow: 30000, rehabHigh: 80000, arvSpreadPct: 10, targetProfit: 25000 };
    const s = rehab.simulate(deal);
    const atOffer = rehab.simulate({ ...deal, purchase: s.maxOffer });
    expect(atOffer.chanceOfTarget).toBeCloseTo(s.offerConfidence, 2);
  });

  test('is repeatable and counts every run', () => {
    const deal = { ...DEAL, rehabHigh: 90000, arvSpreadPct: 10 };
    expect(rehab.simulate(deal)).toEqual(rehab.simulate(deal));
    const s = rehab.simulate(deal);
    expect(s.bins.reduce((t, b) => t + b.count, 0)).toBe(s.runs);
    expect(s.p10).toBeLessThan(s.p50);
    expect(s.p50).toBeLessThan(s.p90);
  });

  test('verdict follows the odds', () => {
    expect(rehab.simulate(DEAL).verdict).toBe('likely');
    expect(rehab.simulate({ ...DEAL, purchase: 300000 }).verdict).toBe('unlikely');
  });

  test('needs a price and an ARV', () => {
    expect(rehab.simulate({ purchase: 0, arv: 1 }).valid).toBe(false);
    expect(rehab.simulate().valid).toBe(false);
  });
});

describe('job difficulty', () => {
  const price = (size, key = 'gut') => rehab.estimate({ property: PROPERTY, picks: { 'kitchen.level': key }, job: { 'kitchen.level': size } }).lines[0];

  test('splits the kitchen gut range into thirds that meet end to end', () => {
    const [easy, typical, hard] = ['easy', 'typical', 'hard'].map((s) => price(s));
    const [lo, hi] = pricing.rehab.rates.kitchenGut.range;
    expect([easy.low, hard.high]).toEqual([lo, hi]);
    expect([easy.high, typical.high]).toEqual([typical.low, hard.low]);
    expect(easy.label).toContain('(easy job)');
  });

  test('unset or unknown keeps the full range, and only remodels are graded', () => {
    expect([price(undefined).low, price('nope').high]).toEqual(pricing.rehab.rates.kitchenGut.range);
    const paint = rehab.estimate({ property: PROPERTY, picks: { 'living.paint': 'on' }, job: { 'living.paint': 'hard' } }).lines[0];
    expect(paint.rate).toEqual(pricing.rehab.rates.paint.range);
  });
});

describe('renovation film', () => {
  const { steps } = require('../public/js/rehab-film');

  test('film ends with a known-costs-only label when trades are unresolved', () => {
    const r = rehab.estimate({ property: PROPERTY, picks: rehab.PRESETS.refresh.picks, trades: ['hvac'], allowance: 1 });
    const end = steps(r).at(-1);
    expect(end.title).toBe('Known costs only');
    expect(end.totalHigh).toBe(r.totalHigh);
  });

  test.each(Object.keys(rehab.PRESETS))('%s: every line appears once and the end equals the budget', (key) => {
    const r = rehab.estimate({ property: PROPERTY, picks: rehab.PRESETS[key].picks, allowance: 4000 });
    const s = steps(r), work = s.filter((x) => !x.final), end = s[s.length - 1];
    expect(work[work.length - 1].picks.slice().sort()).toEqual(r.lines.map((l) => l.id).sort());
    expect([end.totalLow, end.totalHigh]).toEqual([r.totalLow, r.totalHigh]);
    expect(work[work.length - 1].totalHigh).toBe(r.subtotalHigh);
  });

  test('nothing picked means no film', () => expect(steps(rehab.estimate({ property: PROPERTY }))).toEqual([]));

  test('every item in the catalogue belongs to exactly one scene', () => {
    rehab.ITEMS.forEach((i) => {
      const s = steps(rehab.estimate({ property: PROPERTY, picks: { [i.id]: i.options[0].key } }));
      expect(s).toHaveLength(2);
    });
  });
});
