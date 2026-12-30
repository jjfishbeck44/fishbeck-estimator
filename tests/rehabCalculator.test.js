/**
 * @jest-environment jsdom
 */
const fs = require('fs');
const path = require('path');

const PUBLIC = path.join(__dirname, '..', 'public');
const HTML = fs.readFileSync(path.join(PUBLIC, 'rehab-calculator.html'), 'utf8');
const BODY = HTML.match(/<body[^>]*>([\s\S]*)<\/body>/)[1].replace(/<script[\s\S]*?<\/script>/g, '');
const KEY = 'fishbeck_rehab_draft';

const $ = (id) => document.getElementById(id);
const button = (text) => [...document.querySelectorAll('button')].find((b) => b.textContent === text);
const type = (id, value) => { $(id).value = value; $(id).dispatchEvent(new Event('input')); };
const encode = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');

function boot({ hash = '', draft } = {}) {
  localStorage.clear();
  if (draft !== undefined) localStorage.setItem(KEY, draft);
  window.location.hash = hash;
  window.matchMedia = () => ({ matches: true });   // reduced motion: totals update at once
  Element.prototype.scrollIntoView = () => {};
  window.scrollTo = () => {};
  document.body.innerHTML = BODY;
  jest.resetModules();
  window.FCalc = {
    pricing: require('../public/js/calculators/pricing'),
    rehab: require('../public/js/calculators/rehab-math'),
    rehabParse: require('../public/js/calculators/rehab-parse'),
    rehabBoard: require('../public/js/calculators/rehab-board')
  };
  require('../public/js/rehab-houses');
  window.FRehabFilm = require('../public/js/rehab-film');
  window.FPdf = require('../public/js/pdf-export');
  require('../public/js/rehab-calculator');
}

test('works without 3D: says so and still prices a preset', () => {
  boot();
  expect($('stage-fallback').classList.contains('hidden')).toBe(false);
  expect($('stage-total').textContent).toBe('$0');
  button('Rental refresh').click();
  expect($('stage-total').textContent).toMatch(/^\$[\d,]+–\$[\d,]+$/);
  expect(button('Rental refresh').getAttribute('aria-pressed')).toBe('true');
});

test('editing a quantity re-prices the line and the total', () => {
  boot();
  document.querySelector('[data-focus="living.patch"]').click();
  expect($('stage-total').textContent).toBe('$236–$648');   // 3 patches at $75–$200, plus 5% / 8%
  const qty = document.querySelector('[data-focus="living.patch:qty"]');
  qty.value = '10'; qty.dispatchEvent(new Event('input'));
  expect($('stage-total').textContent).toBe('$788–$2,160');
});

test('a gut kitchen shows its floor and paint as included', () => {
  boot();
  $('tab-kitchen').click();
  button('Gut & rebuild').click();
  expect(document.querySelectorAll('.work.is-covered')).toHaveLength(3);
});

test('deal section shows odds only once it has a price and an ARV', () => {
  boot();
  type('purchase', '200000');
  expect($('deal').querySelector('.verdict')).toBeNull();
  type('arv', '320000');
  expect($('deal').querySelector('.verdict-pct').textContent).toBe('99%+');
  expect($('deal').querySelectorAll('.hist rect').length).toBeGreaterThan(10);
});

test('draft survives a reload', () => {
  boot();
  button('Fix & flip').click();
  const saved = localStorage.getItem(KEY), total = $('stage-total').textContent;
  boot({ draft: saved });
  expect($('stage-total').textContent).toBe(total);
});

test('a shared link wins over the saved draft', () => {
  boot({ hash: '#d=' + encode({ property: { sqft: 2000, beds: 4, baths: 3, stories: 2 }, picks: { 'baths.level': 'gut' } }), draft: '{"property":{"sqft":900}}' });
  expect($('sqft').value).toBe('2000');
  expect($('stage-total').textContent).toBe('$18,900–$45,360');   // 3 gut baths plus contingency
});

test.each([
  ['garbage', '#d=%%%'],
  ['wrong types', '#d=' + encode({ property: 'x', picks: [], qty: null, trades: 'hvac', deal: 7 })],
  ['hostile values', '#d=' + encode({ property: { sqft: 1e12 }, picks: { 'living.floor': '<img src=x>', constructor: 'on' }, qty: { 'living.paint': -5 }, trades: ['<b>'], deal: { arv: '<script>' } })]
])('bad shared link (%s) is ignored safely', (_, hash) => {
  boot({ hash });
  expect($('stage-total').textContent).toBe('$0');
  expect(document.body.innerHTML).not.toContain('<img src=x>');
  expect(Number($('sqft').value)).toBeLessThanOrEqual(6000);
});

