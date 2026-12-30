// public/js/calculators/rehab-parse.js
// Reads a plain-English description of a house and a deal into Rehab Calculator choices.
// Rule-based and local: no API call, so it can run on every keystroke or spoken word.
// UMD: window.FCalc.rehabParse + CommonJS.

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./rehab-math'));
  else { root.FCalc = root.FCalc || {}; root.FCalc.rehabParse = factory(root.FCalc.rehab); }
})(typeof self !== 'undefined' ? self : this, function (math) {
  'use strict';

  var WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
  var INTERIOR = ['living', 'kitchen', 'bedrooms'];

  var AREAS = [
    ['kitchen', /\bkitchens?\b/],
    ['baths', /\b(bath(room)?s?|restrooms?|showers?|tubs?|vanit(y|ies))\b/],
    ['bedrooms', /\bbed ?rooms?\b/],
    ['living', /\b(living( room| area)?|family room|great room|dining room|hall(way)?s?|main floor)\b/],
    ['all', /\b(everywhere|everything|throughout|whole (house|home|place|thing|interior)|entire (house|home|place|interior)|every room|all over|top to bottom|the house)\b/]
  ];
  var OUTSIDE = /\b(exterior|outside|siding)\b/;
  var BAD = /\b(shot|trashed|destroyed|wrecked|ruined|rotted|gone|toast|terrible|disgusting|falling apart)\b/;
  var GUT = /\b(gut(s|ted|ting)?|rebuild|remodel(ing|ed)?|redo|down to (the )?studs|full reno(vation)?|rip (it )?out|tear (it )?out)\b/;
  var LIGHT = /\b(cosmetic|refresh(ed|ing)?|updat(e|ed|es|ing)|facelift|dated|outdated|tired|ugly|spruce)\b/;
  // Anything that tells us a phrase already has its verb, so the next verb starts a new thought.
  var ACTION = new RegExp([BAD.source, GUT.source, LIGHT.source, '\\b(paint(ed|ing)?|repaint(ing)?|floor(s|ing)?|lvp|vinyl|hardwoods?|carpet(s|ing)?|tile|trim|baseboards?|lights?|lighting|doors?|roof|gutters?|deck|fence|driveway|popcorn|drywall|holes?|appliances|junk|trash|wash(ing)?|buying|arv|worth|profit)\\b'].join('|'));
  var STARTER = /\b(gut|paint|repaint|replace|new|fresh|rip out|tear out|remove|put in|install|add|fix|repair|redo|update|remodel|refresh|power wash|clean|buying|buy|purchase|paying|asking|arv|after repair|sell|want to make|flag)\b/g;
  var NEGATED = /\b(don'?t|do not|no need|not (touching|doing|replacing|needed)|leav(e|ing)|keep(ing)?|skip(ping)?|already (done|new|replaced|updated)|newer|brand new|(is|are|looks?|in) (good|great|fine|ok|okay|solid|new))\b/;

  var TRADES = [
    ['hvac', /\b(furnace|hvac|a\/?c|air condition(ing|er)|boiler|heating|ductwork)\b/],
    ['electrical', /\b(electric(al)?|wiring|rewire|breaker|fuse box|knob and tube|panel)\b/],
    ['plumbing', /\b(plumbing|pipes?|sewer|water heater|water lines?)\b/],
    ['windows', /\bwindows?\b/],
    ['structural', /\b(foundation|structural|load[- ]bearing|sagging|joists?)\b/]
  ];

  function amount(text, unit) {
    var n = parseFloat(text.replace(/,/g, ''));
    if (!isFinite(n)) return 0;
    if (/^(m|mil|million)$/.test(unit || '')) return n * 1e6;
    if (/^(k|grand|thousand)$/.test(unit || '')) return n * 1000;
    return n < 1000 ? n * 1000 : n;   // "buying at 190" means 190,000
  }

  function normalize(text) {
    return ' ' + String(text == null ? '' : text).slice(0, 2000).toLowerCase()
      .replace(/[’‘]/g, "'").replace(/[–—]/g, '-')
      .replace(/\b(one|two|three|four|five|six)\b(?=[ -]*(and a half )?(bed|bath|br\b|ba\b|bd\b|stor(y|ies)\b))/g, function (w) { return WORDS[w]; })
      .replace(/(\d)\s+and a half\b/g, '$1.5') + ' ';
  }

  // Finds each fact, records it, and blanks it out so it can't be misread as work.
  function facts(t, out) {
    function take(re, fn) { t = t.replace(re, function () { return fn.apply(null, arguments) === false ? arguments[0] : ' , '; }); }
    var N = '\\$?\\s*(\\d[\\d,]*(?:\\.\\d+)?)\\s*(k|m|mil|million|grand|thousand)?\\b';
    var GAP = "(?:\\s+(?:is|it|this|for|at|to|of|about|around|price|value|be|maybe|roughly|least|a|the|should|will|goal)|\\s*[:=~])*\\s*";

    take(/(\d[\d,]*(?:\.\d+)?)\s*(k)?\s*(?:sq(?:uare)?\.?[ -]*(?:f(?:ee|oo)?t|ft)\b\.?|sqft\b|sf\b)/g, function (m, n, k) {
      out.property.sqft = Math.round(parseFloat(n.replace(/,/g, '')) * (k ? 1000 : 1));
    });
    take(/\b([1-6])\s*\/\s*([1-4])(?:\.5)?\b(?!\s*(?:inch|"))/g, function (m, b, ba) { out.property.beds = +b; out.property.baths = +ba; });
    take(/\b(\d)[ -]*(?:bed(?:room)?s?|brs?|bds?)\b/g, function (m, n) { out.property.beds = +n; });
    take(/\b(\d(?:\.5)?)[ -]*(?:bath(?:room)?s?|ba)\b/g, function (m, n) { out.property.baths = Math.round(+n); });
    take(/\b([12](?:\.5)?)[ -]*stor(?:y|ies)\b/g, function (m, n) { out.property.stories = Math.round(+n); });
    take(/\b(rambler|ranch|single[ -]story|bungalow)\b/g, function () { if (!out.property.stories) out.property.stories = 1; });

    take(new RegExp('\\b(?:arv|after[- ]repair(?: value)?|resale|worth|sell(?:s|ing)?|comps?)' + GAP + N, 'g'), function (m, n, k) { out.deal.arv = amount(n, k); });
    take(new RegExp('\\b(?:profit|(?:want|hope|like|need|trying) to (?:make|clear|net|profit)|make|clear|net)' + GAP + N + '(?:\\s*(?:in )?profit)?', 'g'), function (m, n, k) { out.deal.target = amount(n, k); });
    take(new RegExp('\\b(?:buy(?:ing)?|purchas(?:e|ing)|asking|offer(?:ing|ed)?|pay(?:ing)?|listed|get(?:ting)?|under contract)' + GAP + N, 'g'), function (m, n, k) { out.deal.purchase = amount(n, k); });
    take(new RegExp(N + '\\s+(arv|purchase|profit)\\b', 'g'), function (m, n, k, what) { out.deal[what === 'arv' ? 'arv' : what === 'profit' ? 'target' : 'purchase'] = amount(n, k); });
    return t;
  }

  // Sentence -> thoughts. Speech has no punctuation, so a new verb also starts a new thought.
  function thoughts(t) {
    var out = [];
    t.split(/[.;,\n!?]+/).forEach(function (chunk) {
      var cut = [], start = 0, m;
      STARTER.lastIndex = 0;
      while ((m = STARTER.exec(chunk))) {
        var before = chunk.slice(start, m.index);
        if (ACTION.test(before) && !/\b(and|&|with|need(s|ed)?|the|a|don'?t|not)\s*$/.test(before)) { cut.push(before); start = m.index; }
      }
      cut.push(chunk.slice(start));
      cut.forEach(function (c) { if (c.trim()) out.push(group(c)); });
    });
    return out;
  }

  function areasIn(t) { return AREAS.filter(function (a) { return a[1].test(t); }).map(function (a) { return a[0]; }); }

  // "gut the kitchen and paint the bedrooms" is two jobs; "gut the kitchen and baths" is one.
  function group(t) {
    var parts = t.split(/\s+(?:and|&|with|but|plus)\s+/), merged = [];
    parts.forEach(function (p) {
      var last = merged[merged.length - 1];
      if (last != null && (!ACTION.test(p) && !TRADES.some(function (x) { return x[1].test(p); }) || !ACTION.test(last))) merged[merged.length - 1] = last + ' and ' + p;
      else merged.push(p);
    });
    var items = merged.map(function (p) { return { text: p, areas: areasIn(p), outside: OUTSIDE.test(p) }; });
    // "new floors and paint in the living room": a part with no room borrows its neighbour's.
    items.forEach(function (it, i) {
      if (it.areas.length || it.outside) return;
      var near = items.slice(i + 1).concat(items.slice(0, i).reverse()).filter(function (x) { return x.areas.length; })[0];
      if (near) it.areas = near.areas;
    });
    return items;
  }

  function floorType(t) {
    if (/\bhardwoods?\b/.test(t)) return 'hardwood';
    if (/\b(lvp|vinyl)\b/.test(t)) return 'lvp';
    if (/\btiles?\b/.test(t)) return 'tile';
    if (/\bcarpet(s|ing)?\b/.test(t)) return 'carpet';
    return null;
  }

  function parse(text) {
    var out = { property: {}, picks: {}, remove: [], job: {}, trades: [], deal: {} };
    var t = facts(normalize(text), out);

    function pick(id, key) {
      var def = math.ITEMS.filter(function (d) { return d.id === id; })[0];
      if (!def) return;
      var ok = def.options.some(function (o) { return o.key === key; });
      if (!ok && def.options.length > 1) key = def.options[0].key;
      out.picks[id] = key;
      out.remove = out.remove.filter(function (r) { return r !== id; });
    }
    function each(areas, name, key) { areas.forEach(function (a) { pick(a + '.' + name, key); }); }

    thoughts(t).forEach(function (items) {
      items.forEach(function (it) {
        var s = it.text, all = it.areas.indexOf('all') !== -1, named = it.areas.filter(function (a) { return a !== 'all'; });
        var rooms = named.length && !all ? named.filter(function (a) { return a !== 'baths'; }) : INTERIOR;
        var bathsOnly = named.length === 1 && named[0] === 'baths' && !all;

        if (NEGATED.test(s) && !/\bnot (good|great|ok)/.test(s)) {
          if (/\broof\b/.test(s)) drop('exterior.roof');
          if (/\bkitchen\b/.test(s)) drop('kitchen.level');
          if (/\bbath/.test(s)) drop('baths.level');
          return;
        }

        TRADES.forEach(function (x) { if (x[1].test(s) && out.trades.indexOf(x[0]) === -1) out.trades.push(x[0]); });

        var floors = /\bfloor(s|ing)?\b/.test(s), type = floorType(s);
        var paint = /\b(re)?paint(ed|ing)?\b/.test(s), gut = GUT.test(s) || BAD.test(s), light = LIGHT.test(s);
        var pulling = /\b(rip|tear|pull|remove|get rid of|old|stained|smell(s|y)?)\b/.test(s) || BAD.test(s);

        // Carpet can mean "take it out" or "put it in".
        if (type === 'carpet' && pulling && !/\bnew carpet\b/.test(s)) {
          each(rooms.filter(function (a) { return a !== 'kitchen'; }), 'tearout', 'on');
        } else if ((type || floors) && !/\brefinish/.test(s) && !bathsOnly && !(type === 'tile' && named.indexOf('kitchen') === -1 && !floors)) {
          rooms.forEach(function (a) {
            if (type === 'carpet' && a === 'kitchen' && named.indexOf('kitchen') === -1) return;
            pick(a + '.floor', type || 'lvp');
          });
        }

        if (paint) {
          var inside = /\binside\b|\binterior\b/.test(s);
          if (it.outside) pick('exterior.paint', 'on');
          if (!it.outside || inside) each(rooms, 'paint', 'on');
        } else if (it.outside && (BAD.test(s) || /\bpeeling\b/.test(s))) pick('exterior.paint', 'on');

        // Kitchen and bath remodels, unless the phrase is really about one part of the room.
        var part = floors || type || paint || /\b(lights?|lighting|doors?|appliances|trim|cabinet hardware)\b/.test(s);
        var fresh = /\bnew (kitchen|bath(room)?s?)\b/.test(s), cabinets = /\b(cabinets?|counter ?tops?|counters?)\b/.test(s);
        ['kitchen', 'baths'].forEach(function (a) {
          var here = named.indexOf(a) !== -1 || (all && GUT.test(s)) || (a === 'kitchen' && cabinets);
          if (!here || part && !GUT.test(s)) return;
          var level = gut || fresh ? 'gut' : light || cabinets ? 'cosmetic' : null;
          if (/\bcosmetic\b/.test(s)) level = 'cosmetic';
          if (level) pick(a + '.level', level);
          var size = /\b(easy|simple|straightforward|small)\b/.test(s) ? 'easy' : /\b(hard|difficult|complicated|high[- ]end|expensive|move (the )?walls?)\b/.test(s) ? 'hard' : null;
          if (size) out.job[a + '.level'] = size;
        });
        if (all && GUT.test(s) && !part) { each(INTERIOR, 'floor', 'lvp'); each(INTERIOR, 'paint', 'on'); each(['living', 'bedrooms'], 'trim', 'on'); }

        var dry = rooms.filter(function (a) { return a !== 'kitchen'; });
        if (/\b(trim|baseboards?)\b/.test(s)) each(dry, 'trim', 'on');
        if (/\bpopcorn\b/.test(s)) each(dry, 'popcorn', 'on');
        if (/\b(drywall|holes?|patch(es|ing)?)\b/.test(s) && !/\broof\b/.test(s)) pick('living.patch', 'on');
        if (/\b(lights?|light fixtures?|lighting)\b/.test(s)) each(rooms, 'lights', 'on');
        if (/\bdoors?\b/.test(s)) { if (!bathsOnly) pick('bedrooms.doors', 'on'); if (all || !named.length || named.indexOf('baths') !== -1) pick('baths.doors', 'on'); }
        if (/\bappliances\b/.test(s)) pick('kitchen.appliances', 'on');

        if (/\b(roof|reroof|shingles)\b/.test(s)) {
          pick('exterior.roof', /\bmetal\b/.test(s) ? 'metal' : /\b(leak(s|ing|y)?|repair|patch|fix)\b/.test(s) && !/\b(new|replace)\b/.test(s) ? 'repair' : 'asphalt');
        }
        if (/\b(power ?-?wash(ing)?|pressure wash(ing)?)\b/.test(s)) pick('exterior.wash', 'on');
        if (/\bgutters?\b/.test(s)) pick('exterior.gutters', 'on');
        if (/\bdeck\b/.test(s)) pick('exterior.deck', 'on');
        if (/\bfenc(e|ing)\b/.test(s)) pick('exterior.fence', 'on');
        if (/\b(driveway|concrete)\b/.test(s)) pick('exterior.drive', 'on');
        if (/\b(clean ?-?out|junk|trash(?!ed)|hoarder|full of stuff|haul)\b/.test(s)) pick('general.cleanout', 'on');
      });
    });

    function drop(id) { delete out.picks[id]; if (out.remove.indexOf(id) === -1) out.remove.push(id); }
    if (Object.keys(out.property).length) {
      var fixed = math.property(out.property);
      Object.keys(out.property).forEach(function (k) { out.property[k] = fixed[k]; });
    }
    Object.keys(out.deal).forEach(function (k) { out.deal[k] = Math.round(out.deal[k]); });
    return out;
  }

  return { parse: parse };
});
