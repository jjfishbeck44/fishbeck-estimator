// public/js/rehab-scene.js
// Dependency-free WebGL2 dollhouse for the Rehab Calculator (the CSP blocks CDN libraries).
// Draws the same floor plan that rehab-math.js prices. window.FRehabScene.create(canvas, opts)
// returns null when WebGL2 is unavailable; the page stays fully usable without it.
(function () {
  'use strict';

  var WALL_H = 9, CUT_H = 4, STORY_H = 9, T = 0.35;
  var AREA_IDS = { none: 0, living: 1, kitchen: 2, bedrooms: 3, baths: 4, exterior: 5 };
  var SHADOW_SIZE = 2048;

  // --- Small vector/matrix helpers (column-major) ---
  function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
  function norm(a) { var l = Math.sqrt(dot(a, a)) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }
  function mul(a, b) {
    var o = new Float32Array(16);
    for (var c = 0; c < 4; c++) for (var r = 0; r < 4; r++) {
      o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
    return o;
  }
  function perspective(fov, aspect, n, f) {
    var t = 1 / Math.tan(fov / 2);
    return new Float32Array([t / aspect, 0, 0, 0, 0, t, 0, 0, 0, 0, (f + n) / (n - f), -1, 0, 0, 2 * f * n / (n - f), 0]);
  }
  function ortho(s, n, f) {
    return new Float32Array([1 / s, 0, 0, 0, 0, 1 / s, 0, 0, 0, 0, -2 / (f - n), 0, 0, 0, -(f + n) / (f - n), 1]);
  }
  function lookAt(eye, at) {
    var z = norm(sub(eye, at)), x = norm(cross([0, 1, 0], z)), y = cross(z, x);
    return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1]);
  }
  function hex(h) {
    var n = parseInt(h.slice(1), 16);
    return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255].map(function (c) { return Math.pow(c, 2.2); });
  }

  // --- Material colours: "before" is a tired house, "after" depends on what is picked ---
  var FLOOR_COLORS = { lvp: '#B99872', hardwood: '#8A5632', carpet: '#C9C3B8', tile: '#D5D8DA' };
  var OLD_WALL = '#C9B78F', NEW_WALL = '#F1EEE7';

  function look(picks, covered) {
    var on = function (id) { return !!picks[id] && !covered(id); };
    var m = {
      grass: '#8FB573', leaf: '#5F9150', leaf2: '#74A65F', trunk: '#7A5B40', path: '#C9C6BE',
      foundation: '#A7A39B', cut: '#4A4F57', glass: '#A9CBDD', glassDark: '#7FA6BD',
      sofa: '#5C7285', cushion: '#748A9C', rug: '#B9A99A', wood: '#8C6A4A', bedding: '#E9EDF1', blanket: '#6E8CA6',
      white: '#F4F5F5', chrome: '#C3C9CE', mirror: '#CFE0E8'
    };
    ['living', 'bedrooms', 'kitchen'].forEach(function (a) {
      var gut = a === 'kitchen' && picks['kitchen.level'] === 'gut';
      var painted = gut || on(a + '.paint'), floored = gut || on(a + '.floor');
      m['wall_' + a] = painted ? NEW_WALL : OLD_WALL;
      m['stain_' + a] = painted || on(a + '.patch') ? m['wall_' + a] : '#A08C62';
      m['floor_' + a] = gut ? (FLOOR_COLORS[picks['kitchen.floor']] || FLOOR_COLORS.lvp)
        : floored ? FLOOR_COLORS[picks[a + '.floor']] : a === 'kitchen' ? '#A39A7C' : '#7F6B55';
      m['worn_' + a] = floored ? m['floor_' + a] : a === 'kitchen' ? '#8B8164' : '#6B5945';
      m['ceil_' + a] = gut || on(a + '.popcorn') ? '#FBFAF7' : '#D8D0BC';
      m['trim_' + a] = on(a + '.trim') ? '#FFFFFF' : painted ? '#E2DED4' : '#9C8358';
    });
    var kl = picks['kitchen.level'], bl = picks['baths.level'];
    m.cabinet = kl === 'gut' ? '#24486E' : kl ? '#EDEFF0' : '#A4703C';
    m.splash = kl === 'gut' ? '#DCE7EC' : kl ? '#ECEBE6' : '#B5A67C';
    m.counter = kl === 'gut' ? '#F7F7F5' : kl ? '#D9D6CF' : '#8D7F62';
    m.appliance = picks['kitchen.appliances'] || kl === 'gut' ? '#AEB6BD' : '#D8D0B4';
    m.wall_baths = bl === 'gut' ? '#EAF1F3' : bl ? NEW_WALL : '#BFC0A0';
    m.floor_baths = bl === 'gut' ? '#DDE2E4' : bl ? '#BFC7CA' : '#94957C';
    m.worn_baths = bl ? m.floor_baths : '#7E7F68';
    m.stain_baths = bl ? m.wall_baths : '#96976F';
    m.ceil_baths = bl ? '#FBFAF7' : '#D8D0BC';
    m.trim_baths = bl ? '#FFFFFF' : '#9C8358';
    m.fixture = bl ? '#FBFCFC' : '#D9CFA9';
    m.vanity = bl === 'gut' ? '#24486E' : bl ? '#DDE0E1' : '#A4703C';
    m.door_bedrooms = on('bedrooms.doors') ? '#FFFFFF' : '#93683E';
    m.door_baths = on('baths.doors') || bl === 'gut' ? '#FFFFFF' : '#93683E';
    m.lamp_living = on('living.lights') ? '#FFE3A1' : '#8F8468';
    m.lamp_bedrooms = on('bedrooms.lights') ? '#FFE3A1' : '#8F8468';
    m.lamp_baths = bl ? '#FFE3A1' : '#8F8468';
    m.lamp_kitchen = on('kitchen.lights') || kl === 'gut' ? '#FFE3A1' : '#8F8468';

    var ep = on('exterior.paint'), wash = on('exterior.wash'), roof = picks['exterior.roof'];
    m.siding = ep ? '#E9EDEE' : wash ? '#C4BC9F' : '#AFA583';
    m.sidingWorn = ep ? '#DDE3E5' : wash ? '#B7AF92' : '#8F865F';
    m.extTrim = ep ? '#FFFFFF' : '#CFC6A8';
    m.frontDoor = ep ? '#C71A1F' : '#75502F';
    m.roof = roof === 'metal' ? '#5E6B77' : roof === 'asphalt' ? '#4A4F57' : '#7E6E5C';
    m.roofPatch = roof ? m.roof : '#5B4B3A';
    m.roofRib = '#7F8E9B';
    m.gutter = on('exterior.gutters') ? '#F0F2F2' : '#8C8468';
    m.deck = on('exterior.deck') ? '#A66A3B' : '#8D8878';
    m.fence = on('exterior.fence') ? '#C79A68' : '#8D8878';
    m.fenceGap = on('exterior.fence') ? '#C79A68' : '#8FB573';
    m.drive = on('exterior.drive') ? '#D6D6D2' : '#8E8C86';
    m.driveCrack = on('exterior.drive') ? '#D6D6D2' : '#5F5D58';
    return m;
  }

  // Surface pattern per area id, drawn in the shader: 1 planks, 2 carpet, 3 tile.
  var PATTERNS = { lvp: 1, hardwood: 1, carpet: 2, tile: 3 };
  function patterns(picks, covered) {
    var k = [0, 2, 3, 2, 3, 0];
    ['living', 'kitchen', 'bedrooms'].forEach(function (a) {
      var pick = picks[a + '.floor'], gut = a === 'kitchen' && picks['kitchen.level'] === 'gut';
      if (gut) k[AREA_IDS[a]] = PATTERNS[pick] || 1;
      else if (pick && !covered(a + '.floor')) k[AREA_IDS[a]] = PATTERNS[pick];
    });
    return new Float32Array(k);
  }
  // 1 where the ceiling is still popcorn.
  function popcorn(picks) {
    return new Float32Array([0, picks['living.popcorn'] ? 0 : 1, 0, picks['bedrooms.popcorn'] ? 0 : 1, 0, 0]);
  }

  // --- Mesh building ---
  var FLOOR = 10, CEILING = 20, LAMP = 30, WINDOW = 40;   // added to the area id so the shader can tell surfaces apart
  function Mesh() { this.pos = []; this.nrm = []; this.mat = []; this.area = []; this.surface = 0; }
  Mesh.prototype.tri = function (a, b, c, n, mat, area) {
    var surface = mat.indexOf('lamp_') === 0 ? LAMP : mat === 'glass' && area !== 'exterior' ? WINDOW : this.surface;
    this.pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    for (var i = 0; i < 3; i++) { this.nrm.push(n[0], n[1], n[2]); this.mat.push(mat); this.area.push((AREA_IDS[area] || 0) + surface); }
  };
  Mesh.prototype.quad = function (a, b, c, d, mat, area) {
    var n = norm(cross(sub(b, a), sub(d, a)));
    this.tri(a, b, c, n, mat, area); this.tri(a, c, d, n, mat, area);
  };
  // Axis-aligned box from its min corner. topMat overrides the top face.
  Mesh.prototype.box = function (x, y, z, w, h, d, mat, area, topMat) {
    var X = x + w, Y = y + h, Z = z + d;
    this.quad([x, y, Z], [X, y, Z], [X, Y, Z], [x, Y, Z], mat, area);
    this.quad([X, y, z], [x, y, z], [x, Y, z], [X, Y, z], mat, area);
    this.quad([X, y, Z], [X, y, z], [X, Y, z], [X, Y, Z], mat, area);
    this.quad([x, y, z], [x, y, Z], [x, Y, Z], [x, Y, z], mat, area);
    this.quad([x, Y, Z], [X, Y, Z], [X, Y, z], [x, Y, z], topMat || mat, area);
  };
  Mesh.prototype.floor = function (x, z, w, d, y, mat, area) {
    this.quad([x, y, z + d], [x + w, y, z + d], [x + w, y, z], [x, y, z], mat, area);
  };
  Mesh.prototype.cone = function (x, y, z, r, h, mat, sides) {
    for (var i = 0; i < sides; i++) {
      var a = i / sides * Math.PI * 2, b = (i + 1) / sides * Math.PI * 2;
      var p = [x + Math.cos(a) * r, y, z + Math.sin(a) * r], q = [x + Math.cos(b) * r, y, z + Math.sin(b) * r], t = [x, y + h, z];
      this.tri(q, p, t, norm(cross(sub(p, q), sub(t, q))), mat, 'exterior');
    }
  };

  function buildHouse(plan) {
    var W = plan.width, D = plan.depth, E = 0.05, stories = plan.property.stories;
    var g = {
      ground: new Mesh(), rooms: new Mesh(), roof: new Mesh(), ribs: new Mesh(),
      wallN: new Mesh(), wallS: new Mesh(), wallE: new Mesh(), wallW: new Mesh(), upper: new Mesh(),
      // Dollhouse doors, and the full-height walls, doors and ceilings used at eye level
      doors: new Mesh(), tall: new Mesh(), ceiling: new Mesh()
    };

    // Yard
    var G = g.ground, R = Math.max(W, D) * 1.6;
    G.floor(W / 2 - R, D / 2 - R, R * 2, R * 2, -0.6, 'grass', 'exterior');
    G.box(-0.6, -0.6, -0.6, W + 1.2, 0.55, D + 1.2, 'foundation', 'exterior');
    var driveX = W * 0.68, driveW = Math.min(13, W * 0.28), front = D + 0.6;
    G.box(driveX, -0.6, front, driveW, 0.12, 17, 'drive', 'exterior');
    G.box(driveX + driveW * 0.3, -0.5, front + 3, 0.18, 0.05, 6, 'driveCrack', 'exterior');
    G.box(driveX + driveW * 0.3, -0.5, front + 9, 4, 0.05, 0.18, 'driveCrack', 'exterior');
    G.box(driveX + driveW * 0.62, -0.5, front + 5, 0.16, 0.05, 8, 'driveCrack', 'exterior');
    var doorX = W * 0.2;
    G.box(doorX - 0.6, -0.6, front, 4.4, 0.35, 3.4, 'foundation', 'exterior');
    G.box(doorX, -0.6, front + 3.4, 3.2, 0.1, 13.6, 'path', 'exterior');
    var deckW = Math.min(16, W * 0.38);
    for (var b = 0; b < 9; b++) G.box(1, -0.35, -10.6 + b * 1.12, deckW, 0.25, 1.0, 'deck', 'exterior');
    for (var f = 0; f < 11; f++) {
      var gap = f === 3 || f === 7;
      var fx = deckW + 3 + f * ((W - deckW - 1) / 11);
      G.box(fx, -0.6, -12, (W - deckW - 1) / 11 - 0.35, gap ? 2.1 : 4.4, 0.25, gap ? 'fenceGap' : 'fence', 'exterior');
      G.box(fx, -0.6, -11.7, (W - deckW - 1) / 11, 0.1, 0.1, 'fence', 'exterior');
    }
    [[-7, D * 0.25, 1.1], [-9, D * 0.8, 0.85], [W + 8, D * 0.35, 1.15], [W + 7, D + 9, 0.8], [-5, D + 12, 0.7]].forEach(function (t, i) {
      var s = t[2], m = i % 2 ? 'leaf2' : 'leaf';
      G.box(t[0] - 0.35 * s, -0.6, t[1] - 0.35 * s, 0.7 * s, 2.6 * s, 0.7 * s, 'trunk', 'exterior');
      G.cone(t[0], 1.6 * s, t[1], 4 * s, 5.5 * s, m, 9);
      G.cone(t[0], 4.6 * s, t[1], 3.1 * s, 5 * s, m, 9);
      G.cone(t[0], 7.4 * s, t[1], 2.1 * s, 4.2 * s, m, 9);
    });

    // Rooms, partitions, furniture
    var M = g.rooms, tall = g.tall, CEIL = WALL_H - 1;
    plan.rooms.forEach(function (r, idx) {
      var a = r.area, x = r.x, z = r.z, w = r.w, d = r.d, X = x + w, Z = z + d;
      M.surface = FLOOR;
      M.floor(x, z, w, d, 0, 'floor_' + a, a);
      if (!r.hall) {
        // Worn traffic patch, invisible once the floor is replaced.
        M.floor(x + w * 0.3, z + d * 0.35, w * 0.32, d * 0.3, 0.03, 'worn_' + a, a);
      }
      M.surface = 0;
      g.ceiling.surface = CEILING;
      g.ceiling.quad([x, CEIL, z], [x + w, CEIL, z], [x + w, CEIL, z + d], [x, CEIL, z + d], 'ceil_' + a, a);
      g.ceiling.surface = 0;
      if (!r.hall) g.ceiling.box(x + w / 2 - 0.7, CEIL - 0.35, z + d / 2 - 0.7, 1.4, 0.34, 1.4, 'lamp_' + a, a);
      wallsFor(r);
      if (!r.hall) furnish(r, idx);

      function wallsFor() {
        var sides = [
          { edge: z < E, g: g.wallN, h: function (hh) { M.box(x, 0, z, w, hh, T / 2, 'wall_' + a, a, 'cut'); tall.box(x, 0, z, w, CEIL, T / 2 + 0.015, 'wall_' + a, a); M.box(x, 0, z + T / 2, w, 0.45, 0.1, 'trim_' + a, a); } },
          { edge: Z > D - E, g: g.wallS, h: function (hh) { M.box(x, 0, Z - T / 2, w, hh, T / 2, 'wall_' + a, a, 'cut'); tall.box(x, 0, Z - T / 2 - 0.015, w, CEIL, T / 2 + 0.015, 'wall_' + a, a); M.box(x, 0, Z - T / 2 - 0.1, w, 0.45, 0.1, 'trim_' + a, a); } },
          { edge: X > W - E, g: g.wallE, h: function (hh) { M.box(X - T / 2, 0, z, T / 2, hh, d, 'wall_' + a, a, 'cut'); tall.box(X - T / 2 - 0.015, 0, z, T / 2 + 0.015, CEIL, d, 'wall_' + a, a); M.box(X - T / 2 - 0.1, 0, z, 0.1, 0.45, d, 'trim_' + a, a); } },
          { edge: x < E, g: g.wallW, h: function (hh) { M.box(x, 0, z, T / 2, hh, d, 'wall_' + a, a, 'cut'); tall.box(x, 0, z, T / 2 + 0.015, CEIL, d, 'wall_' + a, a); M.box(x + T / 2, 0, z, 0.1, 0.45, d, 'trim_' + a, a); } }
        ];
        sides.forEach(function (s, i) {
          if (s.edge) { innerFace(s.g, i); return; }
          if (r.hall) return;
          var openToKitchen = (a === 'kitchen' && i === 1) || (r.name === 'Living room' && i === 0);
          if (openToKitchen) return;
          if (r.name === 'Living room' && i === 2) { // leave the hall mouth open
            var hall = plan.rooms[2];
            [[0, CUT_H, M, 0], [0, CEIL, tall, 0.015]].forEach(function (v) {
              if (hall.z > z) v[2].box(X - T / 2 - v[3], v[0], z, T / 2 + v[3], v[1], hall.z - z, 'wall_' + a, a, 'cut');
              v[2].box(X - T / 2 - v[3], v[0], hall.z + hall.d, T / 2 + v[3], v[1], Z - hall.z - hall.d, 'wall_' + a, a, 'cut');
            });
            return;
          }
          s.h(CUT_H);
        });
        // Door on the hall side
        if (r.row != null) {
          var dw = Math.min(2.8, w * 0.42), dx = x + w * 0.5 - dw / 2, dz = r.row === 0 ? Z - T / 2 - 0.12 : z - 0.12;
          var mat = a === 'living' ? 'door_bedrooms' : 'door_' + a;
          [[g.doors, CUT_H - 0.12, 1.9], [tall, 6.8, 3.1]].forEach(function (v) {
            v[0].box(dx, 0, dz, dw, v[1], T / 2 + 0.24, mat, a);
            v[0].box(dx + dw * 0.8, v[2], dz - 0.1, 0.22, 0.22, T / 2 + 0.44, 'chrome', a);
          });
          // Casing and door panels, only visible up close
          [-0.3, dw].forEach(function (o) { tall.box(dx + o, 0, dz - 0.03, 0.3, 7.1, T / 2 + 0.3, 'trim_' + a, a); });
          tall.box(dx - 0.3, 6.8, dz - 0.03, dw + 0.6, 0.3, T / 2 + 0.3, 'trim_' + a, a);
          [0.7, 3.8].forEach(function (y) { tall.box(dx + dw * 0.18, y, dz - 0.05, dw * 0.64, 2.4, T / 2 + 0.34, mat, a); });
        }
      }

      // Inside face of an exterior wall, on that wall's own group so it hides with it.
      function innerFace(grp, side) {
        var i = 0.02, wm = 'wall_' + a, sm = 'stain_' + a, tm = 'trim_' + a, h = WALL_H - 1;
        function face(u0, u1, y0, y1, off, mat) {
          if (side === 0) grp.quad([x + u0 * w, y0, z + off], [x + u1 * w, y0, z + off], [x + u1 * w, y1, z + off], [x + u0 * w, y1, z + off], mat, a);
          if (side === 1) grp.quad([x + u1 * w, y0, Z - off], [x + u0 * w, y0, Z - off], [x + u0 * w, y1, Z - off], [x + u1 * w, y1, Z - off], mat, a);
          if (side === 2) grp.quad([X - off, y0, z + u0 * d], [X - off, y0, z + u1 * d], [X - off, y1, z + u1 * d], [X - off, y1, z + u0 * d], mat, a);
          if (side === 3) grp.quad([x + off, y0, z + u1 * d], [x + off, y0, z + u0 * d], [x + off, y1, z + u0 * d], [x + off, y1, z + u1 * d], mat, a);
        }
        face(0, 1, 0, h, i, wm);
        face(0, 1, 0, 0.45, 0.12, tm);
        var span = side < 2 ? w : d;
        if (a === 'kitchen' && side === 0) { face(0, 0.82, 3.05, 5, 0.05, 'splash'); return; }   // cabinets cover this wall
        if (span > 5) {
          face(0.32, 0.68, 3, 6.9, 0.05, tm);
          face(0.35, 0.65, 3.25, 6.65, 0.08, 'glass');
          face(0.495, 0.505, 3.25, 6.65, 0.1, tm); face(0.35, 0.65, 4.9, 5.02, 0.1, tm);
          face(0.08, 0.2, 4.6, 6.2, 0.05, sm);
          face(0.78, 0.94, 0.7, 2.2, 0.05, sm);
        }
      }
    });

    function furnish(r) {
      var x = r.x + 0.35, z = r.z + 0.35, w = r.w - 0.7, d = r.d - 0.7, a = r.area;
      if (r.name === 'Kitchen') {
        M.box(x, 0, z, w - 3.4, 2.8, 2, 'cabinet', a); M.box(x, 2.8, z, w - 3.4, 0.25, 2.15, 'counter', a);
        M.box(x, 0, z + 2, 2, 2.8, Math.max(0, d - 5.5), 'cabinet', a); M.box(x, 2.8, z + 2, 2.15, 0.25, Math.max(0, d - 5.5), 'counter', a);
        M.box(x + w - 3.2, 0, z, 2.8, 5.9, 2.4, 'appliance', a); M.box(x + w - 1.9, 0.6, z + 2.4, 0.14, 4.6, 0.14, 'chrome', a);
        M.box(x + w * 0.42, 0, z + 0.05, 2.4, 2.95, 2.15, 'appliance', a); M.box(x + w * 0.42 + 0.2, 2.96, z + 0.3, 2, 0.12, 1.6, 'cut', a);
        for (var c = 0; c < 4; c++) M.box(x + 1 + c * ((w - 5) / 4), 5, z, (w - 5) / 4 - 0.12, 2, 1, 'cabinet', a);
        for (var q = 0; q < 4; q++) M.box(x + 1.5 + q * ((w - 5) / 4), 5.15, z + 1, 0.07, 0.6, 0.08, 'chrome', a);
        for (var u = 2.6; u < w - 4; u += 1.7) if (Math.abs(u - (w * 0.42 + 1.2)) > 1.5) {
          M.box(x + u, 1.9, z + 2, 0.6, 0.08, 0.08, 'chrome', a);
          M.box(x + u + 0.8, 0.15, z + 2, 0.03, 2.5, 0.02, 'cut', a);
        }
        if (d > 8.5 && w > 11) {
          M.box(x + w * 0.38, 0, z + d * 0.52, w * 0.4, 2.8, 2.6, 'cabinet', a);
          M.box(x + w * 0.38 - 0.3, 2.8, z + d * 0.52 - 0.25, w * 0.4 + 0.6, 0.28, 3.1, 'counter', a);
          M.box(x + w * 0.47, 6.6, z + d * 0.52 + 0.9, 0.7, 0.6, 0.7, 'lamp_kitchen', a);
          M.box(x + w * 0.65, 6.6, z + d * 0.52 + 0.9, 0.7, 0.6, 0.7, 'lamp_kitchen', a);
          [0.47, 0.65].forEach(function (u) { tall.box(x + w * u + 0.32, 7.2, z + d * 0.52 + 1.22, 0.06, CEIL - 7.2, 0.06, 'cut', a); });
        }
      } else if (r.name === 'Living room') {
        var cx = x + w * 0.42, cz = z + d * 0.52, sw = Math.min(8, w * 0.5);
        M.box(cx - sw * 0.75, 0.02, cz - 3.6, sw * 1.5, 0.08, 7.2, 'rug', a);
        M.box(cx - sw / 2, 0.1, cz + 1.4, sw, 1.4, 3, 'sofa', a); M.box(cx - sw / 2, 1.5, cz + 3.5, sw, 1.4, 0.9, 'sofa', a);
        M.box(cx - sw / 2, 1.5, cz + 1.4, 0.7, 0.7, 3, 'sofa', a); M.box(cx + sw / 2 - 0.7, 1.5, cz + 1.4, 0.7, 0.7, 3, 'sofa', a);
        M.box(cx - sw / 2 + 0.8, 1.5, cz + 1.5, sw / 2 - 0.9, 0.35, 2, 'cushion', a); M.box(cx + 0.1, 1.5, cz + 1.5, sw / 2 - 0.9, 0.35, 2, 'cushion', a);
        M.box(cx - 1.8, 0.7, cz - 1.7, 3.6, 0.3, 1.9, 'wood', a); M.box(cx - 1.5, 0.1, cz - 1.4, 3, 0.6, 1.3, 'wood', a);
        M.box(x + w - 1.6, 0, z + d - 2, 0.35, 5, 0.35, 'chrome', a); M.box(x + w - 2.2, 5, z + d - 2.6, 1.5, 1.2, 1.5, 'lamp_living', a);
      } else if (a === 'bedrooms') {
        var bw = Math.min(5.2, w * 0.5), bl = Math.min(6.8, d * 0.55), bx = x + w * 0.5 - bw / 2, back = r.row === 0;
        var bz = back ? z + 0.2 : z + d - bl - 0.2, hz = back ? bz - 0.1 : bz + bl - 0.2, pz = back ? bz + 0.4 : bz + bl - 1.9;
        M.box(bx, 0, bz, bw, 1.1, bl, 'wood', a); M.box(bx + 0.1, 1.1, bz + 0.1, bw - 0.2, 0.9, bl - 0.2, 'bedding', a);
        M.box(bx + 0.02, 1.2, back ? bz + bl * 0.38 : bz + 0.02, bw - 0.04, 0.95, bl * 0.6, 'blanket', a);
        M.box(bx, 0, hz, bw, 3.6, 0.3, 'wood', a);
        M.box(bx + 0.35, 2, pz, bw / 2 - 0.5, 0.35, 1.4, 'white', a); M.box(bx + bw / 2 + 0.15, 2, pz, bw / 2 - 0.5, 0.35, 1.4, 'white', a);
        if (w > 8.5) M.box(bx - 1.9, 0, back ? bz : bz + bl - 1.6, 1.5, 1.8, 1.5, 'wood', a);
      } else if (a === 'baths') {
        var rear = r.row === 0, tz = rear ? z : z + d - 2.6;
        M.box(x, 0, tz, Math.min(w, 5.4), 1.7, 2.6, 'fixture', a); M.box(x + 0.35, 1.45, tz + 0.35, Math.min(w, 5.4) - 0.7, 0.3, 1.9, 'glassDark', a);
        M.box(x, 0, z + d * 0.42, 1.7, 2.7, Math.min(3, d * 0.3), 'vanity', a); M.box(x, 2.7, z + d * 0.42, 1.85, 0.25, Math.min(3, d * 0.3), 'fixture', a);
        tall.box(x - 0.1, 3.9, z + d * 0.42 + 0.2, 0.12, 2.7, Math.min(3, d * 0.3) - 0.4, 'mirror', a);
        M.box(x + w - 2.2, 0, z + d * 0.45, 1.5, 1.4, 1.4, 'fixture', a); M.box(x + w - 0.8, 0, z + d * 0.45 - 0.1, 0.7, 2.6, 1.6, 'fixture', a);
      } else {
        M.box(x + 0.2, 0, z + 0.4, 2.4, 3.2, 2.4, 'white', a); M.box(x + 2.8, 0, z + 0.4, 2.4, 3.2, 2.4, 'white', a);
      }
    }

    // Exterior shell. Each side is its own group so the camera-facing ones can hide.
    var H = WALL_H - 1;
    function shell(grp, side, y0, y1, isUpper) {
      var len = side < 2 ? W : D, o = T;
      function p(u, y, off) {
        if (side === 0) return [W - u, y, -off];
        if (side === 1) return [u, y, D + off];
        if (side === 2) return [W + off, y, D - u];
        return [-off, y, u];
      }
      function face(u0, u1, a, b, off, mat) { grp.quad(p(u0, a, off), p(u1, a, off), p(u1, b, off), p(u0, b, off), mat, 'exterior'); }
      face(-o, len + o, y0, y1, o, 'siding');
      for (var y = y0 + 1; y < y1 - 0.2; y += 1) face(-o, len + o, y, y + 0.09, o + 0.02, 'sidingWorn');
      face(-o, -o + 0.5, y0, y1, o + 0.05, 'extTrim'); face(len + o - 0.5, len + o, y0, y1, o + 0.05, 'extTrim');
      face(len * 0.55, len * 0.72, y0 + 0.2, y0 + 1.4, o + 0.03, 'sidingWorn');
      var top = [p(-o, y1, o), p(len + o, y1, o), p(len + o, y1, -0.02), p(-o, y1, -0.02)];
      grp.quad(top[0], top[1], top[2], top[3], 'cut', 'exterior');
      var n = Math.max(2, Math.round(len / 11));
      for (var i = 0; i < n; i++) {
        var c = (i + 0.5) * len / n;
        if (side === 1 && !isUpper && Math.abs(c - (doorX + 1.6)) < 4) continue;
        face(c - 1.9, c + 1.9, y0 + 2.7, y0 + 7, o + 0.07, 'extTrim');
        face(c - 1.6, c - 0.08, y0 + 3, y0 + 6.7, o + 0.1, 'glassDark'); face(c + 0.08, c + 1.6, y0 + 3, y0 + 6.7, o + 0.1, 'glassDark');
      }
      if (side === 1 && !isUpper) {
        face(doorX - 0.35, doorX + 3.55, 0, 7.3, o + 0.07, 'extTrim');
        face(doorX, doorX + 3.2, 0, 6.9, o + 0.11, 'frontDoor');
        face(doorX + 0.6, doorX + 2.6, 4.6, 6.2, o + 0.14, 'glass');
        face(doorX + 2.6, doorX + 2.85, 3.1, 3.4, o + 0.16, 'chrome');
      }
    }
    shell(g.wallN, 0, 0, H); shell(g.wallS, 1, 0, H); shell(g.wallE, 2, 0, H); shell(g.wallW, 3, 0, H);
    if (stories === 2) for (var s = 0; s < 4; s++) shell(g.upper, s, H, H + STORY_H, true);

    // Gable roof, ridge along x
    var base = stories === 2 ? H + STORY_H : H, ov = 1.6, rise = (D / 2 + ov) * 0.5, P = g.roof, mid = D / 2;
    var lx = -ov, rx = W + ov, fz = D + ov, bz = -ov, ry = base + rise, th = 0.35;
    var slopeN = norm([0, D / 2 + ov, rise]);
    P.quad([lx, base, fz], [rx, base, fz], [rx, ry, mid], [lx, ry, mid], 'roof', 'exterior');
    P.quad([rx, base, bz], [lx, base, bz], [lx, ry, mid], [rx, ry, mid], 'roof', 'exterior');
    P.quad([lx, base - th, fz], [rx, base - th, fz], [rx, base, fz], [lx, base, fz], 'gutter', 'exterior');
    P.quad([rx, base - th, bz], [lx, base - th, bz], [lx, base, bz], [rx, base, bz], 'gutter', 'exterior');
    P.quad([lx, base - th, bz], [rx, base - th, bz], [rx, base - th, fz], [lx, base - th, fz], 'extTrim', 'exterior');
    P.tri([W + T, base, D + T], [W + T, base, -T], [W + T, ry - 0.8, mid], [1, 0, 0], 'siding', 'exterior');
    P.tri([-T, base, -T], [-T, base, D + T], [-T, ry - 0.8, mid], [-1, 0, 0], 'siding', 'exterior');
    [[rx, 1], [lx, -1]].forEach(function (e) {
      var X = e[0], n = [e[1], 0, 0];
      [[fz], [bz]].forEach(function (zz) {
        var A = [X, base - th, zz[0]], B = [X, base, zz[0]], C = [X, ry, mid], Q = [X, ry - th, mid];
        P.tri(A, B, C, n, 'extTrim', 'exterior'); P.tri(A, C, Q, n, 'extTrim', 'exterior');
      });
    });
    function onSlope(grp, front, u0, u1, v0, v1, off, mat) {
      function pt(u, v) {
        var zz = front ? fz + (mid - fz) * v : bz + (mid - bz) * v;
        return [lx + (rx - lx) * u, base + rise * v + slopeN[1] * off, zz + slopeN[2] * off * (front ? 1 : -1)];
      }
      if (front) grp.quad(pt(u0, v0), pt(u1, v0), pt(u1, v1), pt(u0, v1), mat, 'exterior');
      else grp.quad(pt(u1, v0), pt(u0, v0), pt(u0, v1), pt(u1, v1), mat, 'exterior');
    }
    [true, false].forEach(function (front) {
      [[0.12, 0.27, 0.2, 0.45], [0.55, 0.66, 0.5, 0.8], [0.74, 0.9, 0.12, 0.34], [0.36, 0.44, 0.62, 0.84]].forEach(function (q) {
        onSlope(P, front, q[0], q[1], q[2], q[3], 0.06, 'roofPatch');
      });
      var ribs = Math.round((rx - lx) / 2.2);
      for (var i = 1; i < ribs; i++) onSlope(g.ribs, front, i / ribs - 0.0025, i / ribs + 0.0025, 0, 1, 0.1, 'roofRib');
    });
    P.box(W * 0.72, base + rise * 0.35, D * 0.3, 2.4, rise * 0.95, 2.4, 'foundation', 'exterior', 'cut');

    return { groups: g, W: W, D: D, roofBase: base, rise: rise, front: front };
  }

  // --- Shaders ---
  var VS = '#version 300 es\n' +
    'layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNrm; layout(location=2) in vec3 aCol; layout(location=3) in float aArea; layout(location=4) in vec3 aOld;' +
    'uniform mat4 uVP, uLight; uniform float uLift; out vec3 vN, vC, vP, vO; out vec4 vL; flat out float vA;' +
    'void main(){ vec3 p = aPos + vec3(0., uLift, 0.); vN = aNrm; vC = aCol; vO = aOld; vP = p; vA = aArea;' +
    ' vL = uLight * vec4(p + aNrm * .12, 1.); gl_Position = uVP * vec4(p, 1.); }';
  var FS = '#version 300 es\nprecision highp float; precision highp sampler2DShadow;' +
    'in vec3 vN, vC, vP, vO; in vec4 vL; flat in float vA; out vec4 o;' +
    'uniform sampler2DShadow uShadow; uniform vec3 uSun, uFade; uniform float uAlpha, uHover, uSel, uPulse, uSplit; uniform float uKind[6], uKindOld[6], uPop[6], uPopOld[6];' +
    'float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }' +
    // Thin line every whole unit of v, fading out once it is too small to see cleanly.
    'float seam(float v, float w){ float f = fwidth(v); float e = abs(fract(v + .5) - .5); return (1. - smoothstep(w, w + f * 1.2, e)) * (1. - smoothstep(.12, .45, f)); }' +
    'vec3 floorPattern(vec3 c, float kind, vec2 p){' +
    ' if (kind < .5) return c;' +
    ' if (kind < 1.5) { float r = floor(p.y / .58); float u = p.x / 4.2 + hash(vec2(r, 3.)) * 9.; float t = hash(vec2(r, floor(u)));' +
    '  float g = hash(vec2(floor(p.x * 5. + t * 40.), floor(p.y * 28.))); float near = 1. - smoothstep(.05, .5, fwidth(p.y) * 8.);' +
    '  return c * (.88 + .22 * t + (g - .5) * .06 * near) * (1. - .42 * max(seam(p.y / .58, .012), seam(u, .002))); }' +
    ' if (kind < 2.5) { float near = 1. - smoothstep(.02, .2, fwidth(p.x)); return c * (1. + (hash(floor(p * 14.)) - .5) * .13 * near); }' +
    ' float t = hash(floor(p / 1.1)); return mix(c * (.96 + .07 * t), c * .72, max(seam(p.x / 1.1, .012), seam(p.y / 1.1, .012))); }' +
    'void main(){ vec3 n = normalize(vN); float area = mod(vA, 10.); int id = int(area + .5); bool old = gl_FragCoord.x < uSplit; vec3 base = old ? vO : vC;' +
    ' if (vA > 9.5 && vA < 19.5) base = floorPattern(base, old ? uKindOld[id] : uKind[id], vP.xz);' +
    ' if (vA > 19.5 && (old ? uPopOld[id] : uPop[id]) > .5) base *= 1. + (hash(floor(vP.xz * 11.)) - .5) * .16 * (1. - smoothstep(.02, .25, fwidth(vP.x)));' +
    // Soft contact shading where walls meet the floor and ceiling.
    ' if (abs(n.y) < .5 && area > .5 && area < 4.5) base *= mix(.84, 1., smoothstep(0., 1.8, vP.y)) * mix(1., .9, smoothstep(6., 8., vP.y));' +
    ' vec3 s = vL.xyz / vL.w * .5 + .5; float lit = 0.;' +
    ' for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) lit += texture(uShadow, vec3(s.xy + vec2(x, y) / ' + SHADOW_SIZE + '., s.z - .0012));' +
    ' lit /= 9.; if (s.x < 0. || s.x > 1. || s.y < 0. || s.y > 1.) lit = 1.;' +
    ' float d = max(dot(n, uSun), 0.) * lit; float sky = .5 + .5 * n.y;' +
    ' vec3 amb = mix(vec3(.40, .37, .36), vec3(.60, .66, .74), sky);' +
    ' vec3 c = base * (amb + d * vec3(1.02, .95, .82) * .78);' +
    ' if (vA > 19.5 && vA < 29.5) c = base * (vec3(.80, .81, .83) + .05 * sin(vP.x * .12 + vP.z * .1));' +
    ' if (vA > 29.5 && vA < 39.5) c = base * 1.15;' +
    ' if (vA > 39.5) { float h = vP.y + .25 * sin(vP.x * .9 + vP.z * .7); c = mix(vec3(.30, .50, .20), mix(vec3(.78, .90, .97), vec3(.45, .70, .92), smoothstep(4.6, 6.6, h)), smoothstep(4.2, 4.5, h)); if (old) c *= vec3(.80, .78, .66); }' +
    ' if (area > .5 && abs(area - uHover) < .5 && uHover != uSel) c *= 1.1;' +
    ' if (area > .5 && abs(area - uSel) < .5) c = c * (1. + .22 * uPulse) + vec3(.06, .02, .01) * uPulse;' +
    ' float a = uAlpha; if (uFade.z > 0.) a *= 1. - smoothstep(uFade.z * .55, uFade.z, distance(vP.xz, uFade.xy));' +
    ' o = vec4(pow(c, vec3(1. / 2.2)) * a, a); }';
  var SVS = '#version 300 es\nlayout(location=0) in vec3 aPos; uniform mat4 uLight; void main(){ gl_Position = uLight * vec4(aPos, 1.); }';
  var SFS = '#version 300 es\nprecision mediump float; void main(){}';

  function program(gl, vs, fs) {
    var p = gl.createProgram();
    [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]].forEach(function (s) {
      var sh = gl.createShader(s[0]);
      gl.shaderSource(sh, s[1]); gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
      gl.attachShader(p, sh);
    });
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    var u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (var i = 0; i < n; i++) { var name = gl.getActiveUniform(p, i).name.replace('[0]', ''); u[name] = gl.getUniformLocation(p, name); }
    return { p: p, u: u };
  }

  // opts: { onPick(area), onFrame(project), still } - still jumps straight to the final frame
  function create(canvas, opts) {
    var gl = canvas.getContext('webgl2', { antialias: true, alpha: true, premultipliedAlpha: true });
    if (!gl) return null;
    var main, shadow;
    try { main = program(gl, VS, FS); shadow = program(gl, SVS, SFS); } catch (e) { return null; }

    var still = opts.still || window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, SHADOW_SIZE, SHADOW_SIZE, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
    [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE], [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL]].forEach(function (t) { gl.texParameteri(gl.TEXTURE_2D, t[0], t[1]); });
    var fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    var house = null, plan = null, groups = {}, colors = {}, goal = {}, colorsMoving = true;
    var cam = { yaw: 0.62, pitch: 0.86, zoom: 1, tx: 0, tz: 0, ty: 2, dist: 80 };
    var want = { yaw: 0.62, pitch: 0.86, zoom: 1, tx: 0, tz: 0, ty: 2 };
    var kinds = null, pops = null, oldKinds = patterns({}, function () { return false; }), oldPops = popcorn({}), oldLook = look({}, function () { return false; });
    // Eye-level camera: where you stand, which way you look, and 0..1 for how far inside you are.
    var walk = { x: 0, z: 0, yaw: 0, pitch: 0 }, wantWalk = { x: 0, z: 0, yaw: 0, pitch: 0 }, inside = 0, wantInside = 0, spot = null;
    var split = -1, film = false, spin = 0, quality = 1, slow = 0;
    oldLook.roofRib = oldLook.roof;
    var metal = false, closed = 0, wantClosed = 0, selected = null, hover = 0, pulse = 0, frame = 0, last = 0, vp = null, eye = null;

    function attrib(loc, data, size, usage) {
      var b = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, usage || gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
      return b;
    }

    function setPlan(next) {
      plan = next;
      Object.keys(groups).forEach(function (k) { var o = groups[k]; o.buffers.forEach(function (b) { gl.deleteBuffer(b); }); gl.deleteVertexArray(o.vao); });
      house = buildHouse(plan); groups = {};
      Object.keys(house.groups).forEach(function (k) {
        var m = house.groups[k], n = m.pos.length / 3, vao = gl.createVertexArray();
        if (!n) return;
        gl.bindVertexArray(vao);
        var col = new Float32Array(n * 3);
        var old = new Float32Array(n * 3);
        for (var v = 0; v < n; v++) old.set(hex(oldLook[m.mat[v]]), v * 3);
        var bufs = [attrib(0, new Float32Array(m.pos), 3), attrib(1, new Float32Array(m.nrm), 3), attrib(2, col, 3, gl.DYNAMIC_DRAW), attrib(3, new Float32Array(m.area), 1), attrib(4, old, 3)];
        groups[k] = { vao: vao, n: n, mat: m.mat, col: col, colBuf: bufs[2], buffers: bufs };
      });
      gl.bindVertexArray(null);
      colorsMoving = true;
      if (spot) stand(spot.area, spot.index);
      aim(true);
      invalidate();
    }

    function setLook(picks, covered) {
      var m = look(picks, covered);
      metal = picks['exterior.roof'] === 'metal';
      kinds = patterns(picks, covered); pops = popcorn(picks);
      Object.keys(m).forEach(function (k) { goal[k] = hex(m[k]); if (!colors[k] || still) colors[k] = goal[k].slice(); });
      colorsMoving = true;
      invalidate();
    }

    function anchor(area) {
      if (!house) return null;
      if (area === 'exterior') return closed > 0.5 ? [house.W / 2, house.roofBase + house.rise + 1, house.D / 2] : [house.W * 0.68 + 6, 0, house.D + 9];
      var best = null;
      plan.rooms.forEach(function (r) { if (r.area === area && !r.hall && (!best || (area === 'living' ? r.name === 'Living room' : false))) best = r; });
      return best ? [best.x + best.w / 2, 3, best.z + best.d / 2] : null;
    }

    function aim(snap) {
      if (!house) return;
      var a = selected && selected !== 'exterior' && selected !== 'general' ? anchor(selected) : null, k = a ? 0.38 : 0;
      want.tx = house.W / 2 + (a ? (a[0] - house.W / 2) * k : 0);
      want.tz = house.D / 2 + (a ? (a[2] - house.D / 2) * k : 1.5);
      want.ty = selected === 'exterior' ? house.roofBase * 0.45 : 1;
      wantClosed = selected === 'exterior' ? 1 : 0;
      if (snap || still) { cam.tx = want.tx; cam.tz = want.tz; cam.ty = want.ty; closed = wantClosed; }
    }

    // Pick a place to stand in a room: near the hall side, looking across at the far corner.
    function stand(area, index) {
      var list = plan.rooms.filter(function (r) { return r.area === area && !r.hall; });
      if (!list.length) return false;
      var i = ((index || 0) % list.length + list.length) % list.length, r = list[i], from, to;
      if (r.name === 'Kitchen') { from = [r.x + r.w - 2, r.z + r.d + 3.5]; to = [r.x + r.w * 0.36, r.z]; }
      else if (r.name === 'Living room') { from = [r.x + r.w - 1.6, r.z + 0.5]; to = [r.x + r.w * 0.25, r.z + r.d]; }
      else {
        var hallSide = r.row === 0 ? r.z + r.d - 1.3 : r.z + 1.3, far = r.row === 0 ? r.z : r.z + r.d, narrow = area === 'baths';
        from = [r.x + r.w - (narrow ? 1.6 : 1.4), hallSide]; to = [r.x + r.w * (narrow ? 0.38 : 0.3), far];
      }
      var yaw = Math.atan2(to[0] - from[0], to[1] - from[1]);
      while (yaw - walk.yaw > Math.PI) yaw -= Math.PI * 2;
      while (yaw - walk.yaw < -Math.PI) yaw += Math.PI * 2;
      wantWalk = { x: from[0], z: from[1], yaw: yaw, pitch: -0.13 };
      // Changing rooms is a cut, then a short pan. Gliding would fly the camera through walls.
      if (!spot || still || spot.area !== area || spot.index !== i) walk = { x: from[0], z: from[1], yaw: yaw + (still ? 0 : 0.35), pitch: -0.13 };
      spot = { area: area, index: i, count: list.length, name: r.name };
      return true;
    }
    function enter(area, index) {
      if (!house || !stand(area, index)) return null;
      wantInside = 1; hover = 0; invalidate();
      return spot;
    }
    function leave() { wantInside = 0; spot = null; invalidate(); }

    function select(area) {
      if (area === selected) return;
      selected = area; pulse = 1;
      want.pitch = area === 'exterior' ? 0.42 : 0.86;
      want.zoom = area && area !== 'exterior' && area !== 'general' ? 1.18 : 1;
      aim(); invalidate();
    }

    function invalidate() { if (!frame) frame = requestAnimationFrame(draw); }

    function approach(o, w, key, k) {
      var d = w[key] - o[key];
      if (Math.abs(d) < 0.0008) { o[key] = w[key]; return false; }
      o[key] += d * k; return true;
    }

    function step(dt) {
      var k = still ? 1 : 1 - Math.exp(-dt * (film ? 3.2 : 7)), moving = film;
      if (spin) want.yaw += spin * dt;
      ['x', 'z', 'yaw', 'pitch'].forEach(function (key) { if (approach(walk, wantWalk, key, k)) moving = true; });
      var w = { v: inside }; if (approach(w, { v: wantInside }, 'v', k * 0.6)) moving = true; inside = w.v;
      ['yaw', 'pitch', 'zoom', 'tx', 'tz', 'ty'].forEach(function (key) { if (approach(cam, want, key, k)) moving = true; });
      var c = { v: closed }; if (approach(c, { v: wantClosed }, 'v', k * 0.8)) moving = true; closed = c.v;
      if (pulse > 0) { pulse = still ? 0 : Math.max(0, pulse - dt * 1.4); moving = true; }
      if (colorsMoving) {
        var changing = false;
        Object.keys(goal).forEach(function (m) {
          for (var i = 0; i < 3; i++) {
            var d = goal[m][i] - colors[m][i];
            if (Math.abs(d) > 0.002) { colors[m][i] += d * k; changing = true; } else colors[m][i] = goal[m][i];
          }
        });
        Object.keys(groups).forEach(function (g) {
          var o = groups[g];
          for (var v = 0; v < o.n; v++) { var c3 = colors[o.mat[v]]; o.col[v * 3] = c3[0]; o.col[v * 3 + 1] = c3[1]; o.col[v * 3 + 2] = c3[2]; }
          gl.bindBuffer(gl.ARRAY_BUFFER, o.colBuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, o.col);
        });
        colorsMoving = changing; moving = moving || changing;
      }
      return moving;
    }

    function draw(now) {
      frame = 0;
      if (!house) return;
      var dt = Math.min(0.1, last ? (now - last) / 1000 : 0.016);
      var moving = step(dt);
      // Drop resolution when frames run long, so older phones stay smooth.
      if (last) {
        slow = now - last > 45 ? slow + 1 : Math.max(0, slow - 1);
        if (slow > 14 && quality > 0.5) { quality *= 0.8; slow = 0; }
      }
      last = moving ? now : 0;

      var ratio = Math.min(2, window.devicePixelRatio || 1) * quality, cw = canvas.clientWidth, ch = canvas.clientHeight;
      if (!cw || !ch) return;
      var pw = Math.round(cw * ratio), ph = Math.round(ch * ratio);
      if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }

      var aspect = cw / ch, fov = 0.5, size = Math.max(house.W + 8, (house.D + 14) * 1.15);
      var fit = size / 2 / Math.tan(fov / 2) / Math.min(aspect, 1.45) * (1 + closed * 0.12 * plan.property.stories);
      var dist = fit * 1.12 / (aspect < 1.2 ? 1 + (cam.zoom - 1) * 0.4 : cam.zoom);
      eye = [cam.tx + Math.sin(cam.yaw) * Math.cos(cam.pitch) * dist, cam.ty + Math.sin(cam.pitch) * dist, cam.tz + Math.cos(cam.yaw) * Math.cos(cam.pitch) * dist];
      var at = [cam.tx, cam.ty, cam.tz], near = dist * 0.2, far = dist * 3;
      if (inside > 0) {
        var s = inside * inside * (3 - 2 * inside), cp = Math.cos(walk.pitch), stood = [walk.x, 5.4, walk.z];
        var ahead = [walk.x + Math.sin(walk.yaw) * cp * 9, 5.4 + Math.sin(walk.pitch) * 9, walk.z + Math.cos(walk.yaw) * cp * 9];
        for (var i = 0; i < 3; i++) { eye[i] += (stood[i] - eye[i]) * s; at[i] += (ahead[i] - at[i]) * s; }
        fov += (1.12 - fov) * s;
        near += (0.15 - near) * Math.sqrt(s);
      }
      vp = mul(perspective(fov, aspect, near, far), lookAt(eye, at));

      var sun = norm([0.48, 0.9, 0.42]), R = Math.max(house.W, house.D) * 0.95 + 8, c = [house.W / 2, 0, house.D / 2];
      var light = mul(ortho(R, 1, R * 5), lookAt([c[0] + sun[0] * R * 2.4, sun[1] * R * 2.4, c[2] + sun[2] * R * 2.4], c));

      // Walls between the camera and the rooms hide; all four return for the exterior view.
      var out = closed > 0.5;
      var facing = { wallN: eye[2] < 0, wallS: eye[2] > house.D, wallE: eye[0] > house.W, wallW: eye[0] < 0 };
      var show = {};
      Object.keys(groups).forEach(function (g) {
        if (g in facing) show[g] = facing[g] ? Math.max(closed, Math.min(1, inside * 1.5)) : 1;
        else if (g === 'tall') show[g] = Math.min(1, inside * 1.5);
        else if (g === 'ceiling') show[g] = Math.min(1, Math.max(0, inside * 4 - 2.6));
        else if (g === 'doors') show[g] = inside > 0.5 ? 0 : 1;
        else if (g === 'roof' || g === 'upper') show[g] = closed;
        else if (g === 'ribs') show[g] = metal ? closed : 0;
        else show[g] = 1;
      });

      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.viewport(0, 0, SHADOW_SIZE, SHADOW_SIZE);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
      gl.useProgram(shadow.p); gl.uniformMatrix4fv(shadow.u.uLight, false, light);
      Object.keys(groups).forEach(function (g) {
        // The ceiling casts no shadow, so rooms stay bright at eye level.
        if (g === 'ceiling' || (g !== 'ground' && show[g] < 0.6)) return;
        gl.bindVertexArray(groups[g].vao); gl.drawArrays(gl.TRIANGLES, 0, groups[g].n);
      });

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, pw, ph);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(main.p);
      gl.uniformMatrix4fv(main.u.uVP, false, vp); gl.uniformMatrix4fv(main.u.uLight, false, light);
      gl.uniform3fv(main.u.uSun, sun); gl.uniform1i(main.u.uShadow, 0);
      gl.uniform1f(main.u.uSplit, split < 0 ? -1 : split * pw);
      gl.uniform1fv(main.u.uKind, kinds || oldKinds); gl.uniform1fv(main.u.uKindOld, oldKinds);
      gl.uniform1fv(main.u.uPop, pops || oldPops); gl.uniform1fv(main.u.uPopOld, oldPops);
      gl.uniform1f(main.u.uHover, hover); gl.uniform1f(main.u.uSel, out || inside > 0.5 ? -1 : (AREA_IDS[selected] || -1)); gl.uniform1f(main.u.uPulse, pulse);
      ['ground', 'rooms', 'doors', 'tall', 'wallN', 'wallE', 'wallS', 'wallW', 'ceiling', 'upper', 'roof', 'ribs'].forEach(function (g) {
        var o = groups[g];
        if (!o || show[g] < 0.02) return;
        var lift = g === 'roof' || g === 'ribs' ? (1 - closed) * 16 : g === 'upper' ? (1 - closed) * 8 : 0;
        gl.uniform1f(main.u.uAlpha, show[g]); gl.uniform1f(main.u.uLift, lift);
        if (g === 'ground') gl.uniform3f(main.u.uFade, house.W / 2, house.D / 2, Math.max(house.W, house.D) * 1.2);
        else gl.uniform3f(main.u.uFade, 0, 0, 0);
        gl.bindVertexArray(o.vao); gl.drawArrays(gl.TRIANGLES, 0, o.n);
      });
      gl.bindVertexArray(null);

      if (opts.onFrame) opts.onFrame(project);
      if (moving) invalidate();
    }

    // Screen position (CSS px) of an area's label.
    function project(area) {
      var p = anchor(area);
      if (!p || !vp || inside > 0.05) return null;
      var w = vp[3] * p[0] + vp[7] * p[1] + vp[11] * p[2] + vp[15];
      return {
        x: ((vp[0] * p[0] + vp[4] * p[1] + vp[8] * p[2] + vp[12]) / w * 0.5 + 0.5) * canvas.clientWidth,
        y: (0.5 - (vp[1] * p[0] + vp[5] * p[1] + vp[9] * p[2] + vp[13]) / w * 0.5) * canvas.clientHeight
      };
    }

    // Which area is under a pointer: cast a ray to the floor.
    function areaAt(e) {
      if (!house || !eye || wantInside || inside > 0.05) return null;
      if (closed > 0.5) return 'exterior';
      var r = canvas.getBoundingClientRect(), nx = (e.clientX - r.left) / r.width * 2 - 1, ny = 1 - (e.clientY - r.top) / r.height * 2;
      var f = norm(sub([cam.tx, cam.ty, cam.tz], eye)), rt = norm(cross(f, [0, 1, 0])), up = cross(rt, f), t = Math.tan(0.25), as = r.width / r.height;
      var d = norm([0, 1, 2].map(function (i) { return f[i] + rt[i] * nx * t * as + up[i] * ny * t; }));
      if (d[1] >= 0) return null;
      var k = (0.8 - eye[1]) / d[1], x = eye[0] + d[0] * k, z = eye[2] + d[2] * k;
      var room = plan.rooms.filter(function (q) { return x >= q.x && x <= q.x + q.w && z >= q.z && z <= q.z + q.d; })[0];
      if (room) return room.area;
      return Math.max(Math.abs(x - house.W / 2) - house.W / 2, Math.abs(z - house.D / 2) - house.D / 2) < 16 ? 'exterior' : null;
    }

    var drag = null;
    canvas.addEventListener('pointerdown', function (e) {
      if (film) return;
      drag = wantInside ? { x: e.clientX, y: e.clientY, yaw: wantWalk.yaw, pitch: wantWalk.pitch, moved: false, look: true }
        : { x: e.clientX, y: e.clientY, yaw: want.yaw, pitch: want.pitch, moved: false };
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', function (e) {
      if (drag) {
        var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        if (Math.abs(dx) + Math.abs(dy) > 5) drag.moved = true;
        if (!drag.moved) return;
        if (drag.look) {
          wantWalk.yaw = walk.yaw = drag.yaw + dx * 0.005;
          if (e.pointerType !== 'touch') wantWalk.pitch = walk.pitch = Math.min(0.9, Math.max(-0.9, drag.pitch + dy * 0.004));
          invalidate();
          return;
        }
        want.yaw = cam.yaw = drag.yaw - dx * 0.008;
        // Touch drags vertically to scroll the page (touch-action: pan-y), so only a mouse tilts.
        if (e.pointerType !== 'touch') want.pitch = cam.pitch = Math.min(1.45, Math.max(0.2, drag.pitch + dy * 0.006));
        invalidate();
        return;
      }
      var id = AREA_IDS[areaAt(e)] || 0;
      if (id !== hover) { hover = id; canvas.style.cursor = id ? 'pointer' : 'grab'; invalidate(); }
    });
    canvas.addEventListener('pointerup', function (e) {
      var click = drag && !drag.moved;
      drag = null;
      if (click) { var a = areaAt(e); if (a) opts.onPick(a); }
    });
    canvas.addEventListener('pointercancel', function () { drag = null; });
    canvas.addEventListener('pointerleave', function () { if (hover) { hover = 0; invalidate(); } });
    canvas.addEventListener('webglcontextlost', function () { if (opts.onLost) opts.onLost(); });
    if (window.ResizeObserver) new ResizeObserver(invalidate).observe(canvas);

    return {
      setPlan: setPlan, setLook: setLook, select: select, invalidate: invalidate,
      rotate: function (by) { if (wantInside) wantWalk.yaw -= by; else want.yaw += by; invalidate(); },
      enter: enter, leave: leave,
      // Film camera: go to an area at a given tilt and zoom.
      shot: function (o) {
        selected = o.area || null; pulse = 0;
        aim(); want.pitch = o.pitch; want.zoom = o.zoom;
        invalidate();
      },
      // Compare with the house as it was: x is 0..1 across the canvas, or null for off.
      setSplit: function (x) { split = x == null ? -1 : x; invalidate(); },
      // Film mode slows the camera and keeps it turning at spin radians per second.
      setFilm: function (on, turn) { film = on; spin = on && !still ? turn || 0 : 0; invalidate(); }
    };
  }

  window.FRehabScene = { create: create };
})();
