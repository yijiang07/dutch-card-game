/* Anonymous, cookieless analytics for dutchcardgame.com.
   - Cloudflare Web Analytics: page views only.
   - Umami: page views + a few named game events via window.track(event, props).
   Nothing loads when the browser sends Do Not Track, and on localhost. */
(function () {
  'use strict';
  var CF_TOKEN = '839f33e78adf429aa06d0858072ff743';
  var UMAMI_SRC = 'https://cloud.umami.is/script.js';
  var UMAMI_ID = 'b0bd8cec-dd93-47e3-8745-1a6839b12eec';

  var dnt = navigator.doNotTrack === '1' || window.doNotTrack === '1' || navigator.msDoNotTrack === '1';
  var host = location.hostname;
  var local = host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || /\.(localhost|test)$/.test(host);
  var enabled = !dnt && !local;
  var debug = false;
  try { debug = localStorage.getItem('dutchAnalyticsDebug') === '1'; } catch (e) {}

  // Events sent before Umami finishes loading are queued, then flushed.
  var queue = [];
  window.track = function (event, props) {
    if (debug) console.info('[track]', event, props || {});
    if (!enabled || !event) return;
    try {
      if (window.umami && typeof window.umami.track === 'function') window.umami.track(event, props || undefined);
      else if (queue.length < 50) queue.push([event, props]);
    } catch (e) { /* analytics must never break the game */ }
  };

  if (!enabled) return;

  function add(src, attrs, onload) {
    var s = document.createElement('script');
    s.defer = true;
    s.src = src;
    for (var k in attrs) s.setAttribute(k, attrs[k]);
    if (onload) s.onload = onload;
    document.head.appendChild(s);
  }

  add('https://static.cloudflareinsights.com/beacon.min.js', { 'data-cf-beacon': JSON.stringify({ token: CF_TOKEN }) });
  add(UMAMI_SRC, { 'data-website-id': UMAMI_ID, 'data-do-not-track': 'true', 'data-domains': 'dutchcardgame.com,www.dutchcardgame.com' }, function () {
    var q = queue; queue = [];
    q.forEach(function (e) { window.track(e[0], e[1]); });
  });
})();
