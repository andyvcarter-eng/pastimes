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
  function say(text) {
    if (!text || !settings().voice || !window.speechSynthesis || !window.SpeechSynthesisUtterance) return;
    try {
      window.speechSynthesis.cancel();
      var u = new window.SpeechSynthesisUtterance(text);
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
  function chime() {
    if (!settings().sound) return;
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!actx) actx = new AC();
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
    hush(); clearTimers(); onResize = null;
    APP.innerHTML = '';
    screenFn(arg);
    APP.scrollTop = 0;
    window.scrollTo(0, 0);
    rememberScreen(screenFn);
    if (screenFn !== home && !(history.state && history.state.inner)) {
      try { history.pushState({ inner: 1 }, ''); } catch (e) {}
    }
  }

  // If the page is reloaded by accident, reopen the game that was being played
  // (word search and number square also keep their puzzle; see saveState).
  function screenId(fn) {
    for (var i = 0; i < GAMES.length; i++) if (GAMES[i].screen === fn) return GAMES[i].id;
    return 'home';
  }
  function rememberScreen(fn) { store.set('last_screen', { id: screenId(fn), t: Date.now() }); }
  function resumeScreen() {
    var last = store.get('last_screen', null);
    if (last && Date.now() - last.t < 60 * 60e3) {
      for (var i = 0; i < GAMES.length; i++) if (GAMES[i].id === last.id) return GAMES[i].screen;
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
  document.addEventListener('click', function () { if (settings().fullscreen) enterFullscreen(); }, true);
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
   * HOME
   * ===================================================================== */
  var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var PERSON_SVG = '<svg viewBox="0 0 52 52"><circle cx="26" cy="18" r="11" fill="#fff"/><path d="M6 50c0-12 9-19 20-19s20 7 20 19z" fill="#fff"/></svg>';

  var GAMES = [
    { id: 'words', name: 'Word Search', color: '#2E6E8E', icon: 'ABC', fn: function () { go(wordSearch); } },
    { id: 'sayings', name: 'Finish the Saying', color: '#7A4E8C', icon: '\u201C \u201D', fn: function () { go(sayings); } },
    { id: 'square', name: 'Number Square', color: '#B5651D', icon: '1 2 3', fn: function () { go(numberSquare); } },
    { id: 'market', name: 'Market Sums', color: '#3C7A45', icon: '\u00A3', fn: function () { go(market); } },
    { id: 'faces', name: "Who's This?", color: '#A23E48', svg: PERSON_SVG, fn: function () { go(faces); } }
  ];

  function home() {
    var s = settings(), now = new Date(), h = now.getHours();
    var greet = h < 12 ? 'Good morning' : (h < 18 ? 'Good afternoon' : 'Good evening');
    if (s.name) greet += ', ' + s.name;
    var dateText = ordinal(now.getDate()) + ' ' + MONTHS[now.getMonth()] + ' ' + now.getFullYear();

    APP.appendChild(el('div', { 'class': 'home-head' }, [
      el('div', { 'class': 'greet', text: greet }),
      el('div', { 'class': 'day', text: DAYS[now.getDay()] }),
      el('div', { 'class': 'date', text: dateText })
    ]));

    var tiles = el('div', { 'class': 'tiles' });
    GAMES.forEach(function (g) {
      var icon = g.svg ? el('span', { html: g.svg }) : el('div', { 'class': 'icon', text: g.icon });
      tiles.appendChild(el('button', { 'class': 'tile', style: 'background:' + g.color, onclick: g.fn }, [icon, g.name]));
    });
    APP.appendChild(tiles);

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
  // Level 1 = small grid, across only. Higher levels add down and diagonal words.
  var WS_LEVELS = [null,
    { size: 6, count: 3, dirs: [[0, 1]] },
    { size: 7, count: 4, dirs: [[0, 1], [1, 0]] },
    { size: 8, count: 5, dirs: [[0, 1], [1, 0]] },
    { size: 8, count: 6, dirs: [[0, 1], [1, 0], [1, 1]] },
    { size: 9, count: 7, dirs: [[0, 1], [1, 0], [1, 1]] }
  ];
  var WS_MAX = 5;
  var FILLER = 'AABCDEEEFGHIILMNNOOPRRSSTTUWY';

  function buildWordSearch(lv) {
    var L = WS_LEVELS[lv];
    for (var attempt = 0; attempt < 60; attempt++) {
      var theme = pick(WS_THEMES);
      var cand = shuffle(theme.words.filter(function (w) { return w.length <= L.size; }));
      var grid = [], r, c, i, k;
      for (r = 0; r < L.size; r++) { grid.push([]); for (c = 0; c < L.size; c++) grid[r].push(null); }
      var placed = [];
      for (i = 0; i < cand.length && placed.length < L.count; i++) {
        var w = cand[i], ok = false;
        for (var t = 0; t < 120 && !ok; t++) {
          var d = pick(L.dirs);
          var r0 = randInt(0, L.size - 1 - d[0] * (w.length - 1));
          var c0 = randInt(0, L.size - 1 - d[1] * (w.length - 1));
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

    c.appendChild(el('div', { 'class': 'instruction', text: 'Swipe across a word, or tap its first and last letters.' }));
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
    say('Word search. The theme is ' + ws.theme + '. Swipe across a word, or tap its first and last letters.');

    function clearSel() { if (sel) { removeClass(cells[sel.r][sel.c], 'sel'); sel = null; } }
    function clearHint() {
      for (var i = 0; i < ws.size; i++) for (var j = 0; j < ws.size; j++) removeClass(cells[i][j], 'hint');
    }
    function endOf(w) { return { r: w.r + w.dr * (w.word.length - 1), c: w.c + w.dc * (w.word.length - 1) }; }

    // index of the unfound word running between two cells (either direction), or -1
    function wordBetween(a, b) {
      for (var i = 0; i < ws.words.length; i++) {
        var w = ws.words[i];
        if (w.found) continue;
        var e = endOf(w);
        if ((a.r === w.r && a.c === w.c && b.r === e.r && b.c === e.c) ||
            (a.r === e.r && a.c === e.c && b.r === w.r && b.c === w.c)) return i;
      }
      return -1;
    }

    function tap(r, c2) {
      if (!sel) { sel = { r: r, c: c2 }; addClass(cells[r][c2], 'sel'); return; }
      if (sel.r === r && sel.c === c2) { clearSel(); return; }
      var hit = wordBetween(sel, { r: r, c: c2 });
      if (hit > -1) { found(ws.words[hit], hit); return; }
      // Not a word: quietly move the selection to the new letter (no error shown)
      clearSel();
      sel = { r: r, c: c2 }; addClass(cells[r][c2], 'sel');
    }

    /* ---- Swiping: drag a finger from the first letter to the last ----
     * Letters light up along the line as the finger moves. A straight line
     * (across, down or diagonal) is needed; anything else just lights the start. */
    var drag = null, dragCells = [], justDragged = false;
    function cellAt(x, y) {
      var t = document.elementFromPoint(x, y);
      if (!t || !hasClass(t, 'ws-cell')) return null;
      return { r: +t.getAttribute('data-r'), c: +t.getAttribute('data-c') };
    }
    function paintDrag(to) {
      for (var i = 0; i < dragCells.length; i++) removeClass(dragCells[i], 'drag');
      dragCells = [];
      var dr = to.r - drag.r, dc = to.c - drag.c;
      var straight = dr === 0 || dc === 0 || Math.abs(dr) === Math.abs(dc);
      var n = straight ? Math.max(Math.abs(dr), Math.abs(dc)) : 0;
      var sr = n ? dr / n : 0, sc = n ? dc / n : 0;
      for (var k = 0; k <= n; k++) {
        var cellEl = cells[drag.r + sr * k][drag.c + sc * k];
        addClass(cellEl, 'drag'); dragCells.push(cellEl);
      }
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
      var hit = wordBetween(start, end);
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
      var after = el('div', { 'class': 'after' });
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
              after.appendChild(el('button', { 'class': 'btn primary', onclick: finish }, 'Finish'));
            } else {
              // move on by itself after a pause
              later(function () { idx++; show(); }, pauseFor(spoken));
            }
            say(spoken);
          } else {
            missed = true;
            b.disabled = true; addClass(b, 'faded');
            btns.forEach(function (x) { if (x.textContent === it.answer) addClass(x, 'nudge'); });
            say('Not quite. Have another look.');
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
            missed = true; b.disabled = true; addClass(b, 'faded');
            btns.forEach(function (x) { if (x.textContent === p.name) addClass(x, 'nudge'); });
            say('Not quite. This is ' + p.name + '.');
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

  var GAME_NAMES = { words: 'Word Search', sayings: 'Finish the Saying', square: 'Number Square', market: 'Market Sums', faces: "Who's This?" };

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

    // --- Progress ---
    c.appendChild(el('h2', { text: 'Last 7 days' }));
    var L = store.get('log', []), since = Date.now() - 7 * 864e5, agg = {}, days = {};
    L.forEach(function (e) {
      if (e.t < since) return;
      if (!agg[e.g]) agg[e.g] = { n: 0, ok: 0 };
      agg[e.g].n++; agg[e.g].ok += e.ok;
      days[new Date(e.t).toDateString()] = 1;
    });
    var tbl = el('table', { 'class': 'stats' }, el('tr', {}, [el('th', { text: 'Game' }), el('th', { text: 'Answers' }), el('th', { text: 'Right first time' }), el('th', { text: 'Level' })]));
    var maxes = { words: WS_MAX, sayings: 2, square: SQ_MAX, market: 3, faces: 0 };
    Object.keys(GAME_NAMES).forEach(function (g) {
      var a = agg[g] || { n: 0, ok: 0 };
      var lvl = maxes[g] ? getLevel(g, g === 'words' ? 2 : 1, maxes[g]) + ' of ' + maxes[g] : '-';
      tbl.appendChild(el('tr', {}, [el('td', { text: GAME_NAMES[g] }), el('td', { text: String(a.n) }),
        el('td', { text: a.n ? Math.round(100 * a.ok / a.n) + '%' : '-' }), el('td', { text: lvl })]));
    });
    c.appendChild(tbl);
    c.appendChild(el('p', { text: 'Played on ' + Object.keys(days).length + ' of the last 7 days. These numbers are a rough guide to enjoyment and habits, not a medical test; good and bad days are normal.' }));
    c.appendChild(el('button', {
      'class': 'btn small', onclick: function () {
        if (!confirm('Put every game back to its easiest level?')) return;
        Object.keys(GAME_NAMES).forEach(function (g) { store.remove('lvl_' + g); });
        go(carer);
      }
    }, 'Reset difficulty'));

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
  GAMES[0].screen = wordSearch; GAMES[1].screen = sayings; GAMES[2].screen = numberSquare;
  GAMES[3].screen = market; GAMES[4].screen = faces;
  go(resumeScreen());
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    try { navigator.serviceWorker.register('sw.js'); } catch (e) {}
  }
})();
