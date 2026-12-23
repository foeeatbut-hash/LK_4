/*
 * Журнал проверки, часть страницы (см. server.ts). Обычный скрипт: загружается первым,
 * до программы, чтобы видеть все её запросы. Не меняет поведение программы: чужие
 * функции вызываются с теми же аргументами, ответы возвращаются как есть.
 *
 * Пароли не читаются: поля type=password и поля с такими названиями пишутся как «***».
 * Из Почты текст не берётся вовсе.
 */
(function () {
  'use strict';
  if (window.__lkJournal) return;
  window.__lkJournal = true;

  var SECRET = /парол|pass|token|secret|ключ|key|pin/i;
  var QUIET_URL = /\/api\/journal|\/@vite|\/node_modules\//;
  var CLOSED_URL = /mail|login|password|setup|owner|reset|secret|service-key|database/i;
  var session = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  var queue = [], n = 0, action = 0, timer = 0;
  var realFetch = window.fetch.bind(window);

  function cut(s, max) { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > max ? s.slice(0, max) + '…' : s; }
  function put(k, data) {
    if (queue.length > 5000) return;
    var e = { t: Date.now(), s: session, n: ++n, a: action, k: k };
    for (var key in data) if (data[key] !== undefined && data[key] !== '') e[key] = data[key];
    queue.push(e);
    if (!timer) timer = setTimeout(function () { flush(false); }, 1000);
  }
  function flush(leaving) {
    clearTimeout(timer); timer = 0;
    while (queue.length) {
      var batch = queue.splice(0, leaving ? 60 : 400);
      realFetch('/api/journal', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(batch), keepalive: !!leaving }).catch(function () {});
    }
  }
  function safe(fn) { return function () { try { return fn.apply(this, arguments); } catch (e) { /* журнал не мешает программе */ } }; }

  // ---------- кто это на экране ----------
  function elOf(node) { return node && node.nodeType === 1 ? node : node && node.parentElement; }
  function winOf(el) { return el && el.closest && el.closest('[data-win]'); }
  function winTitle(w) {
    if (!w) return '';
    var label = w.getAttribute('aria-label') || w.getAttribute('data-win-title');
    return cut(label || (w.innerText || '').split('\n')[0], 60);
  }
  function place(el) {
    var w = winOf(el);
    if (w) return 'окно «' + winTitle(w) + '»';
    var d = el && el.closest && el.closest('[role=dialog],[role=menu],nav,aside,header,main,section[aria-label]');
    if (!d) return '';
    return cut((d.getAttribute('role') || d.tagName.toLowerCase()) + (d.getAttribute('aria-label') ? ' «' + d.getAttribute('aria-label') + '»' : d.id ? '#' + d.id : ''), 80);
  }
  function isPrivate(el) { return /^окно «Почта/.test(place(el)); }
  function name(el) {
    if (!el || !el.getAttribute) return '';
    var byLabel = el.labels && el.labels[0] && el.labels[0].innerText;
    return cut(el.getAttribute('aria-label') || byLabel || el.getAttribute('placeholder') || (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) ? el.name || el.id : el.innerText) || el.getAttribute('title') || el.id, 90);
  }
  function what(el) {
    if (!el || !el.tagName) return '';
    var cls = typeof el.className === 'string' ? el.className.split(/\s+/).filter(function (c) { return /^(fx|tg|dock|win)-/.test(c); }).slice(0, 2).join('.') : '';
    return el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.getAttribute('role') ? '[' + el.getAttribute('role') + ']' : '') + (cls ? '.' + cls : '');
  }
  function box(el) { var r = el.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]; }
  function shown(r) { return r[2] > 0 && r[3] > 0; }

  // ---------- действия человека ----------
  var CONTROL = 'button,a,input,select,textarea,label,summary,[role=button],[role=tab],[role=menuitem],[role=option],[role=checkbox],[role=switch],[draggable=true],td,th,li';
  function act(k, el, extra) {
    action++;
    var c = (el && el.closest && el.closest(CONTROL)) || el;
    var d = { el: what(c), name: isPrivate(c) ? '(почта)' : name(c), where: place(c), box: c && c.getBoundingClientRect ? box(c) : undefined };
    if (c && (c.disabled || c.getAttribute && c.getAttribute('aria-disabled') === 'true')) d.disabled = true;
    for (var key in extra) d[key] = extra[key];
    put(k, d);
    settle();
  }
  var press = null;
  window.addEventListener('pointerdown', safe(function (e) {
    var t = elOf(e.target), w = winOf(t);
    press = { x: e.clientX, y: e.clientY, t: t, w: w, path: [], last: 0, moved: false };
  }), true);
  window.addEventListener('pointermove', safe(function (e) {
    if (!press || !e.buttons) return;
    if (!press.moved && Math.abs(e.clientX - press.x) + Math.abs(e.clientY - press.y) < 6) return;
    press.moved = true;
    if (e.timeStamp - press.last < 80 || press.path.length > 150) return;
    press.last = e.timeStamp;
    press.path.push([Math.round(e.clientX), Math.round(e.clientY)].concat(press.w && press.w.isConnected ? box(press.w) : []));
  }), true);
  window.addEventListener('pointerup', safe(function (e) {
    if (press && press.moved) act('перетаскивание', press.t, { from: [Math.round(press.x), Math.round(press.y)], to: [Math.round(e.clientX), Math.round(e.clientY)], path: press.path });
    press = null;
  }), true);
  window.addEventListener('click', safe(function (e) { act('нажатие', elOf(e.target), { at: [Math.round(e.clientX), Math.round(e.clientY)] }); }), true);
  window.addEventListener('dblclick', safe(function (e) { act('двойное нажатие', elOf(e.target)); }), true);
  window.addEventListener('contextmenu', safe(function (e) { act('правая кнопка', elOf(e.target)); }), true);
  window.addEventListener('drop', safe(function (e) { act('бросил', elOf(e.target)); }), true);
  window.addEventListener('keydown', safe(function (e) {
    if (e.repeat) return;
    if (/^(Enter|Escape|Tab|Delete|Backspace|F\d+)$/.test(e.key) || ((e.ctrlKey || e.metaKey || e.altKey) && !/^(Control|Meta|Alt|Shift)$/.test(e.key))) {
      act('клавиша', elOf(e.target), { key: (e.ctrlKey ? 'Ctrl+' : '') + (e.altKey ? 'Alt+' : '') + (e.shiftKey ? 'Shift+' : '') + e.key });
    }
  }), true);
  var typing = new WeakMap();
  function typed(el, final) {
    clearTimeout(typing.get(el));
    var hidden = el.type === 'password' || SECRET.test([el.name, el.id, el.autocomplete, name(el)].join(' '));
    var v = el.type === 'checkbox' || el.type === 'radio' ? el.checked : el.type === 'file' ? 'файлов: ' + (el.files ? el.files.length : 0) : el.isContentEditable ? el.innerText : el.value;
    act(final ? 'изменил поле' : 'ввод', el, { value: hidden ? '***' : isPrivate(el) ? '(почта, знаков ' + String(v).length + ')' : typeof v === 'string' ? cut(v, 300) : v });
  }
  window.addEventListener('input', safe(function (e) {
    var el = elOf(e.target); if (!el) return;
    clearTimeout(typing.get(el));
    typing.set(el, setTimeout(safe(function () { typed(el, false); }), 600));
  }), true);
  window.addEventListener('change', safe(function (e) { var el = elOf(e.target); if (el) typed(el, true); }), true);
  var scrolls = new WeakMap();
  window.addEventListener('scroll', safe(function (e) {
    var el = e.target === document ? document.documentElement : e.target;
    clearTimeout(scrolls.get(el));
    scrolls.set(el, setTimeout(safe(function () { put('прокрутка', { el: what(el), where: place(el), top: Math.round(el.scrollTop), left: Math.round(el.scrollLeft) }); }), 300));
  }), true);

  // ---------- что изменилось на экране ----------
  var added = [], removed = [], texts = [], states = [], changes = 0, since = 0, quiet = 0;
  function nodeText(node) { return cut(node.nodeType === 3 ? node.data : node.nodeType === 1 && !/^(SCRIPT|STYLE|svg|path)$/.test(node.tagName) ? node.textContent : '', 240); }
  var STATES = ['aria-expanded', 'aria-selected', 'aria-checked', 'aria-pressed', 'aria-hidden', 'aria-busy', 'aria-invalid', 'disabled', 'data-state', 'open'];
  var seen = new MutationObserver(safe(function (list) {
    if (!since) since = Date.now();
    changes += list.length;
    for (var i = 0; i < list.length; i++) {
      var m = list[i], host = elOf(m.target);
      if (host && /^(SCRIPT|STYLE)$/.test(host.tagName)) continue;
      if (m.type === 'characterData') {
        if (texts.length < 40 && host && !isPrivate(host)) texts.push([place(host), cut(m.oldValue, 120), cut(m.target.data, 120)]);
      } else if (m.type === 'attributes') {
        if (states.length < 40 && host) {
          var now = host.getAttribute(m.attributeName);
          if (now !== m.oldValue) states.push([place(host), what(host) + ' ' + (isPrivate(host) ? '' : name(host)), m.attributeName, m.oldValue, now]);
        }
      } else {
        for (var j = 0; j < m.addedNodes.length && added.length < 40; j++) { var a = nodeText(m.addedNodes[j]); if (a && host && !isPrivate(host)) added.push([place(host), a]); }
        for (j = 0; j < m.removedNodes.length && removed.length < 40; j++) { var r = nodeText(m.removedNodes[j]); if (r && host && !isPrivate(host)) removed.push([place(host), r]); }
      }
    }
    settle();
  }));
  function settle() {
    clearTimeout(quiet);
    // Непрерывная анимация не должна откладывать запись бесконечно
    if (since && Date.now() - since > 2500) { quiet = setTimeout(report, 0); return; }
    quiet = setTimeout(report, 350);
  }
  var windows = {};
  var report = safe(function () {
    if (changes) put('экран', { took: Date.now() - since, count: changes, added: added.length ? added : undefined, removed: removed.length ? removed : undefined, text: texts.length ? texts : undefined, state: states.length ? states : undefined });
    added = []; removed = []; texts = []; states = []; changes = 0; since = 0;
    var now = {}, list = document.querySelectorAll('[data-win]');
    for (var i = 0; i < list.length; i++) {
      var w = list[i], id = w.getAttribute('data-win') || String(i), r = box(w);
      if (shown(r)) now[id] = winTitle(w) + ' ' + r.join(',') + ' z' + getComputedStyle(w).zIndex;
    }
    if (JSON.stringify(now) !== JSON.stringify(windows)) { windows = now; put('окна', { list: Object.keys(now).map(function (k) { return now[k]; }) }); }
    check();
  });

  // ---------- наезды, обрезанный текст, выход за край ----------
  var known = {}, lastCheck = 0, checkTimer = 0;
  function issue(kind, el, extra) {
    var key = kind + '|' + place(el) + '|' + what(el) + '|' + name(el) + '|' + innerWidth;
    if (known[key]) return;
    known[key] = 1;
    var d = { kind: kind, el: what(el), name: isPrivate(el) ? '(почта)' : name(el), where: place(el), box: box(el) };
    for (var k in extra) d[k] = extra[k];
    put('вид', d);
  }
  function check() {
    clearTimeout(checkTimer);
    var wait = 1500 - (Date.now() - lastCheck);
    checkTimer = setTimeout(function () { (window.requestIdleCallback || setTimeout)(safe(look)); }, Math.max(0, wait));
  }
  /** Прокручено за край своего списка — это не наезд */
  function scrolledAway(el, x, y) {
    for (var p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      if (getComputedStyle(p).overflow === 'visible') continue;
      var r = p.getBoundingClientRect();
      if (x < r.left || x > r.right || y < r.top || y > r.bottom) return true;
    }
    return false;
  }
  function look() {
    lastCheck = Date.now();
    if (document.hidden || press) return;
    var started = performance.now();
    var list = document.querySelectorAll('button,a,input,select,textarea,[role=tab],[role=menuitem],h1,h2,h3,th,label');
    for (var i = 0; i < list.length && i < 1500; i++) {
      if (performance.now() - started > 25) break;
      var el = list[i], r = box(el);
      if (!shown(r) || r[0] > innerWidth || r[1] > innerHeight || r[0] + r[2] < 0 || r[1] + r[3] < 0) continue;
      if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      if (!/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && el.scrollWidth > el.clientWidth + 2 && el.clientWidth > 0 && getComputedStyle(el).overflowX !== 'visible') issue('текст обрезан', el, { need: el.scrollWidth, has: el.clientWidth });
      var x = r[0] + r[2] / 2, y = r[1] + r[3] / 2;
      if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) { issue('за краем экрана', el, { screen: [innerWidth, innerHeight] }); continue; }
      if (scrolledAway(el, x, y)) continue;
      var top = document.elementFromPoint(x, y);
      if (!top || el === top || el.contains(top) || top.contains(el) || (el.labels && [].some.call(el.labels, function (l) { return l.contains(top); }))) continue;
      // Другое окно, меню или диалог сверху — обычное дело; важно, когда мешает сосед
      if (winOf(top) !== winOf(el)) continue;
      var over = top.closest('[role=dialog],[role=menu],[role=listbox],[aria-modal]');
      if (over && !over.contains(el)) continue;
      issue('закрыт другим', el, { by: what(top) + ' ' + (isPrivate(top) ? '' : name(top)), byBox: box(top) });
    }
    var wins = document.querySelectorAll('[data-win]');
    for (i = 0; i < wins.length; i++) {
      var b = box(wins[i]);
      if (shown(b) && (b[0] < -2 || b[1] < -2 || b[0] + b[2] > innerWidth + 2 || b[1] + b[3] > innerHeight + 2)) issue('окно за краем', wins[i], { screen: [innerWidth, innerHeight] });
    }
  }

  // ---------- скачки, подвисания, ошибки ----------
  function watch(type, fn, more) {
    try {
      var o = { type: type, buffered: true };
      for (var k in more) o[k] = more[k];
      new PerformanceObserver(safe(function (l) { l.getEntries().forEach(fn); })).observe(o);
    } catch (e) { /* браузер такого не умеет */ }
  }
  watch('layout-shift', function (e) {
    if (e.value < 0.002) return;
    put('скачок', { value: Math.round(e.value * 1000) / 1000, afterInput: e.hadRecentInput, parts: (e.sources || []).slice(0, 5).map(function (s) {
      var el = elOf(s.node), p = s.previousRect, c = s.currentRect;
      return { el: el ? what(el) : '', name: el && !isPrivate(el) ? name(el) : '', where: el ? place(el) : '', from: [p.x, p.y, p.width, p.height].map(Math.round), to: [c.x, c.y, c.width, c.height].map(Math.round) };
    }) });
  });
  watch('longtask', function (e) { if (e.duration >= 120) put('подвисание', { ms: Math.round(e.duration) }); });
  watch('event', function (e) { if (/^(click|keydown|pointerup)$/.test(e.name)) put('медленный отклик', { on: e.name, ms: Math.round(e.duration), el: e.target ? what(e.target) + ' ' + (isPrivate(e.target) ? '' : name(e.target)) : '' }); }, { durationThreshold: 200 });
  window.addEventListener('error', safe(function (e) {
    if (e.target && e.target !== window && e.target.tagName) put('не загрузилось', { el: what(e.target), url: cut(e.target.src || e.target.href, 200) });
    else put('ошибка', { text: cut(e.message, 500), at: e.filename + ':' + e.lineno, stack: cut(e.error && e.error.stack, 1500) });
  }), true);
  window.addEventListener('unhandledrejection', safe(function (e) { put('ошибка', { text: cut(e.reason && e.reason.message || e.reason, 500), stack: cut(e.reason && e.reason.stack, 1500) }); }), true);
  ['error', 'warn'].forEach(function (level) {
    var real = console[level];
    console[level] = function () {
      try { put('консоль', { level: level, text: cut([].map.call(arguments, function (a) { return a instanceof Error ? a.message + ' ' + a.stack : typeof a === 'object' ? JSON.stringify(a) : String(a); }).join(' '), 1200) }); } catch (e) { /* то же */ }
      return real.apply(console, arguments);
    };
  });

  // ---------- запросы и ответы ----------
  var answers = {};
  function body(text, url) {
    if (!text) return undefined;
    if (CLOSED_URL.test(url)) return '(скрыто, знаков ' + text.length + ')';
    if (text.length > 20000) return cut(text.replace(/("[^"]*(?:pass|token|secret|key|cookie|url)[^"]*"\s*:\s*)"[^"]*"/gi, '$1"***"'), 3000);
    try { return JSON.parse(text); } catch (e) { return cut(text, 600); }
  }
  window.fetch = function (input, init) {
    var url = '', method = 'GET', sent, started = Date.now(), from = action;
    try {
      url = String(input && input.url || input).replace(location.origin, '');
      method = (init && init.method || input && input.method || 'GET').toUpperCase();
      sent = init && typeof init.body === 'string' ? init.body : init && init.body ? '[' + Object.prototype.toString.call(init.body) + ']' : '';
    } catch (e) { /* то же */ }
    var p = realFetch(input, init);
    if (QUIET_URL.test(url)) return p;
    var done = safe(function (res, text) {
      var key = method + url + (sent && sent.length < 2000 ? sent : ''), same = text !== undefined && answers[key] === text;
      if (text !== undefined && text.length < 400000) answers[key] = text;
      put('запрос', { from: from, method: method, url: cut(url.split('?')[0], 200), query: CLOSED_URL.test(url) ? undefined : cut(url.split('?')[1], 300), status: res.status, ms: Date.now() - started, sent: method === 'GET' ? undefined : body(sent, url), same: same || undefined, got: same ? undefined : body(text, url), size: text && text.length });
    });
    p.then(function (res) {
      try {
        if (/json/.test(res.headers.get('content-type') || '') && Number(res.headers.get('content-length') || 0) < 3000000) res.clone().text().then(function (t) { done(res, t); }, function () { done(res); });
        else done(res);
      } catch (e) { /* то же */ }
    }, function (err) { try { put('запрос', { from: from, method: method, url: cut(url.split('?')[0], 200), failed: cut(err && err.message, 200), aborted: err && err.name === 'AbortError' || undefined, ms: Date.now() - started }); } catch (e) { /* то же */ } });
    return p;
  };
  var open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url) {
    try {
      var x = this, started = Date.now(), from = action;
      if (!/socket\.io/.test(url) && !QUIET_URL.test(url)) x.addEventListener('loadend', safe(function () { put('запрос', { from: from, method: method, url: cut(String(url).split('?')[0], 200), status: x.status, ms: Date.now() - started, xhr: true }); }));
    } catch (e) { /* то же */ }
    return open.apply(this, arguments);
  };

  // ---------- страница ----------
  ['pushState', 'replaceState'].forEach(function (k) {
    var real = history[k];
    history[k] = function () { var r = real.apply(this, arguments); try { put('адрес', { url: location.pathname + location.hash }); } catch (e) { /* то же */ } return r; };
  });
  var sizeTimer = 0;
  window.addEventListener('resize', safe(function () { clearTimeout(sizeTimer); sizeTimer = setTimeout(function () { action++; put('размер', { w: innerWidth, h: innerHeight, dpr: devicePixelRatio }); settle(); }, 300); }));
  document.addEventListener('visibilitychange', safe(function () { put('вкладка', { visible: !document.hidden }); if (document.hidden) flush(true); }));
  window.addEventListener('pagehide', function () { flush(true); });
  put('начало', { url: location.pathname + location.hash, w: innerWidth, h: innerHeight, dpr: devicePixelRatio, agent: navigator.userAgent });
  seen.observe(document, { subtree: true, childList: true, characterData: true, characterDataOldValue: true, attributes: true, attributeOldValue: true, attributeFilter: STATES });
})();
