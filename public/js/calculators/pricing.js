// public/js/calculators/pricing.js
// ============================================================================
//  SINGLE SOURCE OF TRUTH FOR ALL DOLLAR-BASED CALCULATOR RATES
//  ⬇⬇⬇  EDIT THE NUMBERS BELOW — they are PLACEHOLDERS, not real quotes.  ⬇⬇⬇
//  Every range is [low, high] in US dollars unless noted. Update these to your
//  actual Twin Cities pricing; the calculators read straight from this file.
// ============================================================================
// UMD: browser global (window.FCalc.pricing) + CommonJS (Jest).

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else { root.FCalc = root.FCalc || {}; root.FCalc.pricing = factory(); }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  return {
    // --- Tool rental: dollars per hour (your equipment) ---
    toolRental: {
      paver_lifter:     { label: 'Paver lifter',     perHour: 75 },
      paint_sprayer:    { label: 'Paint sprayer',    perHour: 60 },
      floor_sander:     { label: 'Floor sander',     perHour: 65 },
      jackhammer:       { label: 'Jackhammer',       perHour: 55 },
      enclosed_trailer: { label: 'Enclosed trailer', perHour: 50 },
      utility_trailer:  { label: 'Utility trailer',  perHour: 35 }
    },

    // --- Snow removal: per-visit cost range by property tier ---
    snow: {
      tiers: {
        driveway_small: { label: 'Residential driveway (1–2 cars)', perVisit: [45, 75] },
        driveway_large: { label: 'Large/long driveway',            perVisit: [75, 130] },
        lot_small:      { label: 'Small lot (≤10 stalls)',         perVisit: [150, 300] },
        lot_large:      { label: 'Large lot (10+ stalls)',         perVisit: [300, 650] }
      },
      defaultVisitsPerSeason: 12   // typical Twin Cities plowable events
    },

    // --- Rental unit turn: base by unit size + per-item scope ranges ---
    unitTurn: {
      sizeMultiplier: { studio: 0.8, '1br': 1.0, '2br': 1.35, '3br': 1.7 },
      items: {
        full_paint:      { label: 'Full repaint (walls, ceilings, trim)', range: [600, 1400] },
        deep_clean:      { label: 'Deep clean',                           range: [200, 450] },
        lvp_flooring:    { label: 'New LVP flooring',                     range: [900, 2200] },
        carpet:          { label: 'New carpet',                          range: [500, 1200] },
        appliance_clean: { label: 'Appliance clean / detail',            range: [100, 250] },
        cabinet_hardware:{ label: 'Cabinet hardware + fixtures',         range: [150, 450] },
        drywall_patch:   { label: 'Drywall patch & repair',             range: [150, 600] }
      }
    },

    // --- Repair vs. replace: repair & replace ranges + typical lifespan (yrs) ---
    repairReplace: {
      roof:         { label: 'Roof',          repair: [400, 1500],  replace: [9000, 22000], lifespanYears: 25 },
      furnace:      { label: 'Furnace',       repair: [200, 900],   replace: [4500, 9000],  lifespanYears: 18 },
      water_heater: { label: 'Water heater',  repair: [150, 600],   replace: [1400, 3200],  lifespanYears: 12 },
      central_ac:   { label: 'Central A/C',   repair: [250, 1200],  replace: [4000, 8500],  lifespanYears: 15 },
      windows:      { label: 'Windows (each)',repair: [100, 400],   replace: [550, 1200],   lifespanYears: 22 }
    },

    // --- Fix-n-flip: cost percentages applied to the deal ---
    flip: {
      sellingCostPct: 8,   // agent commission + closing on the sale side
      holdingCostPct: 4    // taxes, insurance, utilities, loan interest while held
    },

    // --- DIY vs. hire: default value of your own time ($/hr) ---
    diyHire: {
      defaultTimeValuePerHour: 35
    },

    // --- Project schedule: selectable services (price range + rough days) ---
    schedule: {
      services: [
        { id: 'demo',        label: 'Demolition / tear-out',     range: [400, 1500],  days: 1 },
        { id: 'paint',       label: 'Interior painting',         range: [600, 2000],  days: 2 },
        { id: 'flooring',    label: 'Flooring install',          range: [900, 3000],  days: 2 },
        { id: 'drywall',     label: 'Drywall hang & finish',     range: [700, 2500],  days: 3 },
        { id: 'trim',        label: 'Trim & doors',              range: [400, 1400],  days: 1 },
        { id: 'kitchen',     label: 'Kitchen remodel',           range: [6000, 20000],days: 10 },
        { id: 'bathroom',    label: 'Bathroom remodel',          range: [4000, 12000],days: 7 },
        { id: 'roofing',     label: 'Roofing',                   range: [9000, 22000],days: 3 },
        { id: 'fencing',     label: 'Fence install',             range: [2000, 6000], days: 2 },
        { id: 'cleanup',     label: 'Final cleanup & haul-away', range: [200, 600],   days: 1 }
      ]
    },

    // --- 3D printing: formula constants (Bambu A1 + AMS Lite) ---
    print3d: {
      baseFee: 8,                 // setup / handling per order
      perItemSetup: 3,            // per distinct item
      perGram: 0.12,              // material + machine time per gram of filament
      perPrintHour: 2.50,         // amortized machine time per hour
      colorMultiplier: { 1: 1.0, 2: 1.35, 3: 1.6, 4: 1.9 }, // multicolor costs more (purge + time)
      shippingFee: 9              // flat ship cost if not picked up
    },

    // --- Property assessment: base fee + travel + selectable scope items ---
    propertyAssessment: {
      baseFee: 75,                // shows up + standard walkthrough
      perMileRoundTrip: 1.25,     // $ per mile, applied round-trip beyond the free radius
      freeRadiusMiles: 15,        // no travel charge inside this radius of St. Paul
      options: {
        roof:       { label: 'Roof & gutters',        price: 60 },
        foundation: { label: 'Foundation & basement', price: 75 },
        plumbing:   { label: 'Plumbing',              price: 50 },
        electrical: { label: 'Electrical',            price: 50 },
        hvac:       { label: 'Heating & cooling',     price: 60 },
        moisture:   { label: 'Moisture / mold check', price: 65 },
        exterior:   { label: 'Exterior & siding',     price: 45 },
        report:     { label: 'Written report w/ photos', price: 90 }
      }
    },

    // --- Rehab calculator: unit rates copied from the Knowledge Base (not placeholders) ---
    // source: a Market_Rates_2024.csv id, or 'estimator' for a range in lib/prompt.js.
    // tests/rehab-math.test.js fails if these drift from either file.
    rehab: {
      contingencyPct: [5, 8],   // renovation contingency, Market_Rates_2024.md "Bidding guidance"
      rates: {
        paint:           { unit: 'sq ft',   range: [1.85, 3.50],   source: 'PT-01' },
        lvp:             { unit: 'sq ft',   range: [4.50, 9],      source: 'FL-02' },
        hardwood:        { unit: 'sq ft',   range: [8, 18],        source: 'FL-01' },
        carpet:          { unit: 'sq ft',   range: [3.50, 8.50],   source: 'FL-04' },
        tile:            { unit: 'sq ft',   range: [6, 15],        source: 'FL-03' },
        trim:            { unit: 'lin ft',  range: [8, 25],        source: 'CB-04' },
        light:           { unit: 'fixture', range: [85, 350],      source: 'EL-04' },
        exteriorPaint:   { unit: 'sq ft',   range: [2.25, 4.75],   source: 'PT-02' },
        roofAsphalt:     { unit: 'sq ft',   range: [4.50, 8.50],   source: 'RF-01' },
        roofMetal:       { unit: 'sq ft',   range: [8, 18],        source: 'RF-02' },
        flatwork:        { unit: 'sq ft',   range: [6.50, 12.50],  source: 'CM-02' },
        carpetRemoval:   { unit: 'sq ft',   range: [1, 2],         source: 'estimator', line: 'Carpet removal and disposal' },
        popcorn:         { unit: 'sq ft',   range: [2, 4],         source: 'estimator', line: 'Popcorn ceiling removal' },
        patch:           { unit: 'patch',   range: [75, 200],      source: 'estimator', line: 'Drywall patch' },
        door:            { unit: 'door',    range: [200, 500],     source: 'estimator', line: 'Door replacement, interior' },
        appliance:       { unit: 'install', range: [100, 250],     source: 'estimator', line: 'Appliance installation' },
        kitchenCosmetic: { unit: 'kitchen', range: [3000, 7000],   source: 'estimator', line: 'Kitchen remodel, cosmetic' },
        kitchenGut:      { unit: 'kitchen', range: [8000, 25000],  source: 'estimator', line: 'Kitchen remodel, gut' },
        bathCosmetic:    { unit: 'bath',    range: [2500, 5000],   source: 'estimator', line: 'Bathroom remodel, cosmetic' },
        bathGut:         { unit: 'bath',    range: [6000, 14000],  source: 'estimator', line: 'Bathroom remodel, gut' },
        roofRepair:      { unit: 'job',     range: [500, 2500],    source: 'estimator', line: 'Roof repair, minor' },
        powerWash:       { unit: 'job',     range: [200, 500],     source: 'estimator', line: 'Power washing' },
        deck:            { unit: 'job',     range: [500, 2000],    source: 'estimator', line: 'Deck repair/staining' },
        gutters:         { unit: 'job',     range: [100, 250],     source: 'estimator', line: 'Gutter cleaning' },
        fence:           { unit: 'section', range: [200, 600],     source: 'estimator', line: 'Fence repair' },
        cleanout:        { unit: 'unit',    range: [300, 800],     source: 'estimator', line: 'Junk removal / cleanout' }
      }
    }
  };
});
