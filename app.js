/*
 * Pastimes – gentle games for people living with dementia.
 * Deliberately written in plain ES5 (no arrow functions, no let/const, no template strings)
 * so it runs on old tablets such as the Samsung Galaxy Tab 4 (Android 4.4).
 *
 * Design rules: nothing can be "failed", no timers, taps only, everything read aloud,
 * difficulty adapts quietly, and personal photos stay on the device.
 */
(function () {
  'use strict';

  // Raise this by one for every new version. It shows on the home page, and
  // build_single.py copies it into sw.js so installed copies update themselves.
  var VERSION = 20;

  var APP = document.getElementById('app');

  /* =====================================================================
   * Storage (everything stays on this device)
   * ===================================================================== */
  var store = {
    get: function (k, d) {
      try { var v = localStorage.getItem('pt_' + k); return v === null ? d : JSON.parse(v); }
      catch (e) { return d; }
    },
    set: function (k, v) {
      try { localStorage.setItem('pt_' + k, JSON.stringify(v)); return true; }
      catch (e) { return false; }
    },
    remove: function (k) { try { localStorage.removeItem('pt_' + k); } catch (e) {} }
  };

  function settings() {
    var s = store.get('settings', {});
    if (s.voice === undefined) s.voice = true;
    if (s.sound === undefined) s.sound = true;
    if (!s.name) s.name = '';
    if (s.fullscreen === undefined) s.fullscreen = true;
    if (!s.rate) s.rate = 0.85;
    if (!s.voiceName) s.voiceName = '';
    if (!s.boost) s.boost = 1; // music loudness: 1 = as recorded
    return s;
  }

  function getLevel(id, def, max) {
    var l = store.get('lvl_' + id, def);
    return Math.max(1, Math.min(max, l));
  }
  function setLevel(id, l, max) { store.set('lvl_' + id, Math.max(1, Math.min(max, l))); }

  function logResult(game, ok) {
    var L = store.get('log', []);
    L.push({ g: game, t: Date.now(), ok: ok ? 1 : 0 });
    if (L.length > 3000) L = L.slice(L.length - 3000);
    store.set('log', L);
  }

  /* =====================================================================
   * Small helpers
   * ===================================================================== */
  function el(tag, attrs, kids) {
    var e = document.createElement(tag), k, v, i, c;
    if (attrs) {
      for (k in attrs) {
        if (!attrs.hasOwnProperty(k)) continue;
        v = attrs[k];
        if (k === 'class') e.className = v;
        else if (k === 'text') e.textContent = v;
        else if (k === 'html') e.innerHTML = v;
        else if (k.indexOf('on') === 0) e.addEventListener(k.substr(2), v);
        else if (k === 'style') e.style.cssText = v;
        else e.setAttribute(k, v);
      }
    }
    if (kids !== undefined && kids !== null) {
      if (!(kids instanceof Array)) kids = [kids];
      for (i = 0; i < kids.length; i++) {
        c = kids[i];
        if (c === null || c === undefined || c === false) continue;
        e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
      }
    }
    return e;
  }
  function randInt(a, b) { return a + Math.floor(Math.random() * (b - a + 1)); }
  function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
  function shuffle(a) {
    for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }
  function isPortrait() { return window.innerHeight > window.innerWidth; }
  function ordinal(n) {
    var s = ['th', 'st', 'nd', 'rd'], v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  }
  function hasClass(e, c) { return (' ' + e.className + ' ').indexOf(' ' + c + ' ') > -1; }
  function addClass(e, c) { if (!hasClass(e, c)) e.className += ' ' + c; }
  /* A wrong choice fades. With only two choices the right one glows straight away;
   * with more, she gets another try first and it glows after the second wrong one.
   * Returns true once the right answer is glowing. */
  function wrongChoice(b, btns, right) {
    b.disabled = true; addClass(b, 'faded');
    var tries = btns.filter(function (x) { return hasClass(x, 'faded'); }).length;
    if (btns.length > 2 && tries < 2) return false;
    addClass(right, 'nudge');
    return true;
  }
  function sayWrong(glowing) { say(glowing ? 'Try the glowing one.' : 'Not quite. Have another look.'); }
  function byText(btns, t) { return btns.filter(function (x) { return x.textContent === t; })[0]; }
  function removeClass(e, c) { e.className = (' ' + e.className + ' ').replace(' ' + c + ' ', ' ').replace(/^\s+|\s+$/g, ''); }

  // timers are cleared whenever the screen changes, so nothing fires on the wrong screen
  var timers = [];
  function later(fn, ms) { timers.push(setTimeout(fn, ms)); }
  function clearTimers() { for (var i = 0; i < timers.length; i++) clearTimeout(timers[i]); timers = []; }

  /* =====================================================================
   * Voice and sound
   * ===================================================================== */
  var gbVoice = null;
  // English voices the tablet offers (used by the voice chooser in Helper settings)
  function englishVoices() {
    if (!window.speechSynthesis) return [];
    var vs = window.speechSynthesis.getVoices() || [], out = [];
    for (var i = 0; i < vs.length; i++) if (/^en/i.test(vs[i].lang)) out.push(vs[i]);
    return out;
  }
  function pickVoice() {
    if (!window.speechSynthesis) return;
    var vs = englishVoices(), wanted = settings().voiceName, i;
    gbVoice = null;
    for (i = 0; i < vs.length; i++) if (wanted && vs[i].name === wanted) { gbVoice = vs[i]; return; }
    for (i = 0; i < vs.length; i++) if (/en[-_]GB/i.test(vs[i].lang)) { gbVoice = vs[i]; return; }
  }
  if (window.speechSynthesis) {
    pickVoice();
    try { window.speechSynthesis.onvoiceschanged = pickVoice; } catch (e) {}
  }
  /* ---- Making text easier for old voices to read ----
   * 1. The helper's pronunciation list ("Bocelli" -> "Bo-chelly") is applied first.
   * 2. Curly quotes become plain ones, & becomes "and".
   * 3. Possessives lose their apostrophe: "John's" -> "Johns", "the Smiths'" -> "the Smiths".
   *    They sound identical, but old voices sometimes say "John apostrophe s".
   *    Real contractions such as "that's" and "it's" are left alone. */
  var CONTRACTED = ['it', 'that', 'what', 'who', 'here', 'there', 'let', 'he', 'she', 'where', 'how', 'when', 'why', 'one'];
  var DEFAULT_SAY_AS = [['Bocelli', 'Bo-chelly'], ['partir\u00F2', 'par-tee-roh'], ['Con te', 'Con tay']];
  function sayAsList() { return store.get('say_as', null) || DEFAULT_SAY_AS.slice(); }
  function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  var LETTER = 'A-Za-z\u00C0-\u017F';
  function speakable(text) {
    var t = String(text).replace(/[\u2018\u2019\u02BC`\u00B4]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/&/g, ' and ');
    var list = sayAsList();
    for (var i = 0; i < list.length; i++) {
      var from = list[i][0], to = list[i][1];
      if (!from || !to) continue;
      from = from.replace(/[\u2018\u2019]/g, "'");
      t = t.replace(new RegExp('(^|[^' + LETTER + '])' + escapeRe(from) + '(?=$|[^' + LETTER + '])', 'gi'), function (m, pre) { return pre + to; });
    }
    t = t.replace(/([A-Za-z]+)'s\b/g, function (m, w) { return CONTRACTED.indexOf(w.toLowerCase()) > -1 ? m : w + 's'; });
    t = t.replace(/([A-Za-z]+s)'(?=[\s.,!?;:]|$)/g, '$1');
    t = t.replace(/_{2,}/g, ' ... ');
    return t;
  }

  function say(text) {
    if (!text || !settings().voice || !window.speechSynthesis || !window.SpeechSynthesisUtterance) return;
    try {
      window.speechSynthesis.cancel();
      var u = new window.SpeechSynthesisUtterance(speakable(text));
      u.lang = 'en-GB';
      if (gbVoice) u.voice = gbVoice;
      u.rate = settings().rate;
      window.speechSynthesis.speak(u);
    } catch (e) {}
  }
  // How long to wait before moving on: long enough for the spoken words
  // to finish, plus a short breather. Never less than 3 seconds.
  function pauseFor(text) {
    var s = settings();
    var words = (text || '').split(/\s+/).length;
    var speech = s.voice ? words * 430 * (0.85 / s.rate) : 0;
    return Math.max(3000, Math.round(speech + 1800));
  }
  function hush() { try { if (window.speechSynthesis) window.speechSynthesis.cancel(); } catch (e) {} }

  var actx = null;
  function getActx() {
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!actx && AC) { try { actx = new AC(); } catch (e) {} }
    if (actx && actx.state === 'suspended' && actx.resume) { try { actx.resume(); } catch (e) {} }
    return actx;
  }
  function chime() {
    if (!settings().sound) return;
    try {
      if (!getActx()) return;
      var t = actx.currentTime, notes = [523.25, 659.25, 783.99];
      for (var i = 0; i < notes.length; i++) {
        var o = actx.createOscillator(), g = actx.createGain(), s = t + i * 0.12;
        o.type = 'sine'; o.frequency.value = notes[i];
        g.gain.setValueAtTime(0.0001, s);
        g.gain.exponentialRampToValueAtTime(0.22, s + 0.03);
        g.gain.exponentialRampToValueAtTime(0.0001, s + 0.6);
        o.connect(g); g.connect(actx.destination);
        o.start(s); o.stop(s + 0.65);
      }
    } catch (e) {}
  }

  var PRAISE = ['Well done!', 'Lovely!', "That's it!", 'Spot on!', 'Brilliant!', 'Perfect!', 'Very good!'];
  function praise() { return pick(PRAISE); }
  function flash(text) {
    var f = el('div', { 'class': 'flash', text: text });
    document.body.appendChild(f);
    setTimeout(function () { f.className = 'flash show'; }, 20);
    setTimeout(function () { f.className = 'flash'; }, 1400);
    setTimeout(function () { if (f.parentNode) f.parentNode.removeChild(f); }, 1900);
  }

  /* =====================================================================
   * Screens and navigation (the Android back button always returns Home)
   * ===================================================================== */
  var onResize = null;
  function go(screenFn, arg) {
    hush(); clearTimers(); stopMusic(); onResize = null;
    APP.innerHTML = '';
    applyTheme(screenFn);
    screenFn(arg);
    APP.scrollTop = 0;
    window.scrollTo(0, 0);
    rememberScreen(screenFn);
    if (screenFn !== home && !(history.state && history.state.inner)) {
      try { history.pushState({ inner: 1 }, ''); } catch (e) {}
    }
  }

  // Nothing in a game may need scrolling to be found: if a screen is too tall,
  // draw it a little smaller. It only ever shrinks during one question, so
  // things don't jump about. (Helper is a long page and scrolls as normal.)
  var fitTimer = null, fitFor = null, fitZoom = 1;
  function fitScreen() {
    fitTimer = null;
    var c = APP.querySelector('.content, .home');
    if (!c || /carer/.test(c.className)) { fitFor = null; return; }
    if (fitFor !== c.firstChild) { fitFor = c.firstChild; fitZoom = 1; }
    c.style.zoom = fitZoom;
    while (fitZoom > 0.55 && APP.scrollHeight > APP.clientHeight + 1) {
      fitZoom = Math.round((fitZoom - 0.03) * 100) / 100;
      c.style.zoom = fitZoom;
    }
  }
  function fitSoon() { if (!fitTimer) fitTimer = setTimeout(fitScreen, 0); }
  if (window.MutationObserver) new MutationObserver(fitSoon).observe(APP, { childList: true, subtree: true, characterData: true });
  APP.addEventListener('load', fitSoon, true);   // pictures arriving
  window.addEventListener('resize', function () { fitFor = null; fitSoon(); });

  // the last answer of a set: Finish sits beside the message, not below it
  function addFinish(after, fn) {
    var words = el('div', { 'class': 'after-words' });
    while (after.firstChild) words.appendChild(after.firstChild);
    after.appendChild(words);
    after.appendChild(el('button', { 'class': 'btn primary finish', onclick: fn }, 'Finish'));
  }

  // If the page is reloaded by accident, reopen the game that was being played
  // (word search and number square also keep their puzzle; see saveState).
  function screenId(fn) {
    for (var i = 0; i < ALL_GAMES.length; i++) if (ALL_GAMES[i].screen === fn) return ALL_GAMES[i].id;
    return 'home';
  }
  function rememberScreen(fn) { store.set('last_screen', { id: screenId(fn), t: Date.now() }); }
  function resumeScreen() {
    var last = store.get('last_screen', null);
    if (last && Date.now() - last.t < 60 * 60e3) {
      for (var i = 0; i < ALL_GAMES.length; i++) if (ALL_GAMES[i].id === last.id) return ALL_GAMES[i].screen;
    }
    return home;
  }

  /* ---- Touch handling built for older hands ----
   * 1. Taps: Chrome ignores a tap if another finger or thumb is already resting
   *    on the screen (it treats it as a two-finger gesture), and it also ignores
   *    a slow press (it becomes a "long press"). So every finger is tracked on
   *    its own, and any short, still touch on a button counts as a tap,
   *    whatever other fingers are doing and however slowly it is pressed.
   * 2. Swipes: Chrome reloads the page when you pull down at the top. The page
   *    itself never scrolls (only #app does), and downward drags at the top and
   *    drags inside the game areas are cancelled. */
  var TAPPABLE = 'button, .ws-cell, .sq-cell, .tile';
  function matches(node, sel) {
    var f = node.matches || node.webkitMatchesSelector || node.msMatchesSelector;
    return f ? f.call(node, sel) : false;
  }
  function closestEl(node, sel) {
    while (node && node.nodeType === 1) { if (matches(node, sel)) return node; node = node.parentNode; }
    return null;
  }
  function isFormField(node) { return !!closestEl(node, 'input, textarea, select, label'); }

  var fingers = {}; // touch identifier -> where and when it started
  document.addEventListener('touchstart', function (e) {
    for (var i = 0; i < e.changedTouches.length; i++) {
      var t = e.changedTouches[i];
      fingers[t.identifier] = { x: t.clientX, y: t.clientY, t: Date.now(), target: t.target };
    }
  }, { passive: false });
  document.addEventListener('touchmove', function (e) {
    for (var i = 0; i < e.changedTouches.length; i++) {
      var t = e.changedTouches[i], f = fingers[t.identifier];
      if (!f) continue;
      var dy = t.clientY - f.y;
      var inGame = closestEl(f.target, '.ws-grid, .sq, .choices, .pad');
      if (inGame || (dy > 0 && APP.scrollTop <= 0)) { if (e.cancelable !== false) e.preventDefault(); return; }
    }
  }, { passive: false });
  document.addEventListener('touchend', function (e) {
    for (var i = 0; i < e.changedTouches.length; i++) {
      var t = e.changedTouches[i], f = fingers[t.identifier];
      delete fingers[t.identifier];
      if (!f || isFormField(f.target)) continue;
      if (!document.body.contains(f.target)) continue; // the screen changed under this finger
      var moved = Math.abs(t.clientX - f.x) + Math.abs(t.clientY - f.y);
      if (moved > 24 || Date.now() - f.t > 2500) continue; // a swipe or a very long rest, not a tap
      var under = document.elementFromPoint(t.clientX, t.clientY) || f.target;
      var hit = closestEl(under, TAPPABLE) || closestEl(f.target, TAPPABLE);
      if (!hit || hit.disabled) continue;
      if (e.cancelable !== false) e.preventDefault(); // stop Chrome's own click, so it never counts twice
      hit.click();
    }
  }, { passive: false });
  document.addEventListener('touchcancel', function (e) {
    for (var i = 0; i < e.changedTouches.length; i++) delete fingers[e.changedTouches[i].identifier];
  });
  // no "copy / select" pop-up on a long press
  document.addEventListener('contextmenu', function (e) { if (!isFormField(e.target)) e.preventDefault(); });

  /* ---- Full screen: hides Chrome's address bar, which also stops pull-to-refresh ----
   * Browsers only allow this after a tap, so it is requested on the first tap. */
  function isFullscreen() {
    return !!(document.fullscreenElement || document.webkitFullscreenElement || document.webkitCurrentFullScreenElement);
  }
  function enterFullscreen() {
    if (isFullscreen()) return;
    var d = document.documentElement;
    var f = d.requestFullscreen || d.webkitRequestFullscreen || d.webkitRequestFullScreen;
    if (!f) return;
    try { var p = f.call(d); if (p && p.then) p.then(null, function () {}); } catch (e) {}
  }
  document.addEventListener('click', function () { unlockPlayer(); if (settings().fullscreen) enterFullscreen(); }, true);
  function goHome() {
    if (history.state && history.state.inner) history.back();
    else go(home);
  }
  window.addEventListener('popstate', function () { go(home); });
  var resizeTimer = null;
  window.addEventListener('resize', function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () { if (onResize) onResize(); }, 200);
  });

  function screen(title) {
    var bar = el('div', { 'class': 'topbar' }, [
      el('button', { 'class': 'btn', onclick: goHome }, '\u2039 Home'),
      el('div', { 'class': 'title', text: title })
    ]);
    var content = el('div', { 'class': 'content' });
    APP.appendChild(bar);
    APP.appendChild(content);
    return content;
  }

  function doneScreen(c, title, sub, againFn) {
    c.innerHTML = '';
    if (todayOn) { todayGameDone(c, title); return; }
    c.appendChild(el('div', { 'class': 'done-msg', text: title }));
    if (sub) c.appendChild(el('div', { 'class': 'done-sub', text: sub }));
    c.appendChild(el('div', { 'class': 'row' }, [
      el('button', { 'class': 'btn primary', onclick: function () { go(againFn); } }, 'Another one'),
      el('button', { 'class': 'btn', onclick: goHome }, 'Home')
    ]));
    chime();
    say(title + ' ' + (sub || ''));
  }

  /* =====================================================================
   * TODAY'S GAMES: one button that leads through three games and then stops.
   * Getting started is the hard part, so each game follows on by itself.
   * ===================================================================== */
  var todayOn = false;      // true while the three games are being played
  function dayNumber() { return Math.floor((Date.now() - new Date().getTimezoneOffset() * 60e3) / 864e5); }
  // a thinking game, then a longer puzzle, then something warm to finish on
  function chooseToday(extra) {
    var warm = ['remember'];
    if (songList().length >= 3) warm.push('music');
    if (getPeople().length >= 2) warm.push('faces');
    var k = dayNumber() + extra;
    return [['sayings', 'jigsaw', 'market', 'oddone', 'sortit'], ['words', 'bingo', 'square'], warm]
      .map(function (pool) { return pool[k % pool.length]; });
  }
  function todayPlan() {
    var t = store.get('today', null);
    if (!t || t.day !== dayNumber()) { t = { day: dayNumber(), extra: 0, done: 0, games: chooseToday(0), on: false }; store.set('today', t); }
    return t;
  }
  function gameById(id) { for (var i = 0; i < ALL_GAMES.length; i++) if (ALL_GAMES[i].id === id) return ALL_GAMES[i]; return null; }
  function startToday() {
    var t = todayPlan();
    if (t.done >= t.games.length) { t.extra++; t.done = 0; t.games = chooseToday(t.extra); }
    t.on = true; store.set('today', t);
    go(todayIntro);
  }
  // "First, Bingo" - then the game opens by itself, or at once with a tap
  function todayIntro() {
    todayOn = true;
    var t = todayPlan(), id = t.games[t.done];
    // the helper may have removed the songs or photos since this morning
    if ((id === 'music' && !songList().length) || (id === 'faces' && !getPeople().length)) { t.games[t.done] = 'remember'; store.set('today', t); }
    var g = gameById(t.games[t.done]), first = ['First', 'Next', 'Last one'][t.done];
    var c = screen("Today's Games");
    c.appendChild(el('div', { 'class': 'counter', text: 'Game ' + (t.done + 1) + ' of ' + t.games.length }));
    c.appendChild(el('div', { 'class': 'prompt', text: first + '\u2026' }));
    c.appendChild(el('button', { 'class': 'tile today-next', style: 'background:' + g.soft + ';color:' + g.color, onclick: function () { go(g.screen); } },
      [el('span', { 'class': 'tile-icon', html: ICONS[g.id] }), el('span', { 'class': 'tile-name', text: g.name })]));
    say(first + ', ' + g.name + '.');
    later(function () { go(g.screen); }, 6000);
  }
  function todayGameDone(c, title) {
    var t = todayPlan();
    t.done++;
    var over = t.done >= t.games.length, name = settings().name;
    if (over) t.on = false;
    store.set('today', t);
    var sub = over ? "That's today's games finished. Well done" + (name ? ', ' + name : '') + '!' : 'Ready for the next one?';
    c.appendChild(el('div', { 'class': 'done-msg', text: title }));
    c.appendChild(el('div', { 'class': 'done-sub', text: sub }));
    chime(); say(title + ' ' + sub);
    if (over) { todayOn = false; c.appendChild(el('button', { 'class': 'btn primary', onclick: goHome }, 'Home')); return; }
    c.appendChild(el('button', { 'class': 'btn primary', onclick: function () { go(todayIntro); } }, 'Next game'));
    later(function () { go(todayIntro); }, pauseFor(title + ' ' + sub) + 6000);
  }
  function todayButton() {
    var t = todayPlan(), all = t.done >= t.games.length;
    var words = all ? ["Today's games are done!", 'Play three more'] : t.done ? ["Today's Games", 'Carry on'] : ["Today's Games", 'Start'];
    return el('button', { 'class': 'today-btn' + (all ? ' done' : ''), onclick: startToday }, [
      el('span', { 'class': 'today-play', html: all ? '<svg viewBox="0 0 48 48"><path d="M10 25l10 10 19-22" fill="none" stroke="currentColor" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/></svg>' : '<svg viewBox="0 0 48 48"><path d="M14 7l27 17-27 17z" fill="currentColor"/></svg>' }),
      el('span', { 'class': 'today-words' }, [el('span', { text: words[0] }), el('b', { text: words[1] })])
    ]);
  }

  /* =====================================================================
   * HOME
   * ===================================================================== */
  var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var NOTE_SVG = '<svg viewBox="0 0 52 52"><path d="M20 8l24-5v30a7 7 0 1 1-4-6.3V12l-16 3.4V38a7 7 0 1 1-4-6.3z" fill="#fff"/></svg>';

  /* Tile icons: simple line drawings that take the colour of their tile. */
  function icon(inner) {
    return '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round">' + inner + '</svg>';
  }
  var ICONS = {
    words: icon('<circle cx="20" cy="20" r="13"/><path d="M30 30l12 12"/><text x="20" y="26" font-size="16" font-weight="bold" text-anchor="middle" fill="currentColor" stroke="none" font-family="Arial">A</text>'),
    sayings: icon('<path d="M9 9h30a4 4 0 0 1 4 4v15a4 4 0 0 1-4 4H23l-9 8v-8H9a4 4 0 0 1-4-4V13a4 4 0 0 1 4-4z"/><path d="M15 20.5h.1M24 20.5h.1M33 20.5h.1" stroke-width="5"/>'),
    square: icon('<rect x="6" y="6" width="36" height="36" rx="4"/><path d="M24 6v36M6 24h36"/><text x="15" y="20" font-size="11" font-weight="bold" text-anchor="middle" fill="currentColor" stroke="none" font-family="Arial">1</text><text x="33" y="38" font-size="11" font-weight="bold" text-anchor="middle" fill="currentColor" stroke="none" font-family="Arial">4</text>'),
    market: icon('<path d="M5 20h38l-5 21H10z"/><path d="M15 20l8-12M33 20l-8-12M18 27v8M24 27v8M30 27v8"/>'),
    faces: icon('<circle cx="24" cy="16" r="9"/><path d="M7 43c0-10 8-15 17-15s17 5 17 15"/>'),
    bingo: icon('<circle cx="24" cy="24" r="19"/><circle cx="24" cy="24" r="11" stroke-width="2.5"/><text x="24" y="29" font-size="13" font-weight="bold" text-anchor="middle" fill="currentColor" stroke="none" font-family="Arial">88</text>'),
    pictures: icon('<rect x="5" y="8" width="38" height="32" rx="4"/><circle cx="16" cy="18" r="3.5"/><path d="M6 36l12-11 8 7 7-9 10 10"/>'),
    jigsaw: icon('<path d="M6 8h15v9a6 6 0 1 0 0 12v11H6z"/><path d="M31 8h11v32H31V29a6 6 0 1 0 0-12z"/>'),
    oddone: icon('<rect x="5" y="5" width="16" height="16" rx="3"/><rect x="27" y="5" width="16" height="16" rx="3"/><rect x="5" y="27" width="16" height="16" rx="3"/><circle cx="35" cy="35" r="8.5" fill="currentColor"/>'),
    sortit: icon('<path d="M4 26h17v15H4zM27 26h17v15H27z"/><path d="M24 5v7M24 12l-10 8M24 12l10 8"/>'),
    remember: icon('<circle cx="24" cy="24" r="19"/><path d="M24 12v12l8 6"/>'),
    music: icon('<path d="M18 37V11l23-5v26"/><circle cx="13" cy="37" r="5" fill="currentColor"/><circle cx="36" cy="32" r="5" fill="currentColor"/>')
  };

  // Each game has a strong colour (icons, text, buttons) and a soft one (backgrounds).
  var GAMES = [
    { id: 'words', name: 'Word Search', color: '#2E6E8E', soft: '#DCEBF2', fn: function () { go(wordSearch); } },
    { id: 'sayings', name: 'Finish the Saying', color: '#7A4E8C', soft: '#EADFF0', fn: function () { go(sayings); } },
    { id: 'square', name: 'Number Square', color: '#9A5318', soft: '#F6E3D0', fn: function () { go(numberSquare); } },
    { id: 'market', name: 'Market Sums', color: '#3C7A45', soft: '#DDEEDD', fn: function () { go(market); } },
    { id: 'faces', name: "Who's This?", color: '#A23E48', soft: '#F4DADD', fn: function () { go(faces); } },
    { id: 'bingo', name: 'Bingo', color: '#9C4A74', soft: '#F3DDE8', fn: function () { go(bingo); } },
    { id: 'music', name: 'Finish the Song', color: '#3E5C9A', soft: '#DDE3F3', fn: function () { go(music); } }
  ];
  GAMES.push({ id: 'pictures', name: 'Picture Games', color: '#17696B', soft: '#D5ECEA', fn: function () { go(pictureMenu); } });
  // these live one step in, behind the Picture Games tile
  var PICTURE_GAMES = [
    { id: 'jigsaw', name: 'Missing Piece', color: '#17696B', soft: '#D5ECEA', fn: function () { go(jigsaw); } },
    { id: 'oddone', name: 'Odd One Out', color: '#7A4E8C', soft: '#EADFF0', fn: function () { go(oddOneOut); } },
    { id: 'sortit', name: 'Sort It Out', color: '#9A5318', soft: '#F6E3D0', fn: function () { go(sortItOut); } },
    { id: 'remember', name: 'Remember When?', color: '#A23E48', soft: '#F4DADD', fn: function () { go(rememberWhen); } }
  ];
  var ALL_GAMES = GAMES.concat(PICTURE_GAMES);
  var DEFAULT_THEME = { color: '#1E6B6B', soft: '#DCEDEA' };

  /* Colour the screen to match the game being played. Written as a small style
   * sheet (rather than CSS variables) so it works on very old browsers. */
  function applyTheme(screenFn) {
    var t = DEFAULT_THEME;
    for (var i = 0; i < ALL_GAMES.length; i++) if (ALL_GAMES[i].screen === screenFn) t = ALL_GAMES[i];
    var css =
      '.topbar{background:' + t.soft + ';color:' + t.color + '}' +
      '.topbar .title{color:' + t.color + '}' +
      '.topbar .btn{background:#fff;border-color:' + t.color + ';color:' + t.color + '}' +
      '.btn{border-color:' + t.color + ';color:' + t.color + '}' +
      '.btn:active{background:' + t.soft + '}' +
      '.btn.primary{background:' + t.color + ';color:#fff}' +
      '.category,.ws-theme,.who,.done-msg,.mk-question{color:' + t.color + '}' +
      '.ws-grid,.sq,.bingo-card{border-color:' + t.color + '}' +
      '.blank{border-color:' + t.color + ';color:' + t.color + '}' +
      '.music-note{background:' + t.color + '}';
    var tag = document.getElementById('pt-theme');
    if (!tag) { tag = el('style', { id: 'pt-theme' }); document.getElementsByTagName('head')[0].appendChild(tag); }
    tag.textContent = css;
  }

  // A family photo for today: a different person each day, from Who's This? photos.
  function photoOfTheDay() {
    var people = getPeople();
    if (!people.length) return null;
    var day = Math.floor((Date.now() - new Date().getTimezoneOffset() * 60e3) / 864e5);
    return people[day % people.length];
  }

  function gameTiles(games) {
    var tiles = el('div', { 'class': 'tiles' });
    games.forEach(function (g) {
      tiles.appendChild(el('button', {
        'class': 'tile', style: 'background:' + g.soft + ';color:' + g.color, onclick: g.fn
      }, [el('span', { 'class': 'tile-icon', html: ICONS[g.id] }), el('span', { 'class': 'tile-name', text: g.name })]));
    });
    return tiles;
  }

  function home() {
    // leaving part-way is fine: the button on Home offers to carry on
    todayOn = false;
    var plan = todayPlan();
    if (plan.on) { plan.on = false; store.set('today', plan); }
    var s = settings(), now = new Date(), h = now.getHours();
    var greet = h < 12 ? 'Good morning' : (h < 18 ? 'Good afternoon' : 'Good evening');
    if (s.name) greet += ', ' + s.name;
    var dateText = ordinal(now.getDate()) + ' ' + MONTHS[now.getMonth()] + ' ' + now.getFullYear();

    var page = el('div', { 'class': 'home' });
    APP.appendChild(page);
    var head = el('div', { 'class': 'home-head' });
    var p = photoOfTheDay();
    if (p) {
      // tap the photo to hear who it is
      head.appendChild(el('button', {
        'class': 'today-photo', onclick: function () { say('This is ' + describe(p) + '.'); }
      }, [el('img', { src: photoOf(p.id), alt: '' }), el('span', { 'class': 'today-name', text: p.name })]));
    }
    head.appendChild(el('div', { 'class': 'home-words' }, [
      el('div', { 'class': 'day', text: DAYS[now.getDay()] }),
      el('div', { 'class': 'date', text: dateText }),
      el('div', { 'class': 'greet', text: greet })
    ]));
    head.appendChild(todayButton());
    page.appendChild(head);
    page.appendChild(gameTiles(GAMES));
    APP.appendChild(el('div', { 'class': 'version', text: 'Version ' + VERSION }));

    // Helper settings: press and hold, so a stray tap doesn't open them
    var holdTimer = null;
    var link = el('button', { 'class': 'helper-link' }, 'Helper (press & hold)');
    function start(e) { if (e && e.preventDefault) e.preventDefault(); holdTimer = setTimeout(function () { go(carer); }, 1200); }
    function stop() { clearTimeout(holdTimer); }
    link.addEventListener('touchstart', start);
    link.addEventListener('mousedown', start);
    link.addEventListener('touchend', stop);
    link.addEventListener('mouseup', stop);
    link.addEventListener('mouseleave', stop);
    link.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    APP.appendChild(link);
  }

  /* =====================================================================
   * WORD SEARCH – tap the first letter, then the last letter
   * ===================================================================== */
  var WS_THEMES = [
    { name: 'The East End', words: ['BOW', 'DOCKS', 'THAMES', 'MARKET', 'PEARLY', 'COCKNEY', 'POPLAR', 'STEPNEY', 'BARROW', 'TOWER', 'BRIDGE', 'EELS', 'MASH', 'PIE', 'ALDGATE', 'HACKNEY'] },
    { name: 'Frank Sinatra', words: ['MOON', 'NIGHT', 'LOVE', 'SKY', 'SONG', 'BLUE', 'SWING', 'CROONER', 'FRANK', 'STAGE', 'MUSIC', 'DANCE', 'STAR', 'BAND'] },
    { name: 'Opera', words: ['ARIA', 'TENOR', 'OPERA', 'ITALY', 'VOICE', 'ENCORE', 'BRAVO', 'SING', 'STAGE', 'DUET', 'ROMA', 'CHOIR'] },
    { name: 'A Cup of Tea', words: ['TEA', 'KETTLE', 'SCONE', 'JAM', 'CREAM', 'CUP', 'SPOON', 'SUGAR', 'MILK', 'CAKE', 'PLATE', 'BISCUIT', 'TEAPOT'] },
    { name: 'In the Garden', words: ['ROSE', 'DAISY', 'TULIP', 'LILY', 'TREE', 'BIRD', 'SEED', 'SPADE', 'GRASS', 'POND', 'BENCH', 'ROBIN'] },
    { name: 'Numbers', words: ['ONE', 'TWO', 'SIX', 'TEN', 'FOUR', 'FIVE', 'NINE', 'THREE', 'SEVEN', 'EIGHT', 'TWELVE', 'DOZEN', 'SCORE'] },
    { name: 'Seaside', words: ['SAND', 'SEA', 'PIER', 'SHELL', 'WAVE', 'BOAT', 'CRAB', 'DECKCHAIR', 'ROCK', 'GULL', 'BEACH', 'SOUTHEND'] }
  ];
  // Level 1 = small grid, across only. Down joins at 2, diagonals at 3,
  // backwards (right to left and bottom to top) at 4, and every direction at 5.
  var WS_LEVELS = [null,
    { size: 6, count: 3, dirs: [[0, 1]] },
    { size: 7, count: 4, dirs: [[0, 1], [1, 0]] },
    { size: 8, count: 5, dirs: [[0, 1], [1, 0], [1, 1]] },
    { size: 8, count: 6, dirs: [[0, 1], [1, 0], [1, 1], [0, -1], [-1, 0]] },
    { size: 9, count: 7, dirs: [[0, 1], [1, 0], [1, 1], [0, -1], [-1, 0], [-1, -1], [-1, 1], [1, -1]] }
  ];
  var WS_MAX = 5;
  var FILLER = 'AABCDEEEFGHIILMNNOOPRRSSTTUWY';

  // Words nobody wants to find by accident in the spare letters
  var WS_AVOID = /TIT|ARSE|SHIT|CUNT|FUCK|PISS|TURD|WANK|COCK|DEAD|DIED|DYING/;
  function hasUnwanted(grid, size, placed) {
    var words = placed.map(function (p) { return p.word; }).join(' ');
    var steps = [[0, 1], [1, 0], [1, 1], [1, -1]];
    for (var r = 0; r < size; r++) for (var c = 0; c < size; c++) for (var d = 0; d < 4; d++) {
      // read each line once, from its edge
      var pr = r - steps[d][0], pc = c - steps[d][1];
      if (pr >= 0 && pc >= 0 && pc < size) continue;
      var line = '';
      for (var y = r, x = c; y < size && x >= 0 && x < size; y += steps[d][0], x += steps[d][1]) line += grid[y][x];
      var both = [line, line.split('').reverse().join('')];
      for (var b = 0; b < 2; b++) {
        var m = WS_AVOID.exec(both[b]);
        if (m && words.indexOf(m[0]) < 0) return true; // fine inside a listed word, such as COCKNEY
      }
    }
    return false;
  }

  function buildWordSearch(lv) {
    var L = WS_LEVELS[lv];
    for (var attempt = 0; attempt < 60; attempt++) {
      var theme = pick(WS_THEMES);
      var cand = shuffle(theme.words.filter(function (w) { return w.length <= L.size; }));
      var grid = [], r, c, i, k;
      for (r = 0; r < L.size; r++) { grid.push([]); for (c = 0; c < L.size; c++) grid[r].push(null); }
      var placed = [], order = shuffle(L.dirs.slice());
      for (i = 0; i < cand.length && placed.length < L.count; i++) {
        var w = cand[i], ok = false;
        for (var t = 0; t < 120 && !ok; t++) {
          // take the directions in turn, so each puzzle has a good mixture
          var d = t < 60 ? order[placed.length % order.length] : pick(L.dirs), span = w.length - 1;
          var r0 = randInt(d[0] < 0 ? span : 0, L.size - 1 - (d[0] > 0 ? span : 0));
          var c0 = randInt(d[1] < 0 ? span : 0, L.size - 1 - (d[1] > 0 ? span : 0));
          var fits = true;
          for (k = 0; k < w.length; k++) {
            var ch = grid[r0 + d[0] * k][c0 + d[1] * k];
            if (ch !== null && ch !== w.charAt(k)) { fits = false; break; }
          }
          if (fits) {
            for (k = 0; k < w.length; k++) grid[r0 + d[0] * k][c0 + d[1] * k] = w.charAt(k);
            placed.push({ word: w, r: r0, c: c0, dr: d[0], dc: d[1], found: false });
            ok = true;
          }
        }
      }
      if (placed.length === L.count) {
        for (r = 0; r < L.size; r++) for (c = 0; c < L.size; c++) {
          if (grid[r][c] === null) grid[r][c] = FILLER.charAt(randInt(0, FILLER.length - 1));
        }
        if (hasUnwanted(grid, L.size, placed)) continue;
        return { theme: theme.name, size: L.size, grid: grid, words: placed };
      }
    }
    return null;
  }

  function wordSearch() {
    var level = getLevel('words', 2, WS_MAX);
    // carry on with an unfinished puzzle if there is one
    var saved = store.get('ws_state', null);
    var ws = saved && saved.ws ? saved.ws : buildWordSearch(level);
    var c = screen('Word Search');
    var hints = saved ? saved.hints || 0 : 0, sel = null, foundCount = 0, hintWord = null, hintStep = 0;
    if (saved) { level = saved.level || level; ws.words.forEach(function (w) { if (w.found) foundCount++; }); }
    function saveState() { store.set('ws_state', { ws: ws, hints: hints, level: level }); }
    saveState();

    c.appendChild(el('div', { 'class': 'instruction', text: 'Swipe along a word, or tap its first and last letters.' }));
    var wrap = el('div', { 'class': 'ws-wrap' });
    var gridEl = el('div', { 'class': 'ws-grid' });
    var cells = [];
    for (var r = 0; r < ws.size; r++) {
      var rowEl = el('div', { 'class': 'ws-row' });
      cells.push([]);
      for (var col = 0; col < ws.size; col++) {
        var cell = el('div', { 'class': 'ws-cell', text: ws.grid[r][col], 'data-r': r, 'data-c': col });
        (function (rr, cc) { cell.addEventListener('click', function () { if (!justDragged) tap(rr, cc); }); })(r, col);
        cells[r].push(cell);
        rowEl.appendChild(cell);
      }
      gridEl.appendChild(rowEl);
    }
    var list = el('ul', { 'class': 'ws-list' });
    var listItems = ws.words.map(function (w) { var li = el('li', { text: w.word }); list.appendChild(li); return li; });
    var side = el('div', { 'class': 'ws-side' }, [
      el('div', { 'class': 'ws-theme', text: ws.theme }),
      list,
      el('button', { 'class': 'btn small', onclick: hint }, 'Help me')
    ]);
    wrap.appendChild(gridEl); wrap.appendChild(side);
    c.appendChild(wrap);

    function layout() {
      var portrait = isPortrait();
      wrap.className = 'ws-wrap' + (portrait ? ' portrait' : '');
      var availW = portrait ? window.innerWidth - 50 : window.innerWidth - 330;
      var availH = portrait ? window.innerHeight - 76 - 70 - 210 : window.innerHeight - 76 - 70 - 30;
      var cs = Math.floor(Math.min(availW, availH) / ws.size) - 2;
      cs = Math.max(34, Math.min(76, cs));
      for (var i = 0; i < ws.size; i++) for (var j = 0; j < ws.size; j++) {
        var s = cells[i][j].style;
        s.width = cs + 'px'; s.height = cs + 'px'; s.fontSize = Math.round(cs * 0.58) + 'px';
      }
    }
    layout();
    onResize = layout;
    // show words already found in a resumed puzzle
    ws.words.forEach(function (w, i) {
      if (!w.found) return;
      for (var k = 0; k < w.word.length; k++) addClass(cells[w.r + w.dr * k][w.c + w.dc * k], 'f' + (i % 6));
      addClass(listItems[i], 'found');
    });
    say('Word search. The theme is ' + ws.theme + '. Swipe along a word, or tap its first and last letters.');

    function clearSel() { if (sel) { removeClass(cells[sel.r][sel.c], 'sel'); sel = null; } }
    function clearHint() {
      for (var i = 0; i < ws.size; i++) for (var j = 0; j < ws.size; j++) removeClass(cells[i][j], 'hint');
    }
    function endOf(w) { return { r: w.r + w.dr * (w.word.length - 1), c: w.c + w.dc * (w.word.length - 1) }; }

    // The straight line of cells from a towards b. If b is a little off the
    // line, the nearest of the eight directions is used.
    function lineOf(a, b) {
      var dr = b.r - a.r, dc = b.c - a.c, far = Math.max(Math.abs(dr), Math.abs(dc)), out = [a];
      if (!far) return out;
      var turn = Math.round(Math.atan2(dr, dc) / (Math.PI / 4)) * (Math.PI / 4);
      var sr = Math.round(Math.sin(turn)), sc = Math.round(Math.cos(turn));
      for (var k = 1; k <= far; k++) {
        var y = a.r + sr * k, x = a.c + sc * k;
        if (y < 0 || x < 0 || y >= ws.size || x >= ws.size) break;
        out.push({ r: y, c: x });
      }
      return out;
    }
    // Index of the unfound word spelled by a line of cells, or -1. Either
    // direction counts, and so does a copy made by chance somewhere else.
    function wordOn(line) {
      if (line.length < 2) return -1;
      var text = line.map(function (p) { return ws.grid[p.r][p.c]; }).join('');
      var back = text.split('').reverse().join('');
      for (var i = 0; i < ws.words.length; i++) {
        var w = ws.words[i];
        if (w.found || (w.word !== text && w.word !== back)) continue;
        var from = w.word === text ? line[0] : line[line.length - 1];
        var to = w.word === text ? line[line.length - 1] : line[0], n = line.length - 1;
        w.r = from.r; w.c = from.c; w.dr = (to.r - from.r) / n; w.dc = (to.c - from.c) / n;
        return i;
      }
      return -1;
    }
    // A swipe may also run one letter too far at either end
    function wordSwiped(line) {
      var tries = [[0, 0], [0, 1], [1, 0], [1, 1]];
      for (var t = 0; t < 4; t++) {
        var hit = wordOn(line.slice(tries[t][0], line.length - tries[t][1]));
        if (hit > -1) return hit;
      }
      return -1;
    }

    function tap(r, c2) {
      if (!sel) { sel = { r: r, c: c2 }; addClass(cells[r][c2], 'sel'); return; }
      if (sel.r === r && sel.c === c2) { clearSel(); return; }
      var line = lineOf(sel, { r: r, c: c2 }), last = line[line.length - 1];
      var hit = last.r === r && last.c === c2 ? wordOn(line) : -1; // taps must be exact
      if (hit > -1) { found(ws.words[hit], hit); return; }
      // Not a word: quietly move the selection to the new letter (no error shown)
      clearSel();
      sel = { r: r, c: c2 }; addClass(cells[r][c2], 'sel');
    }

    /* ---- Swiping: drag a finger from the first letter to the last ----
     * Letters light up along the line as the finger moves, in any direction. */
    var drag = null, dragCells = [], justDragged = false;
    function cellAt(x, y) {
      var t = document.elementFromPoint(x, y);
      if (!t || !hasClass(t, 'ws-cell')) return null;
      return { r: +t.getAttribute('data-r'), c: +t.getAttribute('data-c') };
    }
    function paintDrag(to) {
      for (var i = 0; i < dragCells.length; i++) removeClass(dragCells[i], 'drag');
      dragCells = [];
      dragCells = lineOf(drag, to).map(function (p) { return cells[p.r][p.c]; });
      for (var k = 0; k < dragCells.length; k++) addClass(dragCells[k], 'drag');
    }
    // Follow just the finger that started the swipe, so a thumb resting
    // elsewhere on the screen doesn't interfere.
    function point(e, id) {
      if (!e.changedTouches) return { x: e.clientX, y: e.clientY, id: 'mouse' };
      for (var i = 0; i < e.changedTouches.length; i++) {
        var t = e.changedTouches[i];
        if (id === undefined || t.identifier === id) return { x: t.clientX, y: t.clientY, id: t.identifier };
      }
      return null;
    }
    function dragStart(e) {
      if (drag) return;
      var p = point(e), at = p && cellAt(p.x, p.y);
      if (!at) return;
      drag = at; drag.id = p.id; drag.last = at; drag.moved = false;
      paintDrag(at);
    }
    function dragMove(e) {
      if (!drag) return;
      var p = point(e, drag.id), at = p && cellAt(p.x, p.y);
      if (!at || (at.r === drag.last.r && at.c === drag.last.c)) return;
      drag.last = at; drag.moved = true;
      paintDrag(at);
    }
    function dragEnd(e) {
      if (!drag) return;
      if (e && e.changedTouches && !point(e, drag.id)) return; // a different finger lifted
      var start = drag, end = drag.last, moved = drag.moved;
      drag = null;
      for (var i = 0; i < dragCells.length; i++) removeClass(dragCells[i], 'drag');
      dragCells = [];
      if (!moved) return; // a plain tap: the click handler deals with it
      justDragged = true;
      setTimeout(function () { justDragged = false; }, 400);
      var hit = wordSwiped(lineOf(start, end));
      if (hit > -1) found(ws.words[hit], hit);
      // not a word: nothing happens, no error shown
    }
    gridEl.addEventListener('touchstart', dragStart);
    gridEl.addEventListener('touchmove', dragMove);
    gridEl.addEventListener('touchend', dragEnd);
    gridEl.addEventListener('touchcancel', dragEnd);
    gridEl.addEventListener('mousedown', dragStart);
    gridEl.addEventListener('mousemove', dragMove);
    document.addEventListener('mouseup', dragEnd);

    function found(w, i) {
      clearSel(); clearHint();
      w.found = true; foundCount++;
      if (hintWord === w) { hintWord = null; hintStep = 0; }
      for (var k = 0; k < w.word.length; k++) addClass(cells[w.r + w.dr * k][w.c + w.dc * k], 'f' + (i % 6));
      addClass(listItems[i], 'found');
      chime();
      logResult('words', true);
      saveState();
      if (foundCount === ws.words.length) {
        store.remove('ws_state');
        var next = hints === 0 ? level + 1 : (hints > ws.words.length ? level - 1 : level);
        setLevel('words', next, WS_MAX);
        later(function () { doneScreen(c, 'All found!', 'You found every word. ' + praise(), wordSearch); }, 1500);
        flash(praise());
      } else {
        var msg = praise();
        flash(msg);
        say(msg + ' ' + w.word.toLowerCase() + '.');
      }
    }

    function hint() {
      hints++; saveState();
      if (!hintWord || hintWord.found) {
        hintWord = null;
        for (var i = 0; i < ws.words.length; i++) if (!ws.words[i].found) { hintWord = ws.words[i]; break; }
        hintStep = 0;
      }
      if (!hintWord) return;
      clearHint();
      hintStep++;
      addClass(cells[hintWord.r][hintWord.c], 'hint');
      if (hintStep >= 2) { var e = endOf(hintWord); addClass(cells[e.r][e.c], 'hint'); }
      say(hintStep >= 2
        ? 'The word ' + hintWord.word.toLowerCase() + ' starts and ends at the glowing letters.'
        : 'Look for ' + hintWord.word.toLowerCase() + '. It starts at the glowing letter.');
    }
  }

  /* =====================================================================
   * QUIZ ENGINE – used by Finish the Saying and Market Sums.
   * A wrong answer just fades away and the right one glows, so every
   * question ends in success (errorless learning).
   * ===================================================================== */
  function quiz(cfg) {
    var level = getLevel(cfg.id, 1, cfg.maxLevel);
    var items = cfg.make(level);
    var idx = 0, firstTry = 0;
    var c = screen(cfg.title);

    function show() {
      c.innerHTML = '';
      var it = items[idx], missed = false, done = false;
      c.appendChild(el('div', { 'class': 'counter', text: (idx + 1) + ' of ' + items.length }));
      if (it.category) c.appendChild(el('div', { 'class': 'category', text: it.category }));
      var promptBox = el('div', { 'class': 'prompt' + (it.smaller ? ' smaller' : '') });
      it.render(promptBox);
      c.appendChild(promptBox);
      var choices = el('div', { 'class': 'choices' });
      var after = el('div', { 'class': 'after roomy' });
      var btns = [];
      shuffle(it.options.slice()).forEach(function (opt) {
        var b = el('button', { 'class': 'btn choice', text: opt });
        b.addEventListener('click', function () {
          if (done || b.disabled) return;
          if (opt === it.answer) {
            done = true;
            removeClass(b, 'nudge'); addClass(b, 'correct');
            btns.forEach(function (x) { if (x !== b) { x.disabled = true; addClass(x, 'faded'); } });
            if (!missed) firstTry++;
            logResult(cfg.id, !missed);
            chime();
            if (it.onCorrect) it.onCorrect(promptBox);
            var msg = missed ? "That's it!" : praise();
            after.appendChild(el('div', { 'class': 'praise', text: msg }));
            if (it.after) after.appendChild(el('div', { 'class': 'extra', text: it.after }));
            var spoken = msg + ' ' + (it.sayAfter || '');
            if (idx === items.length - 1) {
              // end of the set: wait for her to tap Finish
              addFinish(after, finish);
            } else {
              // move on by itself after a pause
              later(function () { idx++; show(); }, pauseFor(spoken));
            }
            say(spoken);
          } else {
            missed = true;
            sayWrong(wrongChoice(b, btns, byText(btns, it.answer)));
          }
        });
        btns.push(b);
        choices.appendChild(b);
      });
      c.appendChild(choices);
      c.appendChild(after);
      say(it.speak);
    }

    function finish() {
      var ratio = firstTry / items.length;
      if (ratio >= 0.85) setLevel(cfg.id, level + 1, cfg.maxLevel);
      else if (ratio < 0.6) setLevel(cfg.id, level - 1, cfg.maxLevel);
      doneScreen(c, cfg.doneTitle || 'All done!', cfg.doneSub || 'That was lovely.', cfg.again);
    }
    show();
  }

  /* =====================================================================
   * FINISH THE SAYING
   * ===================================================================== */
  var SAYINGS = [
    // Cockney rhyming slang
    { cat: 'Cockney rhyming slang', q: 'Apples and ___', a: 'pears', w: ['plums', 'oranges'], after: 'Apples and pears means stairs.' },
    { cat: 'Cockney rhyming slang', q: 'Dog and ___', a: 'bone', w: ['lead', 'cat'], after: 'Dog and bone means phone.' },
    { cat: 'Cockney rhyming slang', q: 'Trouble and ___', a: 'strife', w: ['bother', 'worry'], after: 'Trouble and strife means wife.' },
    { cat: 'Cockney rhyming slang', q: 'Plates of ___', a: 'meat', w: ['food', 'bread'], after: 'Plates of meat means feet.' },
    { cat: 'Cockney rhyming slang', q: "Have a butcher's ___", a: 'hook', w: ['knife', 'shop'], after: "A butcher's hook means a look." },
    { cat: 'Cockney rhyming slang', q: 'Use your loaf of ___', a: 'bread', w: ['cake', 'toast'], after: 'Loaf of bread means head.' },
    { cat: 'Cockney rhyming slang', q: 'Whistle and ___', a: 'flute', w: ['drum', 'horn'], after: 'Whistle and flute means suit.' },
    { cat: 'Cockney rhyming slang', q: 'A cup of Rosie ___', a: 'Lee', w: ['Ann', 'May'], after: 'Rosie Lee means tea.' },
    { cat: 'Cockney rhyming slang', q: 'Frog and ___', a: 'toad', w: ['pond', 'lily'], after: 'Frog and toad means road.' },
    { cat: 'Cockney rhyming slang', q: 'Telling pork ___', a: 'pies', w: ['chops', 'sausages'], after: 'Pork pies means lies.' },
    { cat: 'Cockney rhyming slang', q: 'Would you Adam and ___ it?', a: 'Eve', w: ['Steve', 'Joe'], after: 'Adam and Eve means believe.' },
    { cat: 'Cockney rhyming slang', q: 'A nice new Barnet ___', a: 'Fair', w: ['Road', 'Hill'], after: 'Barnet Fair means hair.' },
    { cat: 'Cockney rhyming slang', q: 'Get in the jam ___', a: 'jar', w: ['pot', 'tart'], after: 'Jam jar means car.' },
    // Old sayings
    { cat: 'Old saying', q: 'A stitch in time saves ___', a: 'nine', w: ['ten', 'two'] },
    { cat: 'Old saying', q: 'Every cloud has a silver ___', a: 'lining', w: ['spoon', 'coin'] },
    { cat: 'Old saying', q: 'The early bird catches the ___', a: 'worm', w: ['bus', 'fish'] },
    { cat: 'Old saying', q: 'Too many cooks spoil the ___', a: 'broth', w: ['cake', 'dinner'] },
    { cat: 'Old saying', q: 'An apple a day keeps the ___ away', a: 'doctor', w: ['rain', 'vicar'] },
    { cat: 'Old saying', q: "Don't count your chickens before they ___", a: 'hatch', w: ['lay', 'cluck'] },
    { cat: 'Old saying', q: 'Many hands make light ___', a: 'work', w: ['bulbs', 'meals'] },
    { cat: 'Old saying', q: "Where there's a will there's a ___", a: 'way', w: ['wish', 'will'] },
    { cat: 'Old saying', q: 'Better late than ___', a: 'never', w: ['early', 'sorry'] },
    { cat: 'Old saying', q: 'Look before you ___', a: 'leap', w: ['sleep', 'speak'] },
    { cat: 'Old saying', q: 'Absence makes the heart grow ___', a: 'fonder', w: ['colder', 'bigger'] },
    { cat: 'Old saying', q: 'Every dog has its ___', a: 'day', w: ['bone', 'bed'] },
    { cat: 'Old saying', q: "Rome wasn't built in a ___", a: 'day', w: ['week', 'year'] },
    { cat: 'Old saying', q: 'A watched pot never ___', a: 'boils', w: ['cools', 'spills'] },
    { cat: 'Old saying', q: 'Actions speak louder than ___', a: 'words', w: ['shouts', 'songs'] },
    { cat: 'Old saying', q: 'Birds of a feather flock ___', a: 'together', w: ['south', 'home'] },
    { cat: 'Old saying', q: "Don't put all your eggs in one ___", a: 'basket', w: ['pan', 'box'] },
    { cat: 'Old saying', q: "It's raining cats and ___", a: 'dogs', w: ['mice', 'birds'] },
    { cat: 'Old saying', q: 'Practice makes ___', a: 'perfect', w: ['tired', 'better'] },
    { cat: 'Old saying', q: 'There is no place like ___', a: 'home', w: ['London', 'Rome'] },
    { cat: 'Old saying', q: "Don't cry over spilt ___", a: 'milk', w: ['tea', 'water'] },
    { cat: 'Old saying', q: 'A penny for your ___', a: 'thoughts', w: ['troubles', 'dreams'] },
    // Song titles
    { cat: 'Frank Sinatra song', q: 'Fly Me to the ___', a: 'Moon', w: ['Stars', 'Sea'] },
    { cat: 'Frank Sinatra song', q: 'Strangers in the ___', a: 'Night', w: ['Rain', 'Park'] },
    { cat: 'Frank Sinatra song', q: 'New York, New ___', a: 'York', w: ['Jersey', 'Town'] },
    { cat: 'Frank Sinatra song', q: "I've Got You Under My ___", a: 'Skin', w: ['Hat', 'Wing'] },
    { cat: 'Frank Sinatra song', q: 'The Lady Is a ___', a: 'Tramp', w: ['Queen', 'Star'] },
    { cat: 'Frank Sinatra song', q: 'Come Fly with ___', a: 'Me', w: ['You', 'Us'] },
    { cat: 'Frank Sinatra song', q: 'Love and ___', a: 'Marriage', w: ['Kisses', 'Roses'] },
    { cat: 'Frank Sinatra song', q: 'Three Coins in the ___', a: 'Fountain', w: ['Pocket', 'Purse'] },
    { cat: 'Frank Sinatra song', q: "That's ___", a: 'Life', w: ['Love', 'Me'] },
    { cat: 'Frank Sinatra song', q: 'Something ___', a: 'Stupid', w: ['Special', 'Silly'] },
    { cat: 'Frank Sinatra song', q: 'Summer ___', a: 'Wind', w: ['Rain', 'Sun'] },
    { cat: 'Frank Sinatra song', q: 'Have Yourself a Merry Little ___', a: 'Christmas', w: ['Holiday', 'Party'] },
    { cat: 'Andrea Bocelli song', q: 'Time to Say ___', a: 'Goodbye', w: ['Hello', 'Goodnight'] },
    { cat: 'Andrea Bocelli song', q: 'Con te ___', a: 'partir\u00F2', w: ['amore', 'Roma'], after: "It means 'With you I will leave'." },
    { cat: 'Andrea Bocelli song', q: 'The ___', a: 'Prayer', w: ['Promise', 'Party'] }
  ];

  function sayings() {
    quiz({
      id: 'sayings', title: 'Finish the Saying', maxLevel: 2,
      doneTitle: 'All done!', doneSub: 'Eight sayings finished. Lovely work.',
      again: sayings,
      make: function (level) {
        var recent = store.get('recent_sayings', []);
        var pool = SAYINGS.map(function (s, i) { return i; }).filter(function (i) { return recent.indexOf(i) === -1; });
        if (pool.length < 8) { pool = SAYINGS.map(function (s, i) { return i; }); recent = []; }
        var chosen = shuffle(pool).slice(0, 8);
        store.set('recent_sayings', recent.concat(chosen).slice(-30));
        return chosen.map(function (i) {
          var s = SAYINGS[i];
          var parts = s.q.split('___');
          var full = parts[0] + s.a + (parts[1] || '');
          var wrong = level === 1 ? [pick(s.w)] : s.w.slice();
          var blank;
          return {
            category: s.cat,
            render: function (box) {
              blank = el('span', { 'class': 'blank', html: '&nbsp;' });
              box.appendChild(document.createTextNode(parts[0]));
              box.appendChild(blank);
              if (parts[1]) box.appendChild(document.createTextNode(parts[1]));
            },
            onCorrect: function () { blank.textContent = s.a; },
            options: [s.a].concat(wrong),
            answer: s.a,
            after: s.after,
            speak: parts[0].replace(/\s+$/, '') + '...',
            sayAfter: full + '. ' + (s.after || '')
          };
        });
      }
    });
  }

  /* =====================================================================
   * MARKET SUMS – everyday money sums from a market stall
   * ===================================================================== */
  var STALL = [
    ['a pint of milk', 50, 120], ['a loaf of bread', 80, 180], ['a cup of tea', 50, 150],
    ['a bag of chips', 150, 350], ['pie and mash', 250, 450], ['a bunch of flowers', 200, 600],
    ['a box of eggs', 120, 250], ['a pound of apples', 80, 200], ['a newspaper', 50, 180],
    ['an iced bun', 40, 120], ['a pot of jellied eels', 200, 400], ['a bag of sugar', 60, 140],
    ['a pound of tomatoes', 80, 200], ['a jar of jam', 100, 250]
  ];
  function money(p) {
    if (p < 100) return p + 'p';
    var pounds = Math.floor(p / 100), pence = p % 100;
    if (!pence) return '\u00A3' + pounds;
    return '\u00A3' + pounds + '.' + (pence < 10 ? '0' : '') + pence;
  }
  function spokenMoney(p) {
    if (p < 100) return p + ' pence';
    var pounds = Math.floor(p / 100), pence = p % 100;
    var s = pounds + (pounds === 1 ? ' pound' : ' pounds');
    return pence ? s + ' ' + pence : s;
  }
  function price(item, step) {
    var lo = Math.ceil(item[1] / step), hi = Math.floor(item[2] / step);
    return randInt(lo, hi) * step;
  }
  function distractors(ans, n, step) {
    var deltas = shuffle([step, -step, 2 * step, -2 * step, 100, -100, 50, -50]);
    var out = [];
    for (var i = 0; i < deltas.length && out.length < n; i++) {
      var v = ans + deltas[i];
      if (v > 0 && v !== ans && out.indexOf(v) === -1) out.push(v);
    }
    return out;
  }
  var NOTES = [[100, 'a pound coin'], [200, 'a two pound coin'], [500, 'a five pound note'], [1000, 'a ten pound note'], [2000, 'a twenty pound note']];

  /* Levels (it starts at 1 and adapts quietly):
   *  1  one item, change from a coin or note, prices in 10p steps, 2 answers to pick from
   *  2  as level 1, or two items added together, 3 answers
   *  3  5p steps, up to three items, 4 answers
   * The screen reads top to bottom in the order you'd think it through:
   * what you have, what you buy, then the question. */
  function makeMarketQuestion(level) {
    var step = level === 3 ? 5 : 10;
    var nWrong = level === 1 ? 1 : (level === 2 ? 2 : 3);
    var type = level === 1 ? 'change' : (level === 2 ? pick(['change', 'change', 'total']) : pick(['change', 'total', 'total3', 'change2']));
    var items = shuffle(STALL.slice()).slice(0, type === 'total3' ? 3 : (type === 'total' || type === 'change2' ? 2 : 1));
    var prices = items.map(function (it) { return price(it, step); });
    var sum = prices.reduce(function (a, b) { return a + b; }, 0);
    var ans, question, speak, note = null;
    var lines = items.map(function (it, i) { return [it[0].charAt(0).toUpperCase() + it[0].slice(1), money(prices[i])]; });
    var buying = items.map(function (it, i) { return it[0] + '. It costs ' + spokenMoney(prices[i]); }).join('. And ');
    if (type === 'total' || type === 'total3') {
      ans = sum;
      question = 'How much is that altogether?';
      speak = 'You buy ' + buying + '. How much is that altogether?';
    } else {
      for (var n = 0; n < NOTES.length; n++) if (NOTES[n][0] > sum) { note = NOTES[n]; break; }
      ans = note[0] - sum;
      question = 'How much change do you get back?';
      speak = 'You have ' + note[1] + '. You buy ' + buying + '. How much change do you get back?';
    }
    var opts = [ans].concat(distractors(ans, nWrong, step)).map(money);
    return {
      category: 'At the market',
      smaller: true,
      render: function (box) {
        if (note) {
          box.appendChild(el('div', { 'class': 'mk-step' }, [
            el('span', { 'class': 'mk-label', text: 'You have' }),
            el('span', { 'class': 'cash ' + (note[0] >= 500 ? 'note' : 'coin'), text: money(note[0]) })
          ]));
        }
        var r = el('div', { 'class': 'receipt' });
        lines.forEach(function (l) { r.appendChild(el('div', { 'class': 'line' }, [el('span', { text: l[0] }), el('span', { text: l[1] })])); });
        box.appendChild(el('div', { 'class': 'mk-step' }, [el('span', { 'class': 'mk-label', text: 'You buy' }), r]));
        box.appendChild(el('div', { 'class': 'mk-question', text: question }));
      },
      options: opts,
      answer: money(ans),
      after: 'The answer is ' + money(ans) + '.',
      speak: speak,
      sayAfter: 'The answer is ' + spokenMoney(ans) + '.'
    };
  }

  function market() {
    quiz({
      id: 'market', title: 'Market Sums', maxLevel: 3,
      doneTitle: 'All done!', doneSub: 'Six sums finished. Very good with numbers!',
      again: market,
      make: function (level) {
        var out = [];
        for (var i = 0; i < 6; i++) out.push(makeMarketQuestion(level));
        return out;
      }
    });
  }

  /* =====================================================================
   * NUMBER SQUARE – a gentle 4 x 4 sudoku
   * ===================================================================== */
  var SQ_MAX = 4;
  function makeSquare() {
    var base = [[1, 2, 3, 4], [3, 4, 1, 2], [2, 1, 4, 3], [4, 3, 2, 1]];
    var digits = shuffle([1, 2, 3, 4]);
    var rows = shuffle([shuffle([0, 1]), shuffle([2, 3])]); // shuffle bands and rows within bands
    var rowOrder = rows[0].concat(rows[1]);
    var cols = shuffle([shuffle([0, 1]), shuffle([2, 3])]);
    var colOrder = cols[0].concat(cols[1]);
    var transpose = Math.random() < 0.5;
    var sol = [];
    for (var r = 0; r < 4; r++) {
      sol.push([]);
      for (var c = 0; c < 4; c++) {
        var v = transpose ? base[colOrder[c]][rowOrder[r]] : base[rowOrder[r]][colOrder[c]];
        sol[r].push(digits[v - 1]);
      }
    }
    return sol;
  }

  function numberSquare() {
    var level = getLevel('square', 1, SQ_MAX);
    var blanksByLevel = [0, 4, 6, 8, 10];
    // carry on with an unfinished puzzle if there is one
    var saved = store.get('sq_state', null);
    var sol = saved ? saved.sol : makeSquare();
    var blanks = saved ? saved.blanks : shuffle([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]).slice(0, blanksByLevel[level]);
    if (saved) level = saved.level || level;
    var state = [], cells = [], selected = null, mistakes = saved ? saved.mistakes || 0 : 0, hints = saved ? saved.hints || 0 : 0, wrongHere = 0;
    function saveState() { store.set('sq_state', { sol: sol, blanks: blanks, state: state, mistakes: mistakes, hints: hints, level: level }); }
    var c = screen('Number Square');
    c.appendChild(el('div', { 'class': 'instruction', text: 'Every row, column and box needs 1, 2, 3 and 4.' }));

    var wrap = el('div', { 'class': 'sq-wrap' });
    var sq = el('div', { 'class': 'sq' });
    for (var r = 0; r < 4; r++) {
      var row = el('div', { 'class': 'sq-row' });
      state.push([]); cells.push([]);
      for (var col = 0; col < 4; col++) {
        var blank = blanks.indexOf(r * 4 + col) > -1;
        var have = blank ? (saved && saved.state ? saved.state[r][col] : 0) : sol[r][col];
        state[r].push(have);
        var cls = 'sq-cell ' + (blank ? (have ? 'filled' : 'empty') : 'given') + (col === 1 ? ' bR' : '') + (r === 1 ? ' bB' : '');
        var cell = el('div', { 'class': cls, text: have ? String(have) : '' });
        (function (rr, cc) { cell.addEventListener('click', function () { if (state[rr][cc] === 0) select(rr, cc); }); })(r, col);
        cells[r].push(cell);
        row.appendChild(cell);
      }
      sq.appendChild(row);
    }
    var pad = el('div', { 'class': 'row pad' });
    var padBtns = [];
    [1, 2, 3, 4].forEach(function (n) {
      var b = el('button', { 'class': 'btn', onclick: function () { place(n); } }, String(n));
      padBtns.push(b); pad.appendChild(b);
    });
    var msg = el('div', { 'class': 'after' });
    var side = el('div', { 'class': 'sq-side' }, [
      el('div', { 'class': 'instruction', text: 'Choose a number for the yellow square:' }),
      pad,
      el('button', { 'class': 'btn small', onclick: hint }, 'Help me'),
      msg
    ]);
    wrap.appendChild(sq); wrap.appendChild(side);
    c.appendChild(wrap);
    saveState();

    function layout() {
      var portrait = isPortrait();
      wrap.className = 'sq-wrap' + (portrait ? ' portrait' : '');
      var avail = portrait ? Math.min(window.innerWidth - 60, window.innerHeight - 76 - 80 - 300) : Math.min(window.innerHeight - 76 - 90, window.innerWidth - 500);
      var cs = Math.max(56, Math.min(110, Math.floor(avail / 4) - 2));
      for (var i = 0; i < 4; i++) for (var j = 0; j < 4; j++) {
        cells[i][j].style.width = cs + 'px'; cells[i][j].style.height = cs + 'px';
        cells[i][j].style.fontSize = Math.round(cs * 0.55) + 'px';
      }
    }
    layout();
    onResize = layout;

    function clearNudge() { padBtns.forEach(function (b) { removeClass(b, 'nudge'); }); }
    function select(r, c2) {
      if (selected) removeClass(cells[selected.r][selected.c], 'selected');
      selected = { r: r, c: c2 }; wrongHere = 0; clearNudge(); msg.innerHTML = '';
      addClass(cells[r][c2], 'selected');
    }
    function selectNext() {
      for (var i = 0; i < 4; i++) for (var j = 0; j < 4; j++) if (state[i][j] === 0) { select(i, j); return; }
      selected = null;
    }
    function place(n) {
      if (!selected) return;
      var r = selected.r, c2 = selected.c, cell = cells[r][c2];
      if (sol[r][c2] === n) {
        state[r][c2] = n;
        cell.textContent = String(n);
        cell.className = cell.className.replace('empty', 'filled');
        removeClass(cell, 'selected'); removeClass(cell, 'wrong');
        logResult('square', wrongHere === 0);
        chime();
        selected = null;
        saveState();
        if (isComplete()) {
          store.remove('sq_state');
          var next = (mistakes === 0 && hints === 0) ? level + 1 : (mistakes > 4 ? level - 1 : level);
          setLevel('square', next, SQ_MAX);
          flash(praise());
          later(function () { doneScreen(c, 'Finished!', 'Every row and column is complete. ' + praise(), numberSquare); }, 1400);
        } else {
          selectNext();
        }
      } else {
        mistakes++; wrongHere++; saveState();
        cell.textContent = String(n); addClass(cell, 'wrong');
        later(function () { if (state[r][c2] === 0) { cell.textContent = ''; removeClass(cell, 'wrong'); } }, 900);
        if (wrongHere >= 2) { nudgeAnswer(); say('Try the glowing number.'); }
        else say('Not that one. Have another think.');
      }
    }
    function nudgeAnswer() {
      clearNudge();
      if (selected) addClass(padBtns[sol[selected.r][selected.c] - 1], 'nudge');
    }
    function hint() {
      hints++;
      if (!selected) selectNext();
      if (!selected) return;
      nudgeAnswer();
      var r = selected.r, c2 = selected.c, have = [];
      for (var i = 0; i < 4; i++) { if (state[r][i]) have.push(state[r][i]); }
      say('This row already has ' + (have.length ? have.join(', ') : 'no numbers') + '. Try the glowing number.');
    }
    function isComplete() {
      for (var i = 0; i < 4; i++) for (var j = 0; j < 4; j++) if (state[i][j] === 0) return false;
      return true;
    }
    selectNext();
    say('Number square. Every row, column and box needs one, two, three and four.');
  }

  /* =====================================================================
   * WHO'S THIS? – family photos, spaced retrieval with errorless cues
   *   box 0: learn (name shown)   box 1: choose from 2   box 2: choose from 3
   *   box 3+: recall, then "Show me"
   * Each correct answer moves the person up a box and they come back less
   * often; a miss shows the answer straight away and moves them down.
   * ===================================================================== */
  var INTERVALS = [0, 0, 4 * 3600e3, 24 * 3600e3, 3 * 24 * 3600e3, 7 * 24 * 3600e3, 14 * 24 * 3600e3];
  function getPeople() { return store.get('people', []); }
  function savePeople(p) { return store.set('people', p); }
  function photoOf(id) { return store.get('photo_' + id, ''); }
  function describe(p) { return p.rel ? p.name + ', ' + p.rel : p.name; }

  function faces() {
    var people = getPeople();
    var c = screen("Who's This?");
    if (!people.length) {
      c.appendChild(el('div', { 'class': 'done-sub', text: 'There are no photos yet.' }));
      c.appendChild(el('div', { 'class': 'instruction', text: 'A helper can add family photos in Helper settings.' }));
      c.appendChild(el('button', { 'class': 'btn primary', onclick: function () { go(carer); } }, 'Add photos'));
      return;
    }
    var now = Date.now();
    var due = people.filter(function (p) { return (p.due || 0) <= now; })
      .sort(function (a, b) { return (a.box || 0) - (b.box || 0); });
    var chosen = due.slice(0, 6);
    if (chosen.length < 3) {
      shuffle(people.slice()).forEach(function (p) { if (chosen.length < Math.min(3, people.length) && chosen.indexOf(p) === -1) chosen.push(p); });
    }
    var queue = shuffle(chosen).map(function (p) { return { id: p.id, mode: null }; });
    var shown = 0;

    function person(id) { for (var i = 0; i < people.length; i++) if (people[i].id === id) return people[i]; return null; }
    function update(p, box) {
      p.box = Math.max(0, Math.min(INTERVALS.length - 1, box));
      p.due = Date.now() + INTERVALS[p.box];
      savePeople(people);
    }
    function requeue(id, mode) { queue.splice(Math.min(2, queue.length), 0, { id: id, mode: mode }); }
    function modeFor(p) {
      var b = p.box || 0;
      if (b === 0 || people.length < 2) return 'learn';
      if (b === 1) return 'choose2';
      if (b === 2) return 'choose3';
      return 'recall';
    }

    function frame(p) {
      c.innerHTML = '';
      var wrap = el('div', { 'class': 'face-wrap' + (isPortrait() ? ' portrait' : '') });
      var maxH = isPortrait() ? Math.round(window.innerHeight * 0.45) : window.innerHeight - 76 - 60;
      var maxW = isPortrait() ? window.innerWidth - 40 : Math.round(window.innerWidth * 0.5);
      var img = el('img', { 'class': 'photo', src: photoOf(p.id), alt: '', style: 'max-height:' + maxH + 'px;max-width:' + maxW + 'px' });
      var side = el('div', { 'class': 'face-side' });
      wrap.appendChild(img); wrap.appendChild(side);
      c.appendChild(wrap);
      return side;
    }
    // After each card: move on by itself after a pause, except at the end of
    // the set, where a Finish button waits for her.
    function moveOn(box, spoken, extra) {
      if (queue.length && shown < 10) later(card, pauseFor(spoken) + (extra || 0));
      else box.appendChild(el('button', { 'class': 'btn primary', onclick: card }, 'Finish'));
    }

    function card() {
      if (!queue.length || shown >= 10) {
        doneScreen(c, 'Lovely to see everyone.', null, faces);
        return;
      }
      shown++;
      var q = queue.shift(), p = person(q.id);
      if (!p) { card(); return; }
      var mode = q.mode || modeFor(p);
      if ((mode === 'choose2' || mode === 'choose3') && people.length < 2) mode = 'learn';
      var side = frame(p);

      if (mode === 'learn') {
        side.appendChild(el('div', { 'class': 'rel', text: 'This is' }));
        side.appendChild(el('div', { 'class': 'who', text: p.name }));
        if (p.rel) side.appendChild(el('div', { 'class': 'rel', text: p.rel }));
        var intro = 'This is ' + describe(p) + '.';
        if ((p.box || 0) === 0) update(p, 1);
        if (people.length >= 2) requeue(p.id, 'choose2');
        moveOn(side, intro, 2000); // a little longer to take the face in
        say(intro);
        return;
      }

      if (mode === 'recall') {
        side.appendChild(el('div', { 'class': 'who', text: 'Who is this?' }));
        var reveal = el('div');
        side.appendChild(reveal);
        var showBtn = el('button', {
          'class': 'btn primary', onclick: function () {
            showBtn.parentNode.removeChild(showBtn);
            reveal.appendChild(el('div', { 'class': 'who', text: p.name }));
            if (p.rel) reveal.appendChild(el('div', { 'class': 'rel', text: p.rel }));
            say('It is ' + describe(p) + '.');
            reveal.appendChild(el('div', { 'class': 'row' }, [
              el('button', { 'class': 'btn primary', onclick: function () { logResult('faces', true); update(p, (p.box || 0) + 1); chime(); card(); } }, 'I knew it!'),
              el('button', { 'class': 'btn', onclick: function () { logResult('faces', false); update(p, 2); requeue(p.id, 'choose2'); card(); } }, 'Remind me again')
            ]));
          }
        }, 'Show me');
        side.appendChild(showBtn);
        say('Who is this?');
        return;
      }

      // choose from 2 or 3 names
      var n = mode === 'choose3' ? 3 : 2;
      var others = shuffle(people.filter(function (o) { return o.id !== p.id && o.name !== p.name; })).slice(0, n - 1);
      var names = shuffle([p.name].concat(others.map(function (o) { return o.name; })));
      var missed = false, done = false, btns = [];
      side.appendChild(el('div', { 'class': 'who', text: 'Who is this?' }));
      var choices = el('div', { 'class': 'choices' });
      var after = el('div', { 'class': 'after' });
      names.forEach(function (nm) {
        var b = el('button', { 'class': 'btn choice', text: nm });
        b.addEventListener('click', function () {
          if (done || b.disabled) return;
          if (nm === p.name) {
            done = true; addClass(b, 'correct'); removeClass(b, 'nudge');
            btns.forEach(function (x) { if (x !== b) { x.disabled = true; addClass(x, 'faded'); } });
            logResult('faces', !missed);
            if (missed) { update(p, 0); requeue(p.id, 'choose2'); }
            else update(p, (p.box || 0) + 1);
            chime();
            var msg = missed ? "That's it!" : praise();
            after.appendChild(el('div', { 'class': 'praise', text: msg }));
            if (p.rel) after.appendChild(el('div', { 'class': 'extra', text: describe(p) }));
            var spoken = msg + ' That is ' + describe(p) + '.';
            moveOn(after, spoken);
            say(spoken);
          } else {
            missed = true;
            if (wrongChoice(b, btns, byText(btns, p.name))) say('Not quite. This is ' + p.name + '.');
            else sayWrong(false);
          }
        });
        btns.push(b); choices.appendChild(b);
      });
      side.appendChild(choices);
      side.appendChild(after);
      say('Who is this?');
    }
    card();
  }

  /* =====================================================================
   * BINGO – the tablet calls the numbers with the old rhymes; she daubs them.
   * The caller always waits for her to mark a number that is on her card,
   * so nothing can be missed. Numbers on her card come up a bit more often
   * than pure chance, so a game takes a couple of minutes, not twenty.
   * ===================================================================== */
  var BINGO_CALLS = {
    1: "Kelly's eye", 2: 'One little duck', 3: 'Cup of tea', 4: 'Knock at the door', 5: 'Man alive',
    6: 'Half a dozen', 7: 'Lucky seven', 8: 'Garden gate', 9: "Doctor's orders", 10: 'Cock and hen',
    11: 'Legs eleven', 12: 'One dozen', 13: 'Unlucky for some', 14: "Valentine's Day", 15: 'Young and keen',
    16: 'Sweet sixteen', 17: 'Dancing queen', 18: 'Coming of age', 19: 'Goodbye teens', 20: 'One score',
    21: 'Key of the door', 22: 'Two little ducks', 23: 'Thee and me', 24: 'Two dozen', 25: 'Duck and dive',
    26: 'Pick and mix', 27: 'Gateway to heaven', 28: 'In a state', 29: 'Rise and shine', 30: 'Dirty Gertie',
    31: 'Get up and run', 32: 'Buckle my shoe', 33: 'All the threes', 34: 'Ask for more', 35: 'Jump and jive',
    36: 'Three dozen', 37: 'More than eleven', 38: 'Christmas cake', 39: 'Steps', 40: 'Life begins at forty',
    41: 'Time for fun', 42: 'Winnie the Pooh', 43: 'Down on your knees', 44: 'Droopy drawers', 45: 'Halfway there',
    46: 'Up to tricks', 47: 'Four and seven', 48: 'Four dozen', 49: 'Four and nine', 50: 'Half a century',
    51: 'Tweak of the thumb', 52: 'Danny La Rue', 53: 'Stuck in the tree', 54: 'Clean the floor', 55: 'Snakes alive',
    56: 'Was she worth it', 57: 'Heinz varieties', 58: 'Make them wait', 59: 'Brighton line', 60: 'Five dozen',
    61: "Baker's bun", 62: 'Tickety-boo', 63: 'Tickle me', 64: 'Red raw', 65: 'Old age pension',
    66: 'Clickety click', 67: 'Stairway to heaven', 68: 'Saving grace', 69: 'Either way up', 70: 'Three score and ten',
    71: 'Bang on the drum', 72: 'Six dozen', 73: 'Queen bee', 74: 'Candy store', 75: 'Strive and strive',
    76: 'Trombones', 77: 'Sunset strip', 78: "Heaven's gate", 79: 'One more time', 80: 'Eight and blank',
    81: 'Stop and run', 82: 'Straight on through', 83: 'Time for tea', 84: 'Seven dozen', 85: 'Staying alive',
    86: 'Between the sticks', 87: 'Torquay in Devon', 88: 'Two fat ladies', 89: 'Nearly there', 90: 'Top of the shop'
  };
  var BINGO_LEVELS = [null, { n: 9, cols: 3, max: 30 }, { n: 12, cols: 4, max: 60 }, { n: 15, cols: 5, max: 90 }];
  var BINGO_MAX = 3;

  function bingo() {
    var level = getLevel('bingo', 1, BINGO_MAX), L = BINGO_LEVELS[level];
    var c = screen('Bingo');
    var all = [], i;
    for (i = 1; i <= L.max; i++) all.push(i);
    var cardNums = shuffle(all.slice()).slice(0, L.n).sort(function (a, b) { return a - b; });
    var called = [], daubed = {}, nudged = {}, btnFor = {};
    var waiting = null, scheduled = false, paused = false, left = L.n, nudges = 0;

    // first a line (a row or a column), then on to a full house
    var goal = el('div', { 'class': 'instruction bingo-goal', text: 'Tap your numbers when they are called. First, get a line, across or down.' });
    c.appendChild(goal);
    var lines = [], gotLine = false;
    var card = el('div', { 'class': 'bingo-card' }), row = null;
    cardNums.forEach(function (n, k) {
      if (k % L.cols === 0) { row = el('div', { 'class': 'bingo-row' }); card.appendChild(row); }
      var across = Math.floor(k / L.cols), down = L.n / L.cols + k % L.cols;   // rows first, then columns
      (lines[across] = lines[across] || []).push(n);
      (lines[down] = lines[down] || []).push(n);
      var b = el('button', { 'class': 'bingo-num', text: String(n), onclick: function () { daub(n, b); } });
      btnFor[n] = b; row.appendChild(b);
    });
    var ball = el('div', { 'class': 'bingo-ball' }, '');
    var callText = el('div', { 'class': 'bingo-call', text: 'Eyes down!' });
    var recent = el('div', { 'class': 'bingo-recent' });
    var pauseBtn = el('button', { 'class': 'btn small', onclick: togglePause }, 'Pause');
    var caller = el('div', { 'class': 'bingo-caller' }, [ball, callText, recent, pauseBtn]);
    var wrap = el('div', { 'class': 'bingo-wrap' + (isPortrait() ? ' portrait' : '') }, [card, caller]);
    c.appendChild(wrap);
    onResize = function () { wrap.className = 'bingo-wrap' + (isPortrait() ? ' portrait' : ''); };

    function draw() {
      var remaining = all.filter(function (n) { return called.indexOf(n) === -1; });
      var onCard = remaining.filter(function (n) { return cardNums.indexOf(n) > -1 && !daubed[n]; });
      return pick(onCard.length && Math.random() < 0.45 ? onCard : remaining);
    }
    function schedule(ms) { scheduled = true; later(callNext, ms); }
    function showRecent() {
      recent.innerHTML = '';
      called.slice(-6, -1).reverse().forEach(function (n) { recent.appendChild(el('span', { 'class': 'bingo-old', text: String(n) })); });
    }
    function callNext() {
      scheduled = false;
      if (paused || left === 0 || waiting !== null) return;
      var n = draw();
      called.push(n);
      ball.textContent = String(n);
      callText.textContent = BINGO_CALLS[n] || '';
      showRecent();
      var words = (BINGO_CALLS[n] ? BINGO_CALLS[n] + '. ' : '') + 'Number ' + n + '.';
      say(words);
      if (cardNums.indexOf(n) > -1) {
        waiting = n; // wait for her to mark it, however long it takes
        later(function () {
          if (waiting === n) { nudges++; nudged[n] = 1; addClass(btnFor[n], 'nudge'); say('Number ' + n + ' is on your card.'); }
        }, pauseFor(words) + 4000);
      } else {
        schedule(pauseFor(words) + 1200);
      }
    }
    function daub(n, b) {
      if (daubed[n]) return;
      if (called.indexOf(n) === -1) { say('Not yet. ' + n + " hasn't been called."); return; }
      daubed[n] = 1; left--;
      addClass(b, 'daubed'); removeClass(b, 'nudge');
      logResult('bingo', !nudged[n]);
      chime();
      if (waiting === n) waiting = null;
      if (left === 0) {
        var next = nudges === 0 ? level + 1 : (nudges > L.n / 2 ? level - 1 : level);
        setLevel('bingo', next, BINGO_MAX);
        say('House! A full card!');
        flash('House!');
        later(function () { doneScreen(c, 'House!', 'A full card. ' + praise(), bingo); }, 2200);
        return;
      }
      // one number can finish a row and a column together, so there may be two
      var made = gotLine ? [] : lines.filter(function (l) { return l.every(function (x) { return daubed[x]; }); });
      if (made.length) {
        var two = made.length > 1;
        gotLine = true;
        made.forEach(function (l) { l.forEach(function (x) { if (!/in-line/.test(btnFor[x].className)) addClass(btnFor[x], 'in-line'); }); });
        goal.textContent = (two ? 'You got two lines!' : 'You got a line!') + ' Now for a full house.';
        flash(two ? 'Two lines!' : 'Line!');
        var words = (two ? "Two lines at once! Well done." : "Line! Well done, you've got a line.") + " Now let's carry on for a full house.";
        say(words);
        // let the cheer finish before the next number, even if one was about to be called
        clearTimers(); scheduled = false;
        if (waiting === null) schedule(pauseFor(words) + 800);
        return;
      }
      flash(praise());
      if (!scheduled && waiting === null) schedule(2200);
    }
    function togglePause() {
      paused = !paused;
      pauseBtn.textContent = paused ? 'Carry on' : 'Pause';
      if (!paused && !scheduled && waiting === null) callNext();
    }
    say("Let's play bingo. Eyes down!");
    schedule(3500);
  }

  /* =====================================================================
   * FINISH THE SONG – her own music, added by a helper.
   * A short clip plays; she picks the song's name. When she gets it, the song
   * carries on for a sing-along, then fades and the next one starts.
   * Music is stored on this tablet only (in the browser's own database).
   * ===================================================================== */

  // --- a small wrapper round IndexedDB, where the music files live ---
  var musicDb = null;
  function openMusicDb(cb) {
    if (musicDb) { cb(musicDb); return; }
    if (!window.indexedDB) { cb(null); return; }
    try {
      var req = window.indexedDB.open('pastimes-music', 1);
      req.onupgradeneeded = function () { req.result.createObjectStore('songs'); };
      req.onsuccess = function () { musicDb = req.result; cb(musicDb); };
      req.onerror = function () { cb(null); };
    } catch (e) { cb(null); }
  }
  function songPut(id, rec, cb) {
    openMusicDb(function (db) {
      if (!db) { cb(false); return; }
      try {
        var tx = db.transaction('songs', 'readwrite');
        tx.objectStore('songs').put(rec, id);
        tx.oncomplete = function () { cb(true); };
        tx.onerror = tx.onabort = function () { cb(false); };
      } catch (e) { cb(false); }
    });
  }
  function songGet(id, cb) {
    openMusicDb(function (db) {
      if (!db) { cb(null); return; }
      try {
        var r = db.transaction('songs', 'readonly').objectStore('songs').get(id);
        r.onsuccess = function () { cb(r.result || null); };
        r.onerror = function () { cb(null); };
      } catch (e) { cb(null); }
    });
  }
  function songDelete(id) {
    openMusicDb(function (db) { if (db) try { db.transaction('songs', 'readwrite').objectStore('songs')['delete'](id); } catch (e) {} });
  }
  function songList() { return store.get('songs', []); }

  // --- one audio player, reused, so old tablets allow it to play ---
  var player = null, playerUrl = null, clipTimer = null, fadeTimer = null;
  function getPlayer() {
    if (!player) { player = document.createElement('audio'); player.preload = 'auto'; }
    applyBoost();
    return player;
  }
  /* Louder music: the sound is amplified, then a limiter (compressor) holds down
   * the peaks so it doesn't crackle. Only wired up if a helper chooses it, so
   * "Normal" always plays in the plain, safest way. */
  var boostGain = null, boostMeter = null;
  function applyBoost() {
    var b = settings().boost;
    if (boostGain) { boostGain.gain.value = b; getActx(); return; }
    if (b <= 1) return;
    var ctx = getActx();
    if (!ctx || !ctx.createMediaElementSource) return;
    try {
      var src = ctx.createMediaElementSource(player), lim = ctx.createDynamicsCompressor();
      var gain = ctx.createGain ? ctx.createGain() : ctx.createGainNode();
      gain.gain.value = b;
      lim.threshold.value = -12; lim.knee.value = 6; lim.ratio.value = 12;
      boostMeter = ctx.createAnalyser();
      src.connect(gain); gain.connect(lim); lim.connect(boostMeter); boostMeter.connect(ctx.destination);
      boostGain = gain;
    } catch (e) {}
  }
  // Forget the player so the next tap builds a fresh one with the new loudness.
  function resetPlayer() { stopMusic(); player = null; boostGain = null; boostMeter = null; }
  // Is sound really coming through the booster? (Some old browsers go silent.)
  function boostHeard() {
    if (!boostMeter) return false;
    var d = new Uint8Array(boostMeter.fftSize);
    boostMeter.getByteTimeDomainData(d);
    for (var i = 0; i < d.length; i++) if (Math.abs(d[i] - 128) > 1) return true;
    return false;
  }
  function silentWav() {
    var b = [82, 73, 70, 70, 38, 0, 0, 0, 87, 65, 86, 69, 102, 109, 116, 32, 16, 0, 0, 0, 1, 0, 1, 0, 64, 31, 0, 0, 64, 31, 0, 0, 1, 0, 8, 0, 100, 97, 116, 97, 2, 0, 0, 0, 128, 128];
    var s = '';
    for (var i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
    return 'data:audio/wav;base64,' + btoa(s);
  }
  // Older Android browsers only let sound play after a tap, so the player is
  // "woken up" with a silent sound on the first tap anywhere.
  function unlockPlayer() {
    var p = getPlayer();
    if (p.unlocked) return;
    p.unlocked = true;
    try { p.src = silentWav(); var pr = p.play(); if (pr && pr.then) pr.then(null, function () {}); } catch (e) {}
  }
  function stopMusic() {
    clearTimeout(clipTimer); clearInterval(fadeTimer);
    if (player) { try { player.pause(); player.volume = 1; } catch (e) {} }
  }
  function fadeOut(cb) {
    clearInterval(fadeTimer);
    var p = getPlayer();
    fadeTimer = setInterval(function () {
      var v = Math.max(0, p.volume - 0.08);
      try { p.volume = v; } catch (e) {}
      if (v <= 0) { clearInterval(fadeTimer); try { p.pause(); p.volume = 1; } catch (e) {} if (cb) cb(); }
    }, 120);
  }
  function setVolume(v) { try { getPlayer().volume = v; } catch (e) {} }
  // Play a song from `from` seconds; stop (with a fade) after `seconds`, if given.
  function playSong(meta, from, seconds, cb) {
    songGet(meta.id, function (rec) {
      if (!rec || !rec.data) { if (cb) cb(false); return; }
      var p = getPlayer();
      stopMusic();
      if (playerUrl) { try { URL.revokeObjectURL(playerUrl); } catch (e) {} }
      playerUrl = URL.createObjectURL(new Blob([rec.data], { type: rec.type || 'audio/mpeg' }));
      p.src = playerUrl;
      p.volume = 1;
      function start() {
        try { p.currentTime = from || 0; } catch (e) {}
        try { var pr = p.play(); if (pr && pr.then) pr.then(null, function () {}); } catch (e) {}
      }
      if (p.readyState >= 1) start();
      else {
        var onMeta = function () { p.removeEventListener('loadedmetadata', onMeta); start(); };
        p.addEventListener('loadedmetadata', onMeta);
      }
      if (seconds) clipTimer = setTimeout(function () { fadeOut(); }, seconds * 1000);
      if (cb) cb(true);
    });
  }
  function keepPlaying(seconds, cb) {
    clearTimeout(clipTimer); clearInterval(fadeTimer);
    var p = getPlayer();
    setVolume(1);
    try { var pr = p.play(); if (pr && pr.then) pr.then(null, function () {}); } catch (e) {}
    clipTimer = setTimeout(function () { fadeOut(cb); }, seconds * 1000);
  }

  // Play a file that hasn't been saved yet (to check it in Helper).
  function previewFile(file, from, seconds) {
    var p = getPlayer();
    stopMusic();
    if (playerUrl) { try { URL.revokeObjectURL(playerUrl); } catch (e) {} }
    playerUrl = URL.createObjectURL(file);
    p.src = playerUrl; p.volume = 1;
    function start() {
      try { p.currentTime = from || 0; } catch (e) {}
      try { var pr = p.play(); if (pr && pr.then) pr.then(null, function () {}); } catch (e) {}
    }
    if (p.readyState >= 1) start();
    else { var onMeta = function () { p.removeEventListener('loadedmetadata', onMeta); start(); }; p.addEventListener('loadedmetadata', onMeta); }
    clipTimer = setTimeout(function () { fadeOut(); }, (seconds || 10) * 1000);
  }

  /* --- Working out a song's name and singer ---
   * Most music files carry their own names inside them ("tags"). These are read
   * first; if a file has none, the name is guessed from the file name. */
  function strip(s) { return String(s || '').replace(/^\s+|\s+$/g, ''); }
  // "Fly Me To The Moon (2008 Remastered)" -> "Fly Me To The Moon"
  function tidyTitle(t) {
    return strip(String(t || '')
      .replace(/\s*[\(\[][^\)\]]*(remaster|live|version|edit|mono|stereo|feat|bonus|mix|take|demo)[^\)\]]*[\)\]]/ig, '')
      .replace(/\s+-\s+(\d{4}\s+)?(remaster|live|mono|stereo|single|radio edit|album version).*$/i, '')
      .replace(/\s+/g, ' '));
  }
  // "03 - Frank Sinatra - Fly Me To The Moon.mp3" -> title and singer
  function guessFromName(name, singers) {
    var base = strip(name.replace(/\.[^.]+$/, '').replace(/_+/g, ' ').replace(/^(\d{1,2}[-.])?\d{1,3}\s*[-.)]?\s+/, ''));
    var parts = base.split(/\s+-\s+/);
    if (parts.length < 2) return { title: base, singer: '' };
    var first = strip(parts[0]), rest = strip(parts.slice(1).join(' - '));
    var lower = function (x) { return x.toLowerCase(); };
    for (var i = 0; i < singers.length; i++) {
      if (lower(singers[i]) === lower(rest)) return { title: first, singer: singers[i] };
      if (lower(singers[i]) === lower(first)) return { title: rest, singer: singers[i] };
    }
    return { title: rest, singer: first };   // the usual order is "Singer - Title"
  }
  function bytesToStr(b, start, end, enc) {
    var s = '', i, code, le = true;
    if (enc === 1 || enc === 2) {              // UTF-16
      le = enc === 1;
      if (enc === 1 && b[start] === 0xFE && b[start + 1] === 0xFF) { le = false; start += 2; }
      else if (enc === 1 && b[start] === 0xFF && b[start + 1] === 0xFE) start += 2;
      for (i = start; i + 1 < end; i += 2) {
        code = le ? (b[i] | (b[i + 1] << 8)) : ((b[i] << 8) | b[i + 1]);
        if (!code) break;
        s += String.fromCharCode(code);
      }
      return s;
    }
    for (i = start; i < end && b[i]; i++) s += String.fromCharCode(b[i]);
    if (enc === 3) { try { s = decodeURIComponent(escape(s)); } catch (e) {} }   // UTF-8
    return s;
  }
  function parseId3v2(b, out) {
    if (b[0] !== 73 || b[1] !== 68 || b[2] !== 51) return;   // starts with "ID3"
    var ver = b[3], flags = b[5];
    var end = Math.min(b.length, 10 + ((b[6] << 21) | (b[7] << 14) | (b[8] << 7) | b[9]));
    var p = 10;
    if (flags & 0x40) p += ver === 4 ? ((b[10] << 21) | (b[11] << 14) | (b[12] << 7) | b[13]) : (((b[10] << 24) | (b[11] << 16) | (b[12] << 8) | b[13]) + 4);
    var idLen = ver === 2 ? 3 : 4, hdr = ver === 2 ? 6 : 10;
    var want = ver === 2 ? { TT2: 'title', TP1: 'singer', TP2: 'band' } : { TIT2: 'title', TPE1: 'singer', TPE2: 'band' };
    while (p + hdr < end) {
      var id = '';
      for (var i = 0; i < idLen; i++) id += String.fromCharCode(b[p + i]);
      if (!/^[A-Z0-9]+$/.test(id)) break;
      var size;
      if (ver === 2) size = (b[p + 3] << 16) | (b[p + 4] << 8) | b[p + 5];
      else if (ver === 4) size = (b[p + 4] << 21) | (b[p + 5] << 14) | (b[p + 6] << 7) | b[p + 7];
      else size = ((b[p + 4] << 24) | (b[p + 5] << 16) | (b[p + 6] << 8) | b[p + 7]) >>> 0;
      var d = p + hdr;
      if (size <= 0 || d + size > end) break;
      if (want[id] && !out[want[id]]) out[want[id]] = strip(bytesToStr(b, d + 1, d + size, b[d]));
      p = d + size;
    }
    if (!out.singer && out.band) out.singer = out.band;
  }
  function readTags(file, cb) {
    var out = {};
    var slice = file.slice || file.webkitSlice;
    function read(blob, done) {
      var fr = new FileReader();
      fr.onload = function () { done(new Uint8Array(fr.result)); };
      fr.onerror = function () { done(null); };
      fr.readAsArrayBuffer(blob);
    }
    if (!slice) { cb(out); return; }
    read(slice.call(file, 0, 256 * 1024), function (b) {
      try { if (b) parseId3v2(b, out); } catch (e) {}
      if (out.title) { cb(out); return; }
      // older files keep a short tag in the last 128 bytes instead
      read(slice.call(file, Math.max(0, file.size - 128), file.size), function (t) {
        try {
          if (t && t.length === 128 && t[0] === 84 && t[1] === 65 && t[2] === 71) {
            out.title = strip(bytesToStr(t, 3, 33, 0));
            out.singer = out.singer || strip(bytesToStr(t, 33, 63, 0));
          }
        } catch (e) {}
        cb(out);
      });
    });
  }

  /* Finish the Song. Each song is one of three kinds of round:
   *   title  - listen, then pick the song's name
   *   singer - listen, then pick who is singing
   *   recall - listen, say the name out loud, then see if you were right
   * Every round ends with a sing-along. Once a session, a song ends with a
   * question to chat about, with no right answer. */
  var SONG_CHATS = [
    'Did you ever dance to this one?',
    'Who do you think of when you hear this song?',
    'Where were you when you first heard it, do you think?',
    'Was this played on the radio at home?',
    'Is this one for dancing, or for listening?',
    'Did you ever sing this one at a party?'
  ];
  function music() {
    var list = songList();
    var c = screen('Finish the Song');
    if (!list.length) {
      c.appendChild(el('div', { 'class': 'done-sub', text: 'There is no music yet.' }));
      c.appendChild(el('div', { 'class': 'instruction', text: 'A helper can add her favourite songs in Helper settings.' }));
      c.appendChild(el('button', { 'class': 'btn primary', onclick: function () { go(carer); } }, 'Add music'));
      return;
    }
    var level = getLevel('music', 1, 2);
    var order = shuffle(list.slice()).slice(0, Math.min(5, list.length));
    var idx = 0, firstTry = 0;
    var titles = [], singers = [];
    list.forEach(function (s) {
      if (titles.indexOf(s.title) === -1) titles.push(s.title);
      if (s.singer && singers.indexOf(s.singer) === -1) singers.push(s.singer);
    });

    // choose the kind of round for each song: start easy, always include one "say it"
    var kinds = order.map(function (s, i) {
      if (i === 0 || titles.length < 2) return 'title';
      var r = Math.random();
      if (r < (level === 1 ? 0.2 : 0.35)) return 'recall';
      if (s.singer && singers.length > 1 && r < 0.6) return 'singer';
      return 'title';
    });
    if (order.length >= 3 && kinds.indexOf('recall') === -1) kinds[order.length - 1] = 'recall';
    var chatAt = order.length >= 3 ? 1 + Math.floor(Math.random() * (order.length - 1)) : -1;

    function show() {
      c.innerHTML = '';
      var s = order[idx], kind = kinds[idx], missed = false, done = false, keep = false, last = idx === order.length - 1;
      c.appendChild(el('div', { 'class': 'counter', text: (idx + 1) + ' of ' + order.length }));
      var note = el('div', { 'class': 'music-note playing', html: NOTE_SVG });
      c.appendChild(note);
      var after = el('div', { 'class': 'after' });
      var byline = s.title + (s.singer ? ', by ' + s.singer : '');

      function nextSong() { stopMusic(); if (last) finish(); else { idx++; show(); } }
      function nextButton() {
        return el('button', { 'class': 'btn primary', onclick: nextSong }, last ? 'Finish' : 'Next song');
      }
      // after the sing-along: a chat question, the Finish button, or straight on
      function finishSong() {
        removeClass(note, 'playing');
        after.innerHTML = '';
        if (idx === chatAt) {
          if (qbox) qbox.style.display = 'none';
          var q = SONG_CHATS[Math.floor(Math.random() * SONG_CHATS.length)];
          after.appendChild(el('div', { 'class': 'extra', text: byline }));
          after.appendChild(el('div', { 'class': 'chat-q', text: q }));
          after.appendChild(el('div', { 'class': 'extra small', text: "Have a chat, then carry on when you're ready." }));
          after.appendChild(nextButton());
          say(q);
        } else if (last) after.appendChild(nextButton());
        else later(nextSong, 1500);
      }
      // the voice says the name over quiet music, then the music plays on
      function singAlong(lines, spoken) {
        after.innerHTML = '';
        if (again) again.style.display = 'none';
        lines.forEach(function (x) { after.appendChild(el('div', { 'class': x[0], text: x[1] })); });
        var more = el('button', { 'class': 'btn small' }, 'Keep it playing');
        more.addEventListener('click', function () {
          keep = true;
          // let the whole song play; the helper or Mum moves on when ready
          clearTimeout(clipTimer); clearInterval(fadeTimer); setVolume(1);
          more.parentNode.replaceChild(nextButton(), more);
        });
        after.appendChild(el('div', { 'class': 'after-btns' }, more));
        setVolume(0.2 / settings().boost); // quiet under the voice, however loud the music is set
        say(spoken);
        later(function () { if (keep || order[idx] !== s) return; addClass(note, 'playing'); keepPlaying(30, finishSong); }, pauseFor(spoken) - 1000);
      }

      if (titles.length < 2) {
        // only one song added: just a sing-along
        c.appendChild(el('div', { 'class': 'prompt smaller', text: s.title }));
        if (s.singer) c.appendChild(el('div', { 'class': 'extra', text: s.singer }));
        c.appendChild(after);
        say('Sing along! This is ' + byline + '.');
        later(function () {
          playSong(s, s.start || 0, 0, function (ok) {
            if (ok) clipTimer = setTimeout(function () { fadeOut(finishSong); }, 45000);
            else finishSong();
          });
        }, 3500);
        return;
      }

      var ask = { title: 'Listen\u2026 what is this song called?', singer: 'Listen\u2026 who is singing?', recall: 'Listen\u2026 can you name this song?' }[kind];
      var qbox = el('div', { 'class': 'qbox' });
      c.appendChild(qbox);
      qbox.appendChild(el('div', { 'class': 'prompt smaller', text: ask }));

      if (kind === 'recall') {
        var hint = el('div', { 'class': 'instruction', text: 'Say it out loud, then tap the button.' });
        qbox.appendChild(hint);
        var reveal = el('div', { 'class': 'reveal' });
        reveal.appendChild(el('button', {
          'class': 'btn primary choice song', onclick: function () {
            reveal.innerHTML = ''; hint.style.display = 'none';
            reveal.appendChild(el('div', { 'class': 'prompt', text: s.title }));
            if (s.singer) reveal.appendChild(el('div', { 'class': 'extra', text: s.singer }));
            var r = el('div', { 'class': 'choices' });
            function answer(knew) {
              if (done) return; done = true;
              if (knew) firstTry++;
              logResult('music', knew);
              r.parentNode.removeChild(r);
              var msg = knew ? praise() : "That's the one.";
              singAlong([['praise', msg], ['extra', 'Sing along!']], msg + ' ' + byline + '. Sing along!');
            }
            r.appendChild(el('button', { 'class': 'btn choice', onclick: function () { answer(true); } }, 'I knew it!'));
            r.appendChild(el('button', { 'class': 'btn choice', onclick: function () { answer(false); } }, 'Ah, of course'));
            reveal.appendChild(r);
            say('It is ' + byline + '. Did you know it?');
          }
        }, 'Show me the name'));
        qbox.appendChild(reveal);
      } else {
        var right = kind === 'singer' ? s.singer : s.title;
        var pool = kind === 'singer' ? singers : titles;
        var nWrong = Math.min(level === 1 ? 1 : 2, pool.length - 1);
        var options = [right].concat(shuffle(pool.filter(function (t) { return t !== right; })).slice(0, nWrong));
        var choices = el('div', { 'class': 'choices' }), btns = [];
        shuffle(options).forEach(function (opt) {
          var b = el('button', { 'class': 'btn choice song', text: opt });
          b.addEventListener('click', function () {
            if (done || b.disabled) return;
            if (opt === right) {
              done = true;
              addClass(b, 'correct'); removeClass(b, 'nudge');
              btns.forEach(function (x) { if (x !== b) { x.disabled = true; addClass(x, 'faded'); } });
              if (!missed) firstTry++;
              logResult('music', !missed);
              var msg = missed ? "That's it!" : praise();
              var lines = [['praise', msg]];
              if (kind === 'singer') lines.push(['extra', s.singer + ', singing ' + s.title]);
              else if (s.singer) lines.push(['extra', byline]);
              lines.push(['extra', 'Sing along!']);
              singAlong(lines, msg + ' ' + (kind === 'singer' ? s.singer + ', singing ' + s.title : byline) + '. Sing along!');
            } else {
              missed = true;
              wrongChoice(b, btns, byText(btns, right)); // no voice, so the song isn't talked over
            }
          });
          btns.push(b); choices.appendChild(b);
        });
        qbox.appendChild(choices);
      }
      var again = el('button', {
        'class': 'btn small', onclick: function () { if (!done) { addClass(note, 'playing'); playSong(s, s.start || 0, 20); } }
      }, 'Play it again');
      qbox.appendChild(again);
      c.appendChild(after);
      playSong(s, s.start || 0, 20, function (ok) {
        if (!ok) after.appendChild(el('div', { 'class': 'extra', text: 'Sorry, this song could not be played.' }));
      });
    }
    function finish() {
      stopMusic();
      var ratio = firstTry / order.length;
      if (ratio >= 0.8) setLevel('music', level + 1, 2);
      else if (ratio < 0.5) setLevel('music', level - 1, 2);
      doneScreen(c, 'Lovely singing!', 'That was ' + order.length + ' songs.', music);
    }
    show();
  }

  /* =====================================================================
   * PICTURE GAMES (the photos themselves are in pics.js)
   * ===================================================================== */
  var PICS = window.PASTIMES_PICS || [];
  // what the others have in common, and the label on a sorting button
  var PIC_GROUPS = {
    fruit: { all: 'fruit', label: 'Fruit' },
    animals: { all: 'animals', label: 'Animals' },
    flowers: { all: 'flowers', label: 'Flowers' },
    kitchen: { all: 'things from the kitchen', label: 'Kitchen' },
    travel: { all: 'ways to get about', label: 'Getting about' },
    music: { all: 'musical instruments', label: 'Music' }
  };
  // pairs that could fairly be argued about are never mixed
  var PIC_CLASH = { fruit: 'kitchen', kitchen: 'fruit', flowers: 'fruit' };
  function picsIn(game, group) { return longestUnseen(game, PICS.filter(function (p) { return p.g === group; })); }
  /* Pictures take turns: the ones not seen for longest come up first, so nothing
   * repeats until the rest have had a go. Each game keeps its own turns. */
  function longestUnseen(game, list) {
    var seen = store.get('seen_' + game, {});
    return shuffle(list.slice()).sort(function (a, b) { return (seen[a.file] || 0) - (seen[b.file] || 0); });
  }
  function markSeen(game, pics) {
    var seen = store.get('seen_' + game, {});
    pics.forEach(function (p) { if (p.file) seen[p.file] = Date.now(); });
    store.set('seen_' + game, seen);
  }
  function pickGroups(n) {
    var out = [];
    shuffle(Object.keys(PIC_GROUPS)).forEach(function (g) {
      var clash = out.some(function (o) { return PIC_CLASH[o] === g || PIC_CLASH[g] === o; });
      if (out.length < n && !clash) out.push(g);
    });
    return out;
  }
  function picture(p, cls) { return el('img', { src: p.s, alt: p.n, 'class': cls || 'pic' }); }

  function pictureMenu() {
    var c = screen('Picture Games');
    var t = gameTiles(PICTURE_GAMES);
    addClass(t, 'big');
    c.appendChild(t);
  }

  /* Shared by the three games with an answer. setup() fills in one question and
   * calls round.right(words) or round.wrong(). Nothing can be lost: a wrong
   * choice fades and the right one glows. */
  function pictureRounds(cfg) {
    var c = screen(cfg.title), level = getLevel(cfg.id, 1, cfg.max), n = 0, firstTry = 0;
    function show() {
      c.innerHTML = '';
      var missed = false, over = false, last = n === cfg.total - 1;
      c.appendChild(el('div', { 'class': 'counter', text: (n + 1) + ' of ' + cfg.total }));
      var area = el('div', { 'class': 'pic-area' }), after = el('div', { 'class': 'after roomy' });
      c.appendChild(area); c.appendChild(after);
      cfg.setup(area, level, {
        n: n,
        over: function () { return over; },
        wrong: function () { missed = true; },
        right: function (words) {
          if (over) return;
          over = true;
          if (!missed) firstTry++;
          logResult(cfg.id, !missed);
          var msg = missed ? "That's it!" : praise();
          after.appendChild(el('div', { 'class': 'praise', text: msg }));
          after.appendChild(el('div', { 'class': 'extra', text: words }));
          chime(); say(msg + ' ' + words);
          if (last) addFinish(after, finish);
          else later(function () { n++; show(); }, pauseFor(msg + ' ' + words));
        }
      });
    }
    function finish() {
      var r = firstTry / cfg.total;
      if (r >= 0.85) setLevel(cfg.id, level + 1, cfg.max);
      else if (r < 0.6) setLevel(cfg.id, level - 1, cfg.max);
      doneScreen(c, 'Well done!', cfg.done, cfg.screen);
    }
    show();
  }

  /* ---- Missing Piece: a two-piece jigsaw ----
   * Level 1: two pieces, different pictures, same join.
   * Level 2: three pieces, each with its own picture and its own join.
   * Level 3: picture AND join both matter. One wrong piece has the right picture
   * but doesn't fit; the other fits but has the wrong picture. The missing half
   * may be on either side. */
  var JW = 440, JH = 330, JX = 62;   // JX: the furthest a join reaches past the middle
  var JOINS = ['round', 'square', 'point', 'double', 'wave'];
  // a join: its kind, which way it pokes out, and how far down it sits
  function makeJoin(kind) { return { kind: kind, d: Math.random() < 0.5 ? 1 : -1, y: pick([0.36, 0.5, 0.64]) }; }
  function drawJoin(ctx, j) {
    var m = JW / 2, y = JH * j.y, d = j.d;
    function knob(cy, r) {
      ctx.lineTo(m, cy - 0.8 * r);
      if (d > 0) ctx.arc(m + 0.6 * r, cy, r, -2.2143, 2.2143, false);
      else ctx.arc(m - 0.6 * r, cy, r, -0.9273, 0.9273, true);
    }
    if (j.kind === 'round') knob(y, 36);
    else if (j.kind === 'double') { knob(JH * 0.27, 27); knob(JH * 0.73, 27); }
    else if (j.kind === 'square') { ctx.lineTo(m, y - 32); ctx.lineTo(m + d * 54, y - 32); ctx.lineTo(m + d * 54, y + 32); ctx.lineTo(m, y + 32); }
    else if (j.kind === 'point') { ctx.lineTo(m, y - 48); ctx.lineTo(m + d * 60, y); ctx.lineTo(m, y + 48); }
    else ctx.bezierCurveTo(m + d * 190, JH * 0.33, m - d * 190, JH * 0.67, m, JH);
    ctx.lineTo(m, JH);
  }
  function jigsawPath(ctx, side, join) {
    ctx.beginPath();
    ctx.moveTo(side === 'left' ? 0 : JW, 0);
    ctx.lineTo(JW / 2, 0);
    drawJoin(ctx, join);
    ctx.lineTo(side === 'left' ? 0 : JW, JH);
    ctx.closePath();
  }
  function drawCover(ctx, img) {
    var k = Math.max(JW / img.width, JH / img.height), w = img.width * k, h = img.height * k;
    ctx.drawImage(img, (JW - w) / 2, (JH - h) / 3, w, h);   // a little above centre, for faces
  }
  function drawHalf(ctx, img, side, join) {
    ctx.save(); jigsawPath(ctx, side, join); ctx.clip(); drawCover(ctx, img); ctx.restore();
    jigsawPath(ctx, side, join); ctx.lineWidth = 4; ctx.strokeStyle = '#33434b'; ctx.stroke();
  }
  function loadImages(list, cb) {
    var left = list.length, imgs = [];
    list.forEach(function (p, i) {
      var im = new Image();
      im.onload = im.onerror = function () { if (--left === 0) cb(imgs); };
      imgs[i] = im;
      if (p.s) { im.src = p.s; return; }
      // one of the family's own photos, kept in the bigger store
      songGet(p.file, function (rec) {
        if (rec && rec.img) { im.src = rec.img; return; }
        p.words = 'It is ' + PICS[0].a + '.'; im.src = PICS[0].s;   // the photo has gone: use one of ours
      });
    });
  }
  function jigsaw() {
    // one family photo can turn up among the others
    var family = shuffle(getPeople().filter(function (p) { return photoOf(p.id); })).slice(0, 1).map(function (p) {
      return { n: p.name, words: 'It is ' + describe(p) + '.', s: photoOf(p.id), g: 'family' };
    });
    // and up to two of the family's own pictures from Remember When?
    longestUnseen('jigsaw', getMemories().map(function (m) { return { file: m.id, words: m.n ? m.n + '.' : 'What a lovely picture.', g: 'family' }; }))
      .slice(0, 2).forEach(function (m) { family.push(m); });
    var todo = shuffle(family.concat(longestUnseen('jigsaw', PICS).slice(0, 6 - family.length)));
    pictureRounds({
      id: 'jigsaw', title: 'Missing Piece', max: 3, total: todo.length, screen: jigsaw, done: 'All the pictures are finished.',
      setup: function (area, level, round) {
        var p = todo[round.n], ask = level === 3 ? 'Which piece fits? Look at the shape too.' : 'Which piece finishes the picture?',
          gap = level === 3 && Math.random() < 0.5 ? 'left' : 'right', kept = gap === 'left' ? 'right' : 'left';
        var kinds = shuffle(JOINS.slice()), join = makeJoin(kinds[0]);
        var others = shuffle(PICS.filter(function (o) { return o !== p; }));
        markSeen('jigsaw', [p]);
        // each piece: a picture and a join. The first is the right one.
        var pieces = [{ p: p, j: join }];
        if (level === 1) pieces.push({ p: others[0], j: join });
        else if (level === 2) pieces.push({ p: others[0], j: makeJoin(kinds[1]) }, { p: others[1], j: makeJoin(kinds[2]) });
        else pieces.push({ p: p, j: makeJoin(kinds[1]) }, { p: others[0], j: join });
        area.appendChild(el('div', { 'class': 'prompt smaller', text: ask }));
        var row = el('div', { 'class': 'jig choices' });
        area.appendChild(row);
        loadImages(pieces.map(function (x) { return x.p; }), function (imgs) {
          if (!document.body.contains(row)) return;   // she has gone Home meanwhile
          var board = el('canvas', { width: JW, height: JH, 'class': 'jig-board' }), bx = board.getContext('2d');
          drawHalf(bx, imgs[0], kept, join);
          row.appendChild(board);
          var btns = [];
          shuffle(pieces.map(function (_, i) { return i; })).forEach(function (i) {
            // every piece gets the same size of canvas, whichever way its join goes
            var cv = el('canvas', { width: JW / 2 + JX + 3, height: JH }), x = cv.getContext('2d');
            if (gap === 'right') x.translate(JX + 3 - JW / 2, 0);
            drawHalf(x, imgs[i], gap, pieces[i].j);
            var b = el('button', { 'class': 'piece', 'aria-label': 'Piece' }, cv);
            b.addEventListener('click', function () {
              if (round.over() || b.disabled) return;
              if (i !== 0) { round.wrong(); sayWrong(wrongChoice(b, btns, btns[0])); return; }
              bx.clearRect(0, 0, JW, JH); drawCover(bx, imgs[0]);
              btns.forEach(function (o) { o.style.display = 'none'; });
              addClass(board, 'whole');
              round.right(p.words || 'It is ' + p.a + '.');
            });
            btns[i] = b; row.appendChild(b);
          });
          if (round.n === 0) say(ask);
        });
      }
    });
  }

  /* ---- Odd One Out ---- */
  function oddOneOut() {
    pictureRounds({
      id: 'oddone', title: 'Odd One Out', max: 2, total: 6, screen: oddOneOut, done: 'You found all the odd ones out.',
      setup: function (area, level, round) {
        var gs = pickGroups(2), odd = picsIn('oddone', gs[1])[0], same = picsIn('oddone', gs[0]).slice(0, level === 1 ? 2 : 3);
        markSeen('oddone', same.concat([odd]));
        area.appendChild(el('div', { 'class': 'prompt smaller', text: 'Which one is the odd one out?' }));
        var row = el('div', { 'class': 'choices' }), oddBtn, btns = [];
        shuffle(same.concat([odd])).forEach(function (p) {
          var b = el('button', { 'class': 'pic-btn' + (level === 1 ? ' big' : '') }, [picture(p), el('span', { text: p.n })]);
          b.addEventListener('click', function () {
            if (round.over() || b.disabled) return;
            if (p === odd) { addClass(b, 'correct'); removeClass(b, 'nudge'); round.right('The others are all ' + PIC_GROUPS[gs[0]].all + '.'); }
            else { round.wrong(); sayWrong(wrongChoice(b, btns, oddBtn)); }
          });
          if (p === odd) oddBtn = b;
          btns.push(b);
          row.appendChild(b);
        });
        area.appendChild(row);
        if (round.n === 0) say('Which one is the odd one out?');
      }
    });
  }

  /* ---- Sort It Out: which group does it belong in? ---- */
  function sortItOut() {
    var level = getLevel('sortit', 1, 2), gs = pickGroups(level + 1), items = [];
    gs.forEach(function (g) { items = items.concat(picsIn('sortit', g).slice(0, level === 1 ? 4 : 3)); });
    items = shuffle(items).slice(0, 8);
    pictureRounds({
      id: 'sortit', title: 'Sort It Out', max: 2, total: items.length, screen: sortItOut, done: 'Everything is in its place.',
      setup: function (area, lvl, round) {
        var p = items[round.n], btns = {};
        markSeen('sortit', [p]);
        area.appendChild(el('div', { 'class': 'prompt smaller', text: 'Where does this belong?' }));
        var row = el('div', { 'class': 'choices sort-btns' });
        gs.forEach(function (g) {
          var b = btns[g] = el('button', { 'class': 'btn choice', text: PIC_GROUPS[g].label });
          b.addEventListener('click', function () {
            if (round.over() || b.disabled) return;
            if (g === p.g) { addClass(b, 'correct'); removeClass(b, 'nudge'); round.right(p.n + ': ' + PIC_GROUPS[g].label.toLowerCase() + '.'); }
            else { round.wrong(); sayWrong(wrongChoice(b, gs.map(function (x) { return btns[x]; }), btns[p.g])); }
          });
          row.appendChild(b);
        });
        area.appendChild(el('div', { 'class': 'sort-row' }, [
          el('div', {}, [picture(p, 'pic mid'), el('div', { 'class': 'extra', text: p.n })]), row
        ]));
        if (round.n === 0) say('Where does this belong?');
      }
    });
  }

  /* ---- Remember When?: pictures to chat about. No answers, no hurry. ---- */
  // The family's own photos. The pictures are large, so they are kept with the
  // music (IndexedDB), which holds far more than the settings can.
  // Suggested questions ask how a picture feels, not what she can recall, so
  // there is no wrong answer.
  var MEMORY_QS = [
    'What do you like about this picture?',
    'Would you like to be there now?',
    'How does this picture make you feel?',
    'Does it look peaceful or busy to you?',
    'What would you do first if you were there?',
    'Who would you like to take there?',
    'What would you like to eat there?'
  ], DEFAULT_MEMORY_Q = MEMORY_QS[0];
  function getMemories() { return store.get('memories', []); }
  function rememberWhen() {
    var c = screen('Remember When?'), n = 0;
    // up to half the pictures are the family's own; the rest are from the app
    var own = longestUnseen('remember', getMemories().map(function (m) { return { id: m.id, file: m.id, n: m.n, q: m.q }; })).slice(0, 3);
    var list = shuffle(own.concat(longestUnseen('remember', PICS.filter(function (p) { return p.q; })).slice(0, 6 - own.length)));
    function show() {
      c.innerHTML = '';
      var p = list[n], last = n === list.length - 1, img;
      if (p.id) {
        img = el('img', { 'class': 'pic own', alt: p.n });
        songGet(p.id, function (rec) { if (rec && rec.img) img.src = rec.img; });
      } else img = picture(p, 'pic large');
      markSeen('remember', [p]);
      c.appendChild(el('div', { 'class': 'remember' }, [
        el('div', { 'class': 'remember-pic' }, img),
        el('div', { 'class': 'remember-words' }, [
          p.n ? el('div', { 'class': 'chat-q', text: p.n }) : null,
          el('div', { 'class': 'extra', text: p.q }),
          el('button', {
            'class': 'btn primary', onclick: function () {
              logResult('remember', true);
              if (last) doneScreen(c, 'Lovely memories!', 'Thank you for sharing them.', rememberWhen);
              else { hush(); n++; show(); }
            }
          }, last ? 'Finish' : 'Next picture')
        ])
      ]));
      say((p.n ? p.n + '. ' : '') + p.q);
    }
    show();
  }

  /* =====================================================================
   * HELPER SETTINGS
   * ===================================================================== */
  function readPhoto(file, cb) {
    var fr = new FileReader();
    fr.onload = function () {
      var img = new Image();
      img.onload = function () {
        var max = 640, s = Math.min(1, max / Math.max(img.width, img.height));
        var cv = document.createElement('canvas');
        cv.width = Math.round(img.width * s); cv.height = Math.round(img.height * s);
        cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
        cb(cv.toDataURL('image/jpeg', 0.8));
      };
      img.onerror = function () { cb(null); };
      img.src = fr.result;
    };
    fr.onerror = function () { cb(null); };
    fr.readAsDataURL(file);
  }
  function rotatePhoto(dataUrl, cb) {
    var img = new Image();
    img.onload = function () {
      var cv = document.createElement('canvas');
      cv.width = img.height; cv.height = img.width;
      var ctx = cv.getContext('2d');
      ctx.translate(cv.width / 2, cv.height / 2);
      ctx.rotate(Math.PI / 2);
      ctx.drawImage(img, -img.width / 2, -img.height / 2);
      cb(cv.toDataURL('image/jpeg', 0.85));
    };
    img.src = dataUrl;
  }

  var GAME_NAMES = { words: 'Word Search', sayings: 'Finish the Saying', square: 'Number Square', market: 'Market Sums', faces: "Who's This?", bingo: 'Bingo', music: 'Finish the Song', jigsaw: 'Missing Piece', oddone: 'Odd One Out', sortit: 'Sort It Out', remember: 'Remember When?' };

  function carer() {
    var c = screen('Helper settings');
    c.className += ' carer';
    var s = settings();

    // --- Greeting and sound ---
    c.appendChild(el('h2', { text: 'Greeting and sound' }));
    c.appendChild(el('label', { text: 'Name to use in the greeting (for example "Mum" or her first name):' }));
    var nameIn = el('input', { type: 'text', value: s.name });
    c.appendChild(nameIn);
    c.appendChild(el('button', { 'class': 'btn small primary', onclick: function () { s.name = nameIn.value.replace(/^\s+|\s+$/g, ''); store.set('settings', s); flash('Saved'); } }, 'Save name'));
    function toggle(key, label) {
      var b = el('button', { 'class': 'btn small' });
      function paint() { b.textContent = label + ': ' + (s[key] ? 'ON' : 'OFF'); }
      b.addEventListener('click', function () { s[key] = !s[key]; store.set('settings', s); paint(); if (key === 'voice' && s.voice) say('Speaking is on.'); });
      paint();
      return b;
    }
    c.appendChild(el('div', {}, [toggle('voice', 'Read aloud'), toggle('sound', 'Chimes'), toggle('fullscreen', 'Full screen')]));

    // --- Voice speed and choice ---
    c.appendChild(el('label', { text: 'Speaking speed:' }));
    var speeds = [[0.7, 'Slow'], [0.85, 'Gentle'], [1, 'Normal']], speedBtns = [];
    var speedRow = el('div');
    speeds.forEach(function (sp) {
      var b = el('button', {
        'class': 'btn small', onclick: function () {
          s.rate = sp[0]; store.set('settings', s); paintSpeeds(); say('This is how I will sound.');
        }
      }, sp[1]);
      speedBtns.push(b); speedRow.appendChild(b);
    });
    function paintSpeeds() {
      speedBtns.forEach(function (b, i) { b.className = 'btn small' + (speeds[i][0] === s.rate ? ' primary' : ''); });
    }
    paintSpeeds();
    c.appendChild(speedRow);
    var voiceBox = el('div');
    c.appendChild(voiceBox);
    function renderVoices() {
      voiceBox.innerHTML = '';
      var vs = englishVoices();
      if (vs.length < 2) {
        voiceBox.appendChild(el('p', { text: 'This tablet offers one English voice. To try another, look in the tablet\'s Settings, then Language and input, then Text-to-speech, and pick a different engine there (for example Samsung or Google).' }));
        return;
      }
      voiceBox.appendChild(el('label', { text: 'Voice (tap to hear it):' }));
      vs.forEach(function (v) {
        voiceBox.appendChild(el('button', {
          'class': 'btn small' + (gbVoice && gbVoice.name === v.name ? ' primary' : ''),
          onclick: function () { s.voiceName = v.name; store.set('settings', s); pickVoice(); renderVoices(); say('Hello. This is how I will sound.'); }
        }, v.name + ' (' + v.lang + ')'));
      });
    }
    renderVoices();
    // some tablets only list their voices a moment after the page opens
    later(renderVoices, 1200);

    // --- Pronunciation ---
    c.appendChild(el('h2', { text: 'Pronunciation' }));
    c.appendChild(el('p', { text: 'If the voice says a word or name wrongly, add it here with how it should sound. Write it the way it sounds, e.g. "Siobhan" said as "Shiv-awn".' }));
    var sayBox = el('div');
    c.appendChild(sayBox);
    function renderSayAs() {
      sayBox.innerHTML = '';
      var list = sayAsList();
      list.forEach(function (pair, i) {
        sayBox.appendChild(el('div', { 'class': 'person' }, [
          el('div', { 'class': 'pname', text: pair[0] + '  \u2192  ' + pair[1] }),
          el('button', { 'class': 'btn small', onclick: function () { say(pair[0]); } }, 'Hear it'),
          el('button', {
            'class': 'btn small danger', onclick: function () {
              list.splice(i, 1); store.set('say_as', list); renderSayAs();
            }
          }, 'Remove')
        ]));
      });
    }
    renderSayAs();
    c.appendChild(el('label', { text: 'Word as written:' }));
    var sayFrom = el('input', { type: 'text' });
    c.appendChild(sayFrom);
    c.appendChild(el('label', { text: 'Say it as:' }));
    var sayTo = el('input', { type: 'text' });
    c.appendChild(sayTo);
    c.appendChild(el('div', {}, [
      el('button', {
        'class': 'btn small', onclick: function () {
          var to = sayTo.value.replace(/^\s+|\s+$/g, '');
          if (to) say(to); // hear the new spelling before adding it
        }
      }, 'Try it'),
      el('button', {
        'class': 'btn small primary', onclick: function () {
          var from = sayFrom.value.replace(/^\s+|\s+$/g, ''), to = sayTo.value.replace(/^\s+|\s+$/g, '');
          if (!from || !to) { alert('Please fill in both boxes.'); return; }
          var list = sayAsList().filter(function (p) { return p[0].toLowerCase() !== from.toLowerCase(); });
          list.push([from, to]);
          store.set('say_as', list);
          sayFrom.value = ''; sayTo.value = '';
          renderSayAs(); flash('Added'); say(from);
        }
      }, 'Add')
    ]));

    // --- People ---
    c.appendChild(el('h2', { text: "Family photos (Who's This?)" }));
    c.appendChild(el('p', { text: 'Add clear, recent photos of one person each. Photos stay on this tablet only. Two or more people are needed for the choosing rounds.' }));
    var list = el('div');
    c.appendChild(list);
    function renderPeople() {
      list.innerHTML = '';
      var people = getPeople();
      if (!people.length) list.appendChild(el('p', { text: 'No one added yet.' }));
      people.forEach(function (p) {
        var thumb = el('img', { src: photoOf(p.id), alt: '' });
        list.appendChild(el('div', { 'class': 'person' }, [
          thumb,
          el('div', { 'class': 'pname', text: describe(p) }),
          el('button', {
            'class': 'btn small', onclick: function () {
              rotatePhoto(photoOf(p.id), function (d) {
                if (store.set('photo_' + p.id, d)) renderPeople(); else alert('Could not save the rotated photo.');
              });
            }
          }, 'Rotate'),
          el('button', {
            'class': 'btn small danger', onclick: function () {
              if (!confirm('Remove ' + p.name + '?')) return;
              savePeople(getPeople().filter(function (o) { return o.id !== p.id; }));
              store.remove('photo_' + p.id);
              renderPeople();
            }
          }, 'Remove')
        ]));
      });
    }
    renderPeople();

    c.appendChild(el('label', { text: 'Photo:' }));
    var fileIn = el('input', { type: 'file', accept: 'image/*' });
    c.appendChild(fileIn);
    c.appendChild(el('label', { text: 'Name (as she would say it, e.g. "David" or "Auntie Jean"):' }));
    var pName = el('input', { type: 'text' });
    c.appendChild(pName);
    c.appendChild(el('label', { text: 'Who they are to her (e.g. "your son", "your granddaughter"):' }));
    var pRel = el('input', { type: 'text' });
    c.appendChild(pRel);
    var addBtn = el('button', {
      'class': 'btn small primary', onclick: function () {
        var name = pName.value.replace(/^\s+|\s+$/g, ''), rel = pRel.value.replace(/^\s+|\s+$/g, '');
        if (!fileIn.files || !fileIn.files[0]) { alert('Please choose a photo first.'); return; }
        if (!name) { alert('Please type a name.'); return; }
        addBtn.disabled = true; addBtn.textContent = 'Adding...';
        readPhoto(fileIn.files[0], function (data) {
          addBtn.disabled = false; addBtn.textContent = 'Add person';
          if (!data) { alert('Sorry, that photo could not be read.'); return; }
          var id = 'p' + Date.now();
          if (!store.set('photo_' + id, data)) { alert('The tablet storage is full. Try removing someone first.'); return; }
          var people = getPeople();
          people.push({ id: id, name: name, rel: rel, box: 0, due: 0 });
          if (!savePeople(people)) { store.remove('photo_' + id); alert('Could not save. The storage may be full.'); return; }
          fileIn.value = ''; pName.value = ''; pRel.value = '';
          renderPeople(); flash('Added');
        });
      }
    }, 'Add person');
    c.appendChild(el('div', {}, addBtn));

    // --- Old photos ---
    c.appendChild(el('h2', { text: 'Holiday and old photos' }));
    c.appendChild(el('p', { text: 'Add photos to chat about: holiday views, days out, weddings, the street she grew up in. Scenery works well. Choose happy ones, and leave out any that might upset her. They stay on this tablet only. Up to three appear in each game of Remember When?, and up to two in Missing Piece.' }));
    var memBox = el('div');
    c.appendChild(memBox);
    var qAt = 0;   // go round the suggestions in turn
    function nextMemoryQ(not) {
      var q = MEMORY_QS[qAt++ % MEMORY_QS.length];
      return q === not ? MEMORY_QS[qAt++ % MEMORY_QS.length] : q;
    }
    function memoryFields(n, q) {
      var a = el('input', { type: 'text' }), b = el('input', { type: 'text' });
      a.value = n || ''; b.value = q || nextMemoryQ();
      return {
        box: el('div', { 'class': 'song-fields' }, [
          el('label', {}, ['Caption, e.g. "Lake Garda, 1994" (optional)', a]),
          el('label', {}, ['Question to ask her', b]),
          el('button', { 'class': 'btn small', onclick: function () { b.value = nextMemoryQ(b.value); } }, 'Suggest another question')
        ]),
        values: function () { return { n: strip(a.value), q: strip(b.value) || DEFAULT_MEMORY_Q }; }
      };
    }
    function renderMemories() {
      memBox.innerHTML = '';
      var list = getMemories();
      if (!list.length) memBox.appendChild(el('p', { text: 'No photos added yet.' }));
      list.forEach(function (m) {
        var row = el('div', { 'class': 'person' }), img = el('img', { alt: '' }), data = null;
        songGet(m.id, function (rec) { if (rec && rec.img) { data = rec.img; img.src = data; } });
        function view() {
          row.innerHTML = '';
          row.appendChild(img);
          row.appendChild(el('div', { 'class': 'pname', text: (m.n ? m.n + ' \u2013 ' : '') + m.q }));
          row.appendChild(el('button', { 'class': 'btn small', onclick: edit }, 'Edit'));
          row.appendChild(el('button', {
            'class': 'btn small', onclick: function () {
              if (!data) return;
              rotatePhoto(data, function (d) {
                songPut(m.id, { img: d }, function (ok) { if (ok) { data = d; img.src = d; } else alert('Could not save the rotated photo.'); });
              });
            }
          }, 'Rotate'));
          row.appendChild(el('button', {
            'class': 'btn small danger', onclick: function () {
              if (!confirm('Remove this photo from the app?')) return;
              store.set('memories', getMemories().filter(function (o) { return o.id !== m.id; }));
              songDelete(m.id); renderMemories();
            }
          }, 'Remove'));
        }
        function edit() {
          row.innerHTML = '';
          var f = memoryFields(m.n, m.q);
          row.appendChild(img); row.appendChild(f.box);
          row.appendChild(el('button', {
            'class': 'btn small primary', onclick: function () {
              var v = f.values(), all = getMemories();
              all.forEach(function (o) { if (o.id === m.id) { o.n = v.n; o.q = v.q; } });
              store.set('memories', all); m.n = v.n; m.q = v.q; view(); flash('Saved');
            }
          }, 'Save'));
          row.appendChild(el('button', { 'class': 'btn small', onclick: view }, 'Cancel'));
        }
        view(); memBox.appendChild(row);
      });
    }
    renderMemories();
    c.appendChild(el('label', { text: 'Choose photos (you can pick several at once):' }));
    var memPick = el('input', { type: 'file', accept: 'image/*' });
    memPick.multiple = true;
    c.appendChild(memPick);
    var memNew = el('div'), memWait = [];
    var memSave = el('button', { 'class': 'btn primary' }, 'Save photos'), memSaveWrap = el('div', { style: 'display:none' }, memSave);
    c.appendChild(memNew); c.appendChild(memSaveWrap);
    function renderMemWait() {
      memNew.innerHTML = '';
      memSaveWrap.style.display = memWait.length ? '' : 'none';
      memSave.textContent = 'Save ' + memWait.length + (memWait.length === 1 ? ' photo' : ' photos');
      memWait.forEach(function (w, i) {
        memNew.appendChild(el('div', { 'class': 'imp mem-new' }, [
          el('img', { src: w.img, alt: '' }), w.fields.box,
          el('button', { 'class': 'btn small', onclick: function () { rotatePhoto(w.img, function (d) { w.img = d; renderMemWait(); }); } }, 'Rotate'),
          el('button', { 'class': 'btn small danger', onclick: function () { memWait.splice(i, 1); renderMemWait(); } }, 'Take off list')
        ]));
      });
    }
    memPick.addEventListener('change', function () {
      var files = [], bad = 0;
      for (var i = 0; memPick.files && i < memPick.files.length; i++) files.push(memPick.files[i]);
      memPick.value = '';
      (function next() {
        if (!files.length) { renderMemWait(); if (bad) alert(bad + (bad === 1 ? ' photo' : ' photos') + ' could not be read.'); return; }
        readPhoto(files.shift(), function (d) {
          if (d) memWait.push({ img: d, fields: memoryFields('', '') }); else bad++;
          next();
        });
      })();
    });
    memSave.addEventListener('click', function () {
      if (memSave.disabled) return;
      memSave.disabled = true;
      var failed = [], saved = 0;
      (function next() {
        if (!memWait.length) {
          memSave.disabled = false; memWait = failed;
          renderMemWait(); renderMemories();
          if (failed.length) alert(failed.length + ' could not be saved. The tablet may be full.');
          else flash(saved + (saved === 1 ? ' photo added' : ' photos added'));
          return;
        }
        var w = memWait.shift(), v = w.fields.values(), id = 'm' + Date.now() + Math.floor(Math.random() * 1000);
        songPut(id, { img: w.img }, function (ok) {
          if (ok) { var all = getMemories(); all.push({ id: id, n: v.n, q: v.q }); ok = store.set('memories', all); if (!ok) songDelete(id); }
          if (ok) saved++; else failed.push(w);
          next();
        });
      })();
    });

    // --- Music ---
    c.appendChild(el('h2', { text: 'Music (Finish the Song)' }));
    c.appendChild(el('p', { text: 'Add songs she knows and loves, for example copied from her CDs. Music stays on this tablet only. Five or more songs work best.' }));
    var songBox = el('div');
    c.appendChild(songBox);
    function renderSongs() {
      songBox.innerHTML = '';
      var list = songList();
      if (!list.length) songBox.appendChild(el('p', { text: 'No songs added yet.' }));
      else songBox.appendChild(el('p', { text: list.length + (list.length === 1 ? ' song:' : ' songs:') }));
      list.forEach(function (s) {
        var row = el('div', { 'class': 'person' });
        function view() {
          row.innerHTML = '';
          row.appendChild(el('div', { 'class': 'pname', text: s.title + (s.singer ? ' \u2013 ' + s.singer : '') + (s.start ? ' (from ' + s.start + 's)' : '') }));
          row.appendChild(el('button', { 'class': 'btn small', onclick: function () { playSong(s, s.start || 0, 10, function (ok) { if (!ok) alert('Sorry, that song could not be played.'); }); } }, 'Play'));
          row.appendChild(el('button', { 'class': 'btn small', onclick: edit }, 'Edit'));
          row.appendChild(el('button', {
            'class': 'btn small danger', onclick: function () {
              if (!confirm('Remove ' + s.title + '?')) return;
              stopMusic();
              store.set('songs', songList().filter(function (o) { return o.id !== s.id; }));
              songDelete(s.id);
              renderSongs();
            }
          }, 'Remove'));
        }
        function edit() {
          row.innerHTML = '';
          var f = songFields(s.title, s.singer, s.start);
          row.appendChild(f.box);
          row.appendChild(el('button', {
            'class': 'btn small primary', onclick: function () {
              var v = f.values();
              if (!v.title) { alert('Please type the song title.'); return; }
              var list = songList();
              list.forEach(function (o) { if (o.id === s.id) { o.title = v.title; o.singer = v.singer; o.start = v.start; } });
              store.set('songs', list);
              s.title = v.title; s.singer = v.singer; s.start = v.start;
              view(); flash('Saved');
            }
          }, 'Save'));
          row.appendChild(el('button', { 'class': 'btn small', onclick: view }, 'Cancel'));
        }
        view();
        songBox.appendChild(row);
      });
    }
    renderSongs();

    // --- Loudness ---
    c.appendChild(el('label', { text: 'Music loudness (tap one to hear a sample):' }));
    var louds = [[1, 'Normal'], [2, 'Louder'], [4, 'Loudest']], loudBtns = [], loudRow = el('div');
    var loudMsg = el('p', { text: 'Turn the volume up on the side of the tablet too, while a song is playing.' });
    function paintLoud() { loudBtns.forEach(function (b, i) { b.className = 'btn small' + (louds[i][0] === settings().boost ? ' primary' : ''); }); }
    function setLoud(v) { s.boost = v; store.set('settings', s); resetPlayer(); unlockPlayer(); paintLoud(); }
    louds.forEach(function (L) {
      var b = el('button', {
        'class': 'btn small', onclick: function () {
          setLoud(L[0]);
          var song = songList()[0];
          if (!song) { loudMsg.textContent = 'Saved. Add a song to hear the difference.'; return; }
          loudMsg.textContent = 'Playing a sample of ' + song.title + '\u2026';
          playSong(song, (song.start || 0) + 15, 8, function (ok) {
            if (!ok) { loudMsg.textContent = 'Sorry, that song could not be played.'; return; }
            if (L[0] === 1) return;
            // listen for up to 6 seconds; if nothing comes through, go back to Normal
            var tries = 0;
            (function check() {
              later(function () {
                if (settings().boost !== L[0]) return;
                if (boostHeard()) { loudMsg.textContent = L[1] + ' is working. If it sounds crackly, choose a lower setting.'; return; }
                if (++tries < 12) { check(); return; }
                setLoud(1);
                loudMsg.textContent = "This tablet's browser can't make music louder, so it is back on Normal. A small speaker plugged into the headphone socket will help.";
              }, 500);
            })();
          });
        }
      }, L[1]);
      loudBtns.push(b); loudRow.appendChild(b);
    });
    paintLoud();
    c.appendChild(loudRow);
    c.appendChild(loudMsg);

    // Title, singer and start boxes, used both for new and existing songs.
    function songFields(title, singer, start) {
      var t = el('input', { type: 'text' }), si = el('input', { type: 'text' }), st = el('input', { type: 'text', inputmode: 'numeric', 'class': 'short' });
      t.value = title || ''; si.value = singer || ''; st.value = start ? String(start) : '';
      var box = el('div', { 'class': 'song-fields' }, [
        el('label', {}, ['Title (what she will choose from)', t]),
        el('label', {}, ['Singer', si]),
        el('label', {}, ['Start from (seconds, to skip a long intro)', st])
      ]);
      return { box: box, values: function () { return { title: tidyTitle(t.value), singer: strip(si.value), start: parseInt(st.value, 10) || 0 }; } };
    }

    // Adding songs: pick one or many files, check the names, then save them all.
    c.appendChild(el('h2', { text: 'Add songs' }));
    c.appendChild(el('p', { text: 'Choose songs from the tablet. You can pick several at once (in most pickers, press and hold a song, then tap the others). The names are filled in from each file; check them, then tap Save.' }));
    var picker = el('input', { type: 'file', accept: 'audio/*' });
    picker.multiple = true;
    c.appendChild(picker);
    var pendBox = el('div');
    c.appendChild(pendBox);
    var pending = [];
    var saveBtn = el('button', { 'class': 'btn primary' }, 'Save songs');
    var saveWrap = el('div', { style: 'display:none' }, saveBtn);
    c.appendChild(saveWrap);

    function knownSingers() {
      var names = ['Frank Sinatra', 'Andrea Bocelli', 'Dean Martin', 'Nat King Cole', 'Vera Lynn', 'Matt Monro', 'Tony Bennett', 'Ella Fitzgerald', 'Elvis Presley', 'Doris Day', 'Shirley Bassey', 'Cliff Richard', 'Bing Crosby', 'Perry Como', 'Andy Williams', 'Tom Jones', 'Engelbert Humperdinck', 'Luciano Pavarotti'];
      songList().concat(pending).forEach(function (s) { if (s.singer && names.indexOf(s.singer) === -1) names.push(s.singer); });
      return names;
    }
    function renderPending() {
      pendBox.innerHTML = '';
      saveWrap.style.display = pending.length ? '' : 'none';
      var n = 0;
      pending.forEach(function (p) { if (p.tick.checked) n++; });
      saveBtn.textContent = 'Save ' + n + (n === 1 ? ' song' : ' songs');
      pending.forEach(function (p, i) {
        var card = el('div', { 'class': 'imp' + (p.tick.checked ? '' : ' off') });
        card.appendChild(el('div', { 'class': 'imp-top' }, [
          el('label', { 'class': 'tick' }, [p.tick, ' Add this song']),
          el('span', { 'class': 'imp-file', text: p.file.name }),
          el('button', { 'class': 'btn small', onclick: function () { previewFile(p.file, p.fields.values().start, 10); } }, 'Hear it'),
          el('button', { 'class': 'btn small danger', onclick: function () { pending.splice(i, 1); renderPending(); } }, 'Take off list')
        ]));
        if (p.note) card.appendChild(el('div', { 'class': 'imp-note', text: p.note }));
        card.appendChild(p.fields.box);
        pendBox.appendChild(card);
      });
    }
    picker.addEventListener('change', function () {
      var files = [], i;
      for (i = 0; picker.files && i < picker.files.length; i++) files.push(picker.files[i]);
      picker.value = '';
      var have = {};
      songList().concat(pending.map(function (p) { return p.fields.values(); })).forEach(function (s) { have[s.title.toLowerCase()] = 1; });
      (function next() {
        if (!files.length) { renderPending(); return; }
        var f = files.shift();
        readTags(f, function (tag) {
          var g = guessFromName(f.name, knownSingers());
          var title = tidyTitle(tag.title || g.title), singer = tag.singer || g.singer || '';
          var tick = el('input', { type: 'checkbox' });
          var p = { file: f, tick: tick, fields: songFields(title, singer, 0), singer: singer };
          tick.checked = true;
          if (have[title.toLowerCase()]) { tick.checked = false; p.note = 'Already added, so not ticked.'; }
          have[title.toLowerCase()] = 1;
          tick.addEventListener('change', renderPending);
          pending.push(p);
          next();
        });
      })();
    });
    saveBtn.addEventListener('click', function () {
      var todo = pending.filter(function (p) { return p.tick.checked; });
      for (var i = 0; i < todo.length; i++) {
        if (!todo[i].fields.values().title) { alert('One of the songs has no title. Please type one, or untick it.'); return; }
      }
      if (!todo.length) return;
      stopMusic();
      saveBtn.disabled = true;
      var saved = 0, failed = [], total = todo.length;
      (function next() {
        if (!todo.length) {
          saveBtn.disabled = false;
          pending = pending.filter(function (p) { return failed.indexOf(p) !== -1 || !p.tick.checked; });
          renderPending(); renderSongs();
          if (failed.length) alert(saved + ' saved. ' + failed.length + ' could not be saved (they are still in the list). The tablet may be full.');
          else flash(saved + (saved === 1 ? ' song added' : ' songs added'));
          return;
        }
        var p = todo.shift(), v = p.fields.values();
        saveBtn.textContent = 'Saving ' + (total - todo.length) + ' of ' + total + '\u2026';
        var fr = new FileReader();
        fr.onload = function () {
          var id = 's' + Date.now() + Math.floor(Math.random() * 1000);
          songPut(id, { data: fr.result, type: p.file.type || 'audio/mpeg' }, function (ok) {
            if (ok) {
              var list = songList();
              list.push({ id: id, title: v.title, singer: v.singer, start: v.start });
              store.set('songs', list);
              saved++;
            } else failed.push(p);
            next();
          });
        };
        fr.onerror = function () { failed.push(p); next(); };
        fr.readAsArrayBuffer(p.file);
      })();
    });

    // --- Progress ---
    c.appendChild(el('h2', { text: 'Last 7 days' }));
    var L = store.get('log', []), since = Date.now() - 7 * 864e5, agg = {}, days = {};
    L.forEach(function (e) {
      if (e.t < since) return;
      if (!agg[e.g]) agg[e.g] = { n: 0, ok: 0 };
      agg[e.g].n++; agg[e.g].ok += e.ok;
      days[new Date(e.t).toDateString()] = 1;
    });
    var tbl = el('table', { 'class': 'stats' }, el('tr', {}, [el('th', { text: 'Game' }), el('th', { text: 'Answers' }), el('th', { text: 'Right first time' }), el('th', { text: 'Level now' })]));
    var maxes = { words: WS_MAX, sayings: 2, square: SQ_MAX, market: 3, faces: 0, bingo: BINGO_MAX, music: 2, jigsaw: 3, oddone: 2, sortit: 2, remember: 0 };
    var lvlCells = {};
    Object.keys(GAME_NAMES).forEach(function (g) {
      var a = agg[g] || { n: 0, ok: 0 };
      var lvl = maxes[g] ? getLevel(g, g === 'words' ? 2 : 1, maxes[g]) + ' of ' + maxes[g] : '-';
      tbl.appendChild(el('tr', {}, [el('td', { text: GAME_NAMES[g] }), el('td', { text: String(a.n) }),
        el('td', { text: a.n ? Math.round(100 * a.ok / a.n) + '%' : '-' }), lvlCells[g] = el('td', { text: lvl })]));
    });
    c.appendChild(tbl);
    c.appendChild(el('p', { text: 'Played on ' + Object.keys(days).length + ' of the last 7 days. These numbers are a rough guide to enjoyment and habits, not a medical test; good and bad days are normal. Resetting the difficulty puts the levels back to 1 and keeps the answers.' }));
    c.appendChild(el('button', {
      'class': 'btn small', onclick: function () {
        if (!confirm('Put every game back to its easiest level?')) return;
        Object.keys(GAME_NAMES).forEach(function (g) {
          if (!maxes[g]) return;
          setLevel(g, 1, maxes[g]);
          lvlCells[g].textContent = '1 of ' + maxes[g];
        });
        // unfinished puzzles were made at the old level, so start those afresh
        store.remove('ws_state'); store.remove('sq_state');
        flash('Difficulty reset');
      }
    }, 'Reset difficulty'));

    // --- Photo credits ---
    c.appendChild(el('h2', { text: 'Photo credits' }));
    var credits = el('div', { 'class': 'credits', style: 'display:none' });
    c.appendChild(el('button', { 'class': 'btn small', onclick: function () { credits.style.display = credits.style.display ? '' : 'none'; } }, 'Show or hide'));
    credits.appendChild(el('p', { text: 'The pictures come from Wikimedia Commons, shared free by the people below. They have been cropped and made smaller, and the Missing Piece game cuts them in two.' }));
    PICS.forEach(function (p) {
      credits.appendChild(el('p', {}, [p.n + ': \u201C' + p.file + '\u201D by ' + p.by + ', ',
        p.lurl ? el('a', { href: p.lurl, target: '_blank' }, p.lic) : p.lic, ', ', el('a', { href: p.page, target: '_blank' }, 'source')]));
    });
    c.appendChild(credits);

    // --- Tips ---
    c.appendChild(el('h2', { text: 'Tips' }));
    c.appendChild(el('ul', {}, [
      el('li', { text: 'Play together at first. Chat about the photos and sayings: the conversation matters as much as the game.' }),
      el('li', { text: 'Keep sessions short (10 to 20 minutes) and stop on a success.' }),
      el('li', { text: 'Difficulty changes by itself. If she seems frustrated, use Reset difficulty.' }),
      el('li', { text: 'Leave Pastimes open as the only Chrome tab. Tapping the Chrome icon will then open straight into the games.' })
    ]));
  }

  /* =====================================================================
   * Start
   * ===================================================================== */
  var SCREENS = { words: wordSearch, sayings: sayings, square: numberSquare, market: market, faces: faces, bingo: bingo, music: music, pictures: pictureMenu, jigsaw: jigsaw, oddone: oddOneOut, sortit: sortItOut, remember: rememberWhen };
  ALL_GAMES.forEach(function (g) { g.screen = SCREENS[g.id]; });
  var openAt = resumeScreen();
  todayOn = openAt !== home && todayPlan().on;   // reloaded in the middle of today's games
  go(openAt);
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    try { navigator.serviceWorker.register('sw.js'); } catch (e) {}
  }
})();