test('the quote link fits the estimator input for every preset', () => {
  ['Rental refresh', 'Fix & flip', 'Top to bottom'].forEach((name) => {
    boot();
    button(name).click();
    const text = new URL($('quote-link').href).searchParams.get('prefill');
    expect(text).toContain('1,400 sq ft, 3 bed, 2 bath');
    expect(text.length).toBeLessThanOrEqual(1000);
  });
});

test('flagged trades are called out until there is an allowance', () => {
  boot();
  document.querySelector('[data-focus="living.paint"]').click();
  $('tab-general').click();
  document.querySelector('[data-focus="trade:hvac"]').click();
  expect($('budget').querySelector('.warn').textContent).toContain('heating and cooling');
  type('allowance', '5000');
  expect($('budget').querySelector('.warn')).toBeNull();
});

describe('tell us about the house', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => { jest.useRealTimers(); delete window.webkitSpeechRecognition; });
  const say = (text) => { type('describe', text); jest.runAllTimers(); };
  const heard = () => [...$('heard').children].map((li) => li.textContent);

  test('fills in the house, the work, and the deal', () => {
    boot();
    say('4 bed 3 bath, 2,000 sq ft. Gut the baths. Furnace is dead. Buying at 190, ARV 340.');
    expect([$('sqft').value, $('beds').value, $('baths').value, $('purchase').value, $('arv').value]).toEqual(['2000', '4', '3', '190000', '340000']);
    expect($('stage-total').textContent).toBe('$18,900–$45,360');
    expect(heard()).toEqual(expect.arrayContaining(['2,000 sq ft', 'Bathroom remodel: gut & rebuild', 'Flagged: heating and cooling', 'Buy at $190,000']));
    expect($('deal').querySelector('.verdict')).not.toBeNull();
  });

  test('deleting words undoes them but keeps earlier manual picks', () => {
    boot();
    document.querySelector('[data-focus="living.patch"]').click();
    say('gut the kitchen');
    expect($('stage-total').textContent).not.toBe('$236–$648');
    say('');
    expect($('stage-total').textContent).toBe('$236–$648');
  });

  test('says so when nothing was understood', () => {
    boot();
    say('the weather is lovely this afternoon in town');
    expect(heard()[0]).toContain('Nothing we can price yet');
  });

  test('voice fills the same box, and a blocked mic explains itself', () => {
    let ear;
    window.webkitSpeechRecognition = function () { ear = this; this.start = () => {}; this.stop = () => this.onend(); };
    boot();
    $('mic').click();
    ear.onresult({ results: [[{ transcript: 'gut the bathrooms' }]] });
    expect($('describe').value).toBe('gut the bathrooms');
    expect($('stage-total').textContent).toBe('$12,600–$30,240');
    ear.onerror({ error: 'not-allowed' });
    expect($('mic-note').textContent).toContain('blocked the microphone');
    expect($('mic').textContent).toBe('Speak');
  });

  test('no mic button when the browser has no speech support', () => {
    boot();
    expect($('mic').classList.contains('hidden')).toBe(true);
  });
});

test('job difficulty narrows the price and survives a shared link', () => {
  boot();
  $('tab-baths').click();
  button('Gut & rebuild').click();
  button('Easy').click();
  const total = $('stage-total').textContent;
  expect(total).toBe('$12,600–$18,721');
  const saved = JSON.parse(localStorage.getItem(KEY));
  boot({ hash: '#d=' + encode(saved) });
  expect($('stage-total').textContent).toBe(total);
});

