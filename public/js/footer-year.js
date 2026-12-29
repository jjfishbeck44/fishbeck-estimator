// public/js/footer-year.js — keeps the footer year current on pages with no other script.
(function () {
  'use strict';
  var y = document.getElementById('footer-year');
  if (y) y.textContent = new Date().getFullYear();
})();
