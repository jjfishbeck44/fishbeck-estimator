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
  document.body.innerHTML = BODY;
  jest.resetModules();
  window.FCalc = {
    pricing: require('../public/js/calculators/pricing'),
    rehab: require('../public/js/calculators/rehab-math')
  };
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
  expect($('deal').querySelector('.verdict-pct').textContent).toBe('100%');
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
