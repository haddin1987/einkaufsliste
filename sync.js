/* Sync-Modul: gleicht die lokale Einkaufsliste mit Firebase ab.
   Prinzip: Jeder Eintrag (Liste, Artikel, Verlauf, Supermarkt, Kategorien) ist ein eigenes Dokument.
   Pro Eintrag gewinnt die neueste Änderung. Offline-Änderungen werden vom Firebase-SDK vorgehalten. */
(function (root) {
  'use strict';

  function hash(str) {
    var h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (var i = 0; i < str.length; i++) {
      var ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  }

  var PRIO = { list: 0, market: 1, cats: 2, item: 3, hist: 4, dish: 5, meal: 6 };

  function snapshot(S) {
    var m = new Map();
    m.set('cats', { cats: S.cats.slice(), ren: S.catRen || {} });
    S.markets.forEach(function (mk) {
      m.set('market:' + mk.id, { name: mk.name, order: mk.order.slice() });
    });
    S.lists.forEach(function (l) {
      m.set('list:' + l.id, { name: l.name, ord: l.ord || 0 });
      l.items.forEach(function (i) {
        var it = { name: i.name, cat: i.cat, qty: i.qty || '', doneAt: i.doneAt || null, t: i.t || 0 };
        if (i.by) it.by = i.by; // wer den Artikel eingetragen hat (nur wenn bekannt, damit alte Einträge unverändert bleiben)
        m.set('item:' + l.id + ':' + i.id, it);
      });
      l.history.forEach(function (x) {
        m.set('hist:' + l.id + ':' + x.name.toLowerCase(), { name: x.name, cat: x.cat, qty: x.qty || '', last: x.last || 0, n: x.n || 0 });
      });
    });
    (S.dishes || []).forEach(function (d) {
      m.set('dish:' + d.id, { name: d.name, ingr: (d.ingr || []).map(function (g) { return { name: g.name, qty: g.qty || '', cat: g.cat }; }), eaten: d.eaten || {} });
    });
    (S.meals || []).forEach(function (x) {
      m.set('meal:' + x.id, { wk: x.wk || null, day: x.day, slot: x.slot == null ? null : x.slot, text: x.text, dishId: x.dishId || null, t: x.t || 0 });
    });
    return m;
  }

  function parse(key) {
    var i = key.indexOf(':');
    if (i < 0) return { type: key };
    var type = key.slice(0, i), rest = key.slice(i + 1), j;
    if (type === 'item') { j = rest.indexOf(':'); return { type: type, lid: rest.slice(0, j), iid: rest.slice(j + 1) }; }
    if (type === 'hist') { j = rest.indexOf(':'); return { type: type, lid: rest.slice(0, j), low: rest.slice(j + 1) }; }
    return { type: type, id: rest };
  }

  function listById(S, id) { return S.lists.find(function (l) { return l.id === id; }); }

  // Schreibt einen Eintrag (data) in den lokalen Zustand oder löscht ihn (data === null).
  function apply(S, key, data) {
    var p = parse(key), i, l;
    if (p.type === 'cats') {
      if (data && Array.isArray(data.cats)) {
        S.cats = data.cats.slice();
        if (S.cats.indexOf('Sonstiges') < 0) S.cats.push('Sonstiges');
        if (data.ren) S.catRen = Object.assign({}, data.ren);
      }
      return;
    }
    if (p.type === 'market') {
      i = S.markets.findIndex(function (m) { return m.id === p.id; });
      if (!data) { if (i >= 0 && S.markets.length > 1) S.markets.splice(i, 1); return; }
      if (i >= 0) { S.markets[i].name = data.name; S.markets[i].order = data.order.slice(); }
      else S.markets.push({ id: p.id, name: data.name, order: data.order.slice() });
      return;
    }
    if (p.type === 'dish' || p.type === 'meal') {
      var arr = p.type === 'dish' ? (S.dishes || (S.dishes = [])) : (S.meals || (S.meals = []));
      i = arr.findIndex(function (x) { return x.id === p.id; });
      if (!data) { if (i >= 0) arr.splice(i, 1); return; }
      if (i >= 0) Object.assign(arr[i], data); else arr.push(Object.assign({ id: p.id }, data));
      return;
    }
    if (p.type === 'list') {
      i = S.lists.findIndex(function (x) { return x.id === p.id; });
      if (!data) { if (i >= 0 && S.lists.length > 1) S.lists.splice(i, 1); return; }
      if (i >= 0) { S.lists[i].name = data.name; S.lists[i].ord = data.ord || 0; }
      else S.lists.push({ id: p.id, name: data.name, ord: data.ord || 0, items: [], history: [] });
      S.lists.sort(function (a, b) { return (a.ord || 0) - (b.ord || 0); });
      return;
    }
    if (p.type === 'item') {
      l = listById(S, p.lid);
      if (!l && data) { l = { id: p.lid, name: 'Liste', items: [], history: [] }; S.lists.push(l); }
      if (!l) return;
      i = l.items.findIndex(function (x) { return x.id === p.iid; });
      if (!data) { if (i >= 0) l.items.splice(i, 1); return; }
      if (i >= 0) Object.assign(l.items[i], data);
      else l.items.push(Object.assign({ id: p.iid }, data));
      return;
    }
    if (p.type === 'hist') {
      l = listById(S, p.lid);
      if (!l && data) { l = { id: p.lid, name: 'Liste', items: [], history: [] }; S.lists.push(l); }
      if (!l) return;
      i = l.history.findIndex(function (x) { return x.name.toLowerCase() === p.low; });
      if (!data) { if (i >= 0) l.history.splice(i, 1); return; }
      if (i >= 0) Object.assign(l.history[i], data); else l.history.push(Object.assign({}, data));
      l.history.sort(function (a, b) { return (b.last || 0) - (a.last || 0); });
    }
  }

  function fixSelection(S) {
    if (!S.lists.some(function (l) { return l.id === S.list; })) S.list = S.lists[0].id;
    if (!S.markets.some(function (m) { return m.id === S.market; })) S.market = S.markets[0].id;
  }

  var AUTH_TEXT = {
    'auth/invalid-credential': 'E-Mail oder Passwort stimmt nicht.',
    'auth/wrong-password': 'E-Mail oder Passwort stimmt nicht.',
    'auth/user-not-found': 'E-Mail oder Passwort stimmt nicht.',
    'auth/invalid-email': 'Die E-Mail-Adresse ist ungültig.',
    'auth/too-many-requests': 'Zu viele Versuche. Bitte später erneut probieren.',
    'auth/network-request-failed': 'Keine Verbindung. Zum Anmelden wird Internet gebraucht.',
    'auth/unauthorized-domain': 'Diese Webadresse ist in Firebase nicht freigegeben (Authentication → Einstellungen → Autorisierte Domains).',
    'auth/operation-not-allowed': 'E-Mail/Passwort-Anmeldung ist in Firebase nicht aktiviert.',
    'auth/user-disabled': 'Dieses Konto ist deaktiviert.'
  };

  function createSync(opts) {
    var FB = opts.adapter;
    var getS = opts.getState;
    var storage = opts.storage;
    var onChange = opts.onChange || function () {};
    var onStatus = opts.onStatus || function () {};
    var now = opts.now || function () { return Date.now(); };

    var saved = storage.get() || {};
    var configured = !!(FB && FB.configured);
    if (saved.projectId && FB && saved.projectId !== FB.projectId) saved = {};
    var meta = saved.meta || {};
    var initialDone = !!saved.initialDone;
    var maxU = saved.maxU || 0;
    // Jedes Gerät hat eine feste Kennzahl (0-999), damit zwei Geräte nie exakt denselben Zeitstempel erzeugen.
    var tag = saved.tag != null ? saved.tag : (opts.deviceTag != null ? opts.deviceTag : Math.floor(Math.random() * 1000));
    function nextU() {
      var base = now() * 1000 + tag;
      var min = Math.floor(maxU / 1000) * 1000 + tag;
      if (min <= maxU) min += 1000;
      return Math.max(base, min);
    }

    var user = null, unsub = null, timer = null, started = false;
    var info = { fromCache: true, pending: false };
    var failStreak = 0, errorText = '', authKnown = false;

    function persist() {
      storage.set({ projectId: FB ? FB.projectId : '', meta: meta, initialDone: initialDone, maxU: maxU, tag: tag });
    }

    function online() { return typeof navigator === 'undefined' || navigator.onLine !== false; }

    function status() {
      if (!configured) return 'local';
      if (!authKnown) return 'starting';
      if (!user) return 'loggedout';
      if (errorText) return 'error';
      if (info.fromCache || !online()) return 'offline';
      if (info.pending) return 'syncing';
      return 'ok';
    }
    function emitStatus() { onStatus({ state: status(), user: user, error: errorText }); }

    function docId(key) { return encodeURIComponent(key); }

    function applyRemote(recs) {
      var S = getS(), touched = [], changed = false;
      recs.sort(function (a, b) { return (PRIO[parse(a.k).type] || 9) - (PRIO[parse(b.k).type] || 9); });
      recs.forEach(function (r) {
        if (!r || typeof r.k !== 'string') return;
        if (r.u > maxU) maxU = r.u;
        var m = meta[r.k];
        if (m && m.u >= r.u) return;
        var data = null;
        if (!r.x) { try { data = JSON.parse(r.d); } catch (e) { return; } }
        apply(S, r.k, data);
        touched.push({ k: r.k, u: r.u });
        changed = true;
      });
      if (touched.length) {
        fixSelection(S);
        var snap = snapshot(S);
        touched.forEach(function (t) {
          var d = snap.get(t.k);
          meta[t.k] = { u: t.u, h: d ? hash(JSON.stringify(d)) : null, del: !d };
        });
        persist();
      }
      return changed;
    }

    function pushDiff() {
      if (!user || !initialDone) return;
      var S = getS(), snap = snapshot(S), t = nextU(), out = [];
      snap.forEach(function (d, k) {
        var js = JSON.stringify(d), h = hash(js), m = meta[k];
        if (!m || m.del || m.h !== h) {
          meta[k] = { u: t, h: h, del: false };
          out.push({ k: k, d: js, u: t, x: false });
        }
      });
      Object.keys(meta).forEach(function (k) {
        var m = meta[k];
        if (!m.del && !snap.has(k)) {
          meta[k] = { u: t, h: null, del: true };
          out.push({ k: k, d: 'null', u: t, x: true });
        }
      });
      if (!out.length) return;
      maxU = Math.max(maxU, t);
      persist();
      out.forEach(function (r) {
        var p;
        try { p = FB.write(docId(r.k), r); } catch (e) { p = Promise.reject(e); }
        Promise.resolve(p).then(function () {
          failStreak = 0;
          if (errorText) { errorText = ''; emitStatus(); }
        }).catch(function () {
          failStreak++;
          if (failStreak >= 3) { errorText = 'Speichern wird abgelehnt. Bitte die Firestore-Regeln prüfen.'; emitStatus(); }
        });
      });
    }

    function onDocs(recs, i) {
      info = i || info;
      var changed = applyRemote(recs);
      if (!info.fromCache && !initialDone) { initialDone = true; persist(); }
      if (!info.fromCache && errorText && errorText.indexOf('Berechtigung') === 0) errorText = '';
      if (changed) onChange();
      pushDiff();
      emitStatus();
    }

    function onListenError(e) {
      var code = e && e.code || '';
      if (code === 'permission-denied') errorText = 'Keine Berechtigung. Bitte E-Mail-Adresse in den Firestore-Regeln prüfen.';
      else if (code === 'unauthenticated') errorText = '';
      else info = { fromCache: true, pending: info.pending };
      emitStatus();
    }

    function startListening() {
      stopListening();
      info = { fromCache: true, pending: false };
      unsub = FB.listen(onDocs, onListenError);
    }
    function stopListening() {
      if (unsub) { try { unsub(); } catch (e) {} unsub = null; }
    }

    function touch() {
      if (!configured || !user || !initialDone) return;
      clearTimeout(timer);
      timer = setTimeout(pushDiff, opts.debounceMs == null ? 250 : opts.debounceMs);
    }

    function start() {
      if (!configured || started) { emitStatus(); return; }
      started = true;
      try { FB.init(); } catch (e) { configured = false; emitStatus(); return; }
      FB.onAuth(function (u) {
        user = u;
        authKnown = true;
        errorText = '';
        if (u) startListening(); else { stopListening(); info = { fromCache: true, pending: false }; }
        emitStatus();
      });
      if (typeof window !== 'undefined' && window.addEventListener) {
        window.addEventListener('online', emitStatus);
        window.addEventListener('offline', emitStatus);
      }
    }

    function signIn(email, pw) {
      return Promise.resolve(FB.signIn(String(email).trim(), pw)).catch(function (e) {
        var msg = AUTH_TEXT[e && e.code] || ('Anmeldung fehlgeschlagen' + (e && e.code ? ' (' + e.code + ')' : '') + '.');
        throw new Error(msg);
      });
    }
    function signOut() { return Promise.resolve(FB.signOut()); }

    return {
      start: start, touch: touch, signIn: signIn, signOut: signOut,
      configured: function () { return configured; },
      getStatus: function () { return { state: status(), user: user, error: errorText }; },
      _internals: { snapshot: snapshot, meta: function () { return meta; }, pushDiff: pushDiff }
    };
  }

  var api = { createSync: createSync, snapshot: snapshot, apply: apply, hash: hash };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.createSync = createSync;
})(typeof window !== 'undefined' ? window : globalThis);
