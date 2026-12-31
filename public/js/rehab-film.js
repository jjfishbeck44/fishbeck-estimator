// public/js/rehab-film.js
// "Play the renovation": turns a priced scope into a short film with a running budget, and
// records it to a video file in the browser. UMD: window.FRehabFilm + CommonJS (steps only).

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FRehabFilm = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function ends(suffix) { return function (id) { return suffix.test(id); }; }

  // Scenes in the order a crew would work. shot: where the camera goes.
  var SCENES = [
    { title: 'Clear it out', has: ends(/^general\.cleanout$|\.tearout$/), shot: { pitch: 0.9, zoom: 1.05 } },
    { title: 'Drywall and ceilings', has: ends(/\.popcorn$|\.patch$/), shot: { pitch: 0.8, zoom: 1.12 } },
    { title: 'Fresh paint', has: ends(/^(living|kitchen|bedrooms)\.paint$/), shot: { inside: 'living' } },
    { title: 'New floors', has: ends(/\.floor$/), shot: { pitch: 0.95, zoom: 1.12 } },
    { title: 'The kitchen', has: ends(/^kitchen\.level$/), shot: { inside: 'kitchen' } },
    { title: 'The baths', has: ends(/^baths\.level$/), shot: { inside: 'baths' } },
    { title: 'Doors, trim and lights', has: ends(/\.(trim|doors|lights|appliances)$/), shot: { pitch: 0.8, zoom: 1.15 } },
    { title: 'The roof', has: ends(/^exterior\.roof$/), shot: { area: 'exterior', pitch: 0.55, zoom: 1.05 } },
    { title: 'Outside', has: ends(/^exterior\.(?!roof)/), shot: { area: 'exterior', pitch: 0.36, zoom: 1.1 } }
  ];

  // result: from rehab-math estimate(). The last step always equals the full budget.
  function steps(result) {
    var low = 0, high = 0, picks = [], out = [];
    SCENES.forEach(function (sc) {
      var lines = result.lines.filter(function (l) { return sc.has(l.id); });
      if (!lines.length) return;
      var a = 0, b = 0;
      lines.forEach(function (l) { a += l.low; b += l.high; picks.push(l.id); });
      low += a; high += b;
      out.push({ title: sc.title, low: a, high: b, totalLow: low, totalHigh: high, picks: picks.slice(), shot: sc.shot, ms: sc.shot.inside ? 3400 : 2500 });
    });
    if (out.length) out.push({ title: result.costsComplete === false ? 'Known costs only' : 'With contingency' + (result.allowance ? ' and allowance' : ''), final: true, low: result.totalLow - low, high: result.totalHigh - high,
      totalLow: result.totalLow, totalHigh: result.totalHigh, picks: null, shot: { area: 'exterior', pitch: 0.4, zoom: 1 }, ms: 3000 });
    return out;
  }

  function videoType() {
    if (typeof MediaRecorder === 'undefined' || !HTMLCanvasElement.prototype.captureStream) return null;
    return ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
      .filter(function (t) { return MediaRecorder.isTypeSupported(t); })[0] || null;
  }

  function money(n) { return '$' + Math.round(n).toLocaleString('en-US'); }

  // Draws each finished 3D frame plus captions onto a square canvas and records that.
  function recorder(canvas) {
    var type = videoType(), size = 1080;
    if (!type) return null;
    var out = document.createElement('canvas'), ctx = out.getContext('2d'), rec, chunks = [];
    out.width = out.height = size;
    try { rec = new MediaRecorder(out.captureStream(30), { mimeType: type, videoBitsPerSecond: 8e6 }); } catch (e) { return null; }
    rec.ondataavailable = function (e) { if (e.data.size) chunks.push(e.data); };

    function box(x, y, w, h, r, fill) {
      ctx.fillStyle = fill; ctx.beginPath();
      ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.fill();
    }
    function text(s, x, y, px, weight, align) {
      ctx.font = weight + ' ' + px + 'px Inter, "Segoe UI", sans-serif'; ctx.textAlign = align || 'left'; ctx.fillText(s, x, y);
    }
    return {
      start: function () { rec.start(500); },
      frame: function (info) {
        var g = ctx.createLinearGradient(0, 0, 0, size);
        g.addColorStop(0, '#EAF2F8'); g.addColorStop(1, '#C6D6E1');
        ctx.fillStyle = g; ctx.fillRect(0, 0, size, size);
        var side = Math.min(canvas.width, canvas.height);
        if (side) ctx.drawImage(canvas, (canvas.width - side) / 2, (canvas.height - side) / 2, side, side, 0, 0, size, size);
        ctx.fillStyle = '#C71A1F'; ctx.fillRect(0, 0, size, 84);
        ctx.fillStyle = '#fff'; text('Fishbeck Innovations', 40, 55, 34, 700); text('Rehab preview', size - 40, 54, 28, 500, 'right');
        box(40, size - 210, size - 80, 170, 24, 'rgba(26,26,46,.92)');
        ctx.fillStyle = '#C9D2DC'; text(info.title, 76, size - 150, 32, 500);
        ctx.fillStyle = '#fff'; text(info.high ? money(info.low) + '–' + money(info.high) : '$0', 76, size - 78, 60, 700);
        ctx.fillStyle = '#C9D2DC'; text(info.incomplete ? 'Trade costs missing' : 'Planning range, not a quote', size - 76, size - 150, 24, 400, 'right');
      },
      stop: function () {
        return new Promise(function (resolve) {
          if (rec.state === 'inactive') { resolve(null); return; }
          rec.onstop = function () { resolve(chunks.length ? { blob: new Blob(chunks, { type: type.split(';')[0] }), ext: type.indexOf('mp4') !== -1 ? 'mp4' : 'webm' } : null); };
          rec.stop();
          rec.stream.getTracks().forEach(function (t) { t.stop(); });
        });
      }
    };
  }

  return { steps: steps, recorder: recorder };
});