describe('saved houses', () => {
  const HOUSES = 'fishbeck_rehab_houses';
  const stored = () => JSON.parse(localStorage.getItem(HOUSES)).houses;
  const names = () => [...document.querySelectorAll('.deal-name')].map((n) => n.textContent);
  const act = (label) => document.querySelector(`[aria-label="${label}"]`).click();
  const saveAs = (name) => { $('house-name').value = name; $('house-save').click(); };
  const price = (buy, arv) => { type('purchase', buy); type('arv', arv); };

  function two() {
    boot();
    button('Rental refresh').click(); price('250000', '320000'); saveAs('Oak St');
    $('house-new').click();
    button('Rental refresh').click(); price('180000', '320000'); saveAs('Elm St');
  }

  test('save two, compare, and the better deal ranks first', () => {
    two();
    expect($('board-count').textContent).toBe('2');
    $('board-btn').click();
    expect($('layout').classList.contains('hidden')).toBe(true);
    expect(names()).toEqual(['Elm St', 'Oak St']);
    expect($('board-headline').textContent).toContain('Elm St has the best odds');
  });

  test('a saved house keeps itself up to date, and only that house', () => {
    two();
    const oak = JSON.stringify(stored()[0]);
    type('purchase', '199000');
    expect(stored()[1].state.deal.purchase).toBe('199000');
    expect(JSON.stringify(stored()[0])).toBe(oak);
  });

  test('opening a house loads it and later edits go to it', () => {
    two();
    $('board-btn').click(); act('Open Oak St');
    expect([$('house-name').value, $('purchase').value]).toEqual(['Oak St', '250000']);
    expect($('layout').classList.contains('hidden')).toBe(false);
    type('purchase', '240000');
    expect(stored().map((h) => h.state.deal.purchase)).toEqual(['240000', '180000']);
  });

  test('the example and New house never overwrite a saved house', () => {
    two();
    const before = JSON.stringify(stored());
    jest.useFakeTimers();
    $('example').click(); jest.runAllTimers();
    jest.useRealTimers();
    expect($('purchase').value).toBe('190000');
    expect(JSON.stringify(stored())).toBe(before);
  });

  test('unsaved work can be brought back after opening another house', () => {
    two();
    $('house-new').click();
    price('111000', '222000');
    $('board-btn').click(); act('Open Oak St');
    expect($('note').classList.contains('hidden')).toBe(false);
    $('note-undo').click();
    expect([$('purchase').value, $('house-name').value]).toEqual(['111000', '']);
    expect(stored()[0].state.deal.purchase).toBe('250000');
  });

  test('remove and undo put the house back in place', () => {
    two();
    $('board-btn').click();
    act('Remove Elm St');
    expect(names()).toEqual(['Oak St']);
    $('note-undo').click();
    expect(names()).toEqual(['Elm St', 'Oak St']);
    expect(stored().map((h) => h.name)).toEqual(['Oak St', 'Elm St']);
  });

  test('duplicate is independent of the original', () => {
    two();
    $('board-btn').click(); act('Duplicate Oak St');
    expect(stored().map((h) => h.name)).toEqual(['Oak St', 'Oak St (copy)', 'Elm St']);
    act('Open Oak St (copy)');
    type('purchase', '100000');
    expect(stored()[0].state.deal.purchase).toBe('250000');
  });

  test('a reload reopens the same saved house', () => {
    two();
    const draft = localStorage.getItem(KEY), houses = localStorage.getItem(HOUSES);
    const setItem = Storage.prototype.clear;
    Storage.prototype.clear = function () { setItem.call(this); this.setItem(HOUSES, houses); };
    boot({ draft });
    Storage.prototype.clear = setItem;
    expect($('house-name').value).toBe('Elm St');
    type('purchase', '170000');
    expect(stored()[1].state.deal.purchase).toBe('170000');
  });

  test('a house removed in another tab is not resurrected by an edit here', () => {
    two();
    localStorage.setItem(HOUSES, JSON.stringify({ houses: [] }));
    type('purchase', '170000');
    expect(stored()).toEqual([]);
    expect($('house-save').classList.contains('hidden')).toBe(false);
  });

  test('changing the goal re-ranks without touching the houses', () => {
    two();
    const before = JSON.stringify(stored());
    $('board-btn').click();
    jest.useFakeTimers();
    type('board-goal', '90000'); jest.runAllTimers();
    jest.useRealTimers();
    expect($('board-headline').textContent).toContain('None of these is likely to make at least $90,000');
    expect(JSON.stringify(stored())).toBe(before);
  });

  test('typing a goal then pressing a button does not rebuild the list under the pointer', () => {
    two();
    $('board-btn').click();
    jest.useFakeTimers();
    $('board-goal').focus();
    type('board-goal', '30000');
    const remove = document.querySelector('[aria-label="Remove Elm St"]');
    remove.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    $('board-goal').blur();
    jest.advanceTimersByTime(500);
    expect(remove.isConnected).toBe(true);
    remove.dispatchEvent(new Event('pointerup', { bubbles: true }));
    remove.click();
    jest.advanceTimersByTime(500);
    jest.useRealTimers();
    expect(names()).toEqual(['Oak St']);
    expect(JSON.parse(localStorage.getItem(HOUSES)).goal).toBe('30000');
  });

  test('damaged or hostile saved data is cleaned, not trusted', () => {
    boot();
    localStorage.setItem(HOUSES, JSON.stringify({ sort: '<b>', goal: 'x', houses: [null, 7, { id: '"><img src=x>', name: 'bad' }, { id: 'abcd', name: '<img src=x onerror=alert(1)>', state: { picks: { 'living.floor': '<script>' } } }, { id: 'abcd', name: 'dup' }] }));
    $('board-btn').click();
    expect(names()).toEqual(['<img src=x onerror=alert(1)>']);
    expect($('board').querySelector('img')).toBeNull();
  });

  test('says so when the browser will not store anything', () => {
    boot();
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = () => { throw new Error('blocked'); };
    saveAs('Oak St');
    Storage.prototype.setItem = setItem;
    expect($('note-text').textContent).toContain('blocking storage');
    expect($('house-save').classList.contains('hidden')).toBe(false);
  });
});
