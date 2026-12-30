const { parse } = require('../public/js/calculators/rehab-parse');
const math = require('../public/js/calculators/rehab-math');

describe('house and deal facts', () => {
  test.each([
    ['3 bed 2 bath rambler, 1,600 sq ft', { sqft: 1600, beds: 3, baths: 2, stories: 1 }],
    ['three bedroom two bath two story 1850 square feet', { sqft: 1850, beds: 3, baths: 2, stories: 2 }],
    ['a 4/2 in Roseville, 2.1k sqft', { sqft: 2100, beds: 4, baths: 2 }],
    ['3br 1.5 bath, 1.5 story', { beds: 3, baths: 2, stories: 2 }],
    ['99,000 square feet', { sqft: 6000 }]
  ])('%s', (text, want) => expect(parse(text).property).toEqual(want));

  test.each([
    ['Buying at 190, ARV 340, want to make 25k', { purchase: 190000, arv: 340000, target: 25000 }],
    ['asking $215,000 and it should sell for 340k', { purchase: 215000, arv: 340000 }],
    ['purchase price is 190 thousand after repair value of $1.2 million', { purchase: 190000, arv: 1200000 }],
    ['190k purchase, 340k ARV, 30k profit', { purchase: 190000, arv: 340000, target: 30000 }]
  ])('%s', (text, want) => expect(parse(text).deal).toEqual(want));

  test('bedroom and bath counts are not read as work', () => {
    expect(parse('3 bedroom 2 bathroom house').picks).toEqual({});
  });
});

describe('work', () => {
  test.each([
    ['Gut the kitchen and baths', { 'kitchen.level': 'gut', 'baths.level': 'gut' }],
    ['kitchen and bathrooms are shot', { 'kitchen.level': 'gut', 'baths.level': 'gut' }],
    ['gut the kitchen and paint the bedrooms', { 'kitchen.level': 'gut', 'bedrooms.paint': 'on' }],
    ['the kitchen is dated', { 'kitchen.level': 'cosmetic' }],
    ['hardwood in the living room, carpet in the bedrooms', { 'living.floor': 'hardwood', 'bedrooms.floor': 'carpet' }],
    ['new floors and paint in the living room', { 'living.floor': 'lvp', 'living.paint': 'on' }],
    ['paint everything', { 'living.paint': 'on', 'kitchen.paint': 'on', 'bedrooms.paint': 'on' }],
    ['paint the exterior', { 'exterior.paint': 'on' }],
    ['new metal roof', { 'exterior.roof': 'metal' }],
    ['the roof leaks', { 'exterior.roof': 'repair' }],
    ['needs a new roof', { 'exterior.roof': 'asphalt' }],
    ['rip out the old carpet', { 'living.tearout': 'on', 'bedrooms.tearout': 'on' }],
    ['new kitchen floor', { 'kitchen.floor': 'lvp' }],
    ['new kitchen', { 'kitchen.level': 'gut' }],
    ['it is full of junk', { 'general.cleanout': 'on' }]
  ])('%s', (text, want) => expect(parse(text).picks).toEqual(want));

  test('run-on speech with no punctuation', () => {
    const r = parse('three bedroom two bath 1400 square feet gut the kitchen new hardwood in the living room paint everything new metal roof the furnace is dead buying at 190 ARV 340');
    expect(r.property).toEqual({ sqft: 1400, beds: 3, baths: 2 });
    expect(r.picks).toMatchObject({ 'kitchen.level': 'gut', 'living.floor': 'hardwood', 'living.paint': 'on', 'bedrooms.paint': 'on', 'exterior.roof': 'metal' });
    expect(r.picks['bedrooms.floor']).toBeUndefined();
    expect(r.trades).toEqual(['hvac']);
    expect(r.deal).toEqual({ purchase: 190000, arv: 340000 });
  });

  test('says no to work that is already fine', () => {
    const r = parse('Gut the baths. The roof is good. Leave the kitchen.');
    expect(r.picks).toEqual({ 'baths.level': 'gut' });
    expect(r.remove.sort()).toEqual(['exterior.roof', 'kitchen.level']);
    expect(parse("don't paint the bedrooms").picks).toEqual({});
  });

  test('job difficulty', () => {
    expect(parse('gut the kitchen, it is easy').job).toEqual({});
    expect(parse('easy kitchen gut').job).toEqual({ 'kitchen.level': 'easy' });
    expect(parse('high-end kitchen remodel').job).toEqual({ 'kitchen.level': 'hard' });
  });

  test('licensed trades are flagged, never priced', () => {
    const r = parse('old wiring, bad foundation, needs windows and a water heater');
    expect(r.trades.sort()).toEqual(['electrical', 'plumbing', 'structural', 'windows']);
    expect(r.picks).toEqual({});
  });
});

test('every result is something the calculator can price', () => {
  const r = parse('gut the whole house, tile everywhere, metal roof, new trim, popcorn, lights, doors, deck, fence, driveway, gutters, power wash, patch holes');
  Object.entries(r.picks).forEach(([id, key]) => {
    expect(math.ITEMS.find((i) => i.id === id).options.map((o) => o.key)).toContain(key);
  });
});

test.each([undefined, null, '', '   ', '$$$ ,,, ///', 'x'.repeat(50000), '<script>alert(1)</script>'])('odd input is harmless: %p', (v) => {
  expect(parse(v)).toMatchObject({ property: {}, picks: {}, trades: [], deal: {} });
});
