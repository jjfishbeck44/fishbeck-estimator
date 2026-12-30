const { rank, headline, advice } = require('../public/js/calculators/rehab-board');
const math = require('../public/js/calculators/rehab-math');

const house = (id, deal, extra = {}) => ({ id, name: id, state: { property: math.property(), picks: { 'baths.level': 'gut' }, qty: {}, job: {}, trades: [], allowance: 0, deal: { spread: '10', target: '', ...deal }, ...extra } });
const CHEAP = house('cheap', { purchase: '150000', arv: '300000', target: '25000' });
const FAIR = house('fair', { purchase: '230000', arv: '320000', target: '10000' });
const DEAR = house('dear', { purchase: '300000', arv: '320000' });
const BLANK = house('blank', {});
const ids = (b) => b.rows.map((r) => r.id);

describe('rank', () => {
  test('best odds first, houses without numbers last and unranked', () => {
    const b = rank([BLANK, DEAR, CHEAP, FAIR]);
    expect(ids(b)).toEqual(['cheap', 'fair', 'dear', 'blank']);
    expect(b.rows.map((r) => r.rank)).toEqual([1, 2, 3, undefined]);
    expect(b.ready).toBe(3);
  });

  test('every house is held to the same goal: the highest saved, or the one typed', () => {
    expect(rank([FAIR, CHEAP]).goal).toBe(25000);
    expect(rank([FAIR, CHEAP], { goal: '60000' }).rows.every((r) => r.sim.target === 60000)).toBe(true);
    expect(rank([FAIR, CHEAP], { goal: '0' }).goal).toBe(0);
  });

  test('ranking does not change the saved houses', () => {
    const before = JSON.stringify([CHEAP, FAIR]);
    rank([CHEAP, FAIR], { goal: 99999, sort: 'roi' });
    expect(JSON.stringify([CHEAP, FAIR])).toBe(before);
  });

  test('odds match what the calculator shows for the same goal', () => {
    const est = math.estimate(CHEAP.state), sim = math.simulate(math.dealOf(CHEAP.state, est));
    expect(rank([CHEAP]).rows[0].sim).toEqual(sim);
  });

  test('equal odds are split by typical profit', () => {
    const a = house('a', { purchase: '100000', arv: '300000' }), b = house('b', { purchase: '60000', arv: '300000' });
    const r = rank([a, b]);
    expect(r.rows.map((x) => x.odds)).toEqual([100, 100]);
    expect(ids(r)).toEqual(['b', 'a']);
  });

  test('each order sorts by its own number', () => {
    const big = house('big', { purchase: '500000', arv: '800000' }), small = house('small', { purchase: '40000', arv: '130000' });
    expect(ids(rank([small, big], { sort: 'profit' }))[0]).toBe('big');
    expect(ids(rank([big, small], { sort: 'roi' }))[0]).toBe('small');
    const room = rank([DEAR, CHEAP], { sort: 'room' }).rows;
    expect(room[0].room).toBeGreaterThan(room[1].room);
    expect(rank([big], { sort: 'nonsense' }).sort).toBe('odds');
  });

  test('all bars, break even, and the goal fit on one scale', () => {
    const b = rank([CHEAP, FAIR, DEAR], { goal: 200000 });
    b.rows.forEach((r) => { expect(r.sim.p10).toBeGreaterThan(b.scale.min); expect(r.sim.p90).toBeLessThan(b.scale.max); });
    expect(b.scale.min).toBeLessThan(0);
    expect(b.scale.max).toBeGreaterThan(200000);
  });

  test('flagged trades show as uncounted until there is an allowance', () => {
    expect(rank([house('x', {}, { trades: ['hvac'] })]).rows[0].unpriced).toEqual(['Heating and cooling']);
    expect(rank([house('x', {}, { trades: ['hvac'], allowance: 8000 })]).rows[0].unpriced).toEqual([]);
  });

  test('an empty board is fine', () => {
    expect(rank([])).toMatchObject({ rows: [], ready: 0, goal: 0 });
    expect(headline(rank([]))).toContain('Add a purchase price');
  });
});

describe('plain-English summary', () => {
  test('names the leader', () => expect(headline(rank([DEAR, CHEAP]))).toMatch(/^cheap has the best odds: (\d+%|99%\+) chance to make at least \$25,000\.$/));
  test('does not crown a winner when every deal is bad', () => {
    expect(headline(rank([DEAR, house('worse', { purchase: '320000', arv: '320000' })]))).toBe('None of these is likely to break even or better at its current price.');
  });
  test('price advice points the right way', () => {
    const b = rank([CHEAP, DEAR]);
    expect(advice(b.rows[0], b.goal)).toMatch(/^You could pay up to \$/);
    expect(advice(b.rows[1], b.goal)).toMatch(/^Offer \$[\d,]+ or less for 80% odds/);
    const none = rank([house('n', { purchase: '10000', arv: '20000' })], { goal: 90000 });
    expect(advice(none.rows[0], none.goal)).toMatch(/^No price gives you 80% odds/);
  });
});
