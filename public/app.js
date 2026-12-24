// Everything here is an extra. The site works with JavaScript off.
(function () {
  'use strict';
  var doc = document;
  var root = doc.documentElement;
  var me = doc.body.dataset.user;
  var csrf = doc.body.dataset.csrf;
  root.classList.add('js');

  function $(sel, from) { return (from || doc).querySelector(sel); }
  function $$(sel, from) { return Array.prototype.slice.call((from || doc).querySelectorAll(sel)); }
  function el(tag, props, kids) {
    var node = Object.assign(doc.createElement(tag), props || {});
    (kids || []).forEach(function (k) { node.append(k); });
    return node;
  }

  // ---- messages at the top of the page ----
  var bar = $('#status');
  function say(text, label, act) {
    bar.textContent = text + ' ';
    if (label) bar.append(el('button', { type: 'button', textContent: label, onclick: act }));
    bar.hidden = false;
  }
  function hush() { bar.hidden = true; }

  // Times are worked out on the phone, so a saved page never calls an old alert "5 min ago".
  function ago(ms) {
    var min = Math.floor((Date.now() - ms) / 60000);
    if (min < 1) return 'Just now';
    if (min < 60) return min + ' min ago';
    if (min < 1440) return Math.floor(min / 60) + ' hr ago';
    if (min < 2880) return 'Yesterday';
    return null;
  }
  $$('time[datetime]').forEach(function (t) {
    var at = Date.parse(t.dateTime);
    t.textContent = ago(at) || new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  });

  var savedAt = Number(root.dataset.saved);
  if (savedAt) say((navigator.onLine ? 'Slow network.' : 'No connection.') + ' Showing the copy saved ' + (ago(savedAt) || new Date(savedAt).toLocaleDateString('en-GB')).toLowerCase() + '.', 'Try again', function () { location.reload(); });
  else if (!navigator.onLine) say('No connection.');
  addEventListener('offline', function () { say('No connection. You can still read saved pages and write notices.'); });
  addEventListener('online', function () { hush(); flush(); });

  // ---- service worker ----
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(function () {});
    navigator.serviceWorker.addEventListener('message', function (e) {
      if (e.data.fresh === location.href && savedAt) say('A newer copy of this page is ready.', 'Show it', function () { location.reload(); });
    });
    // Keep the posting form and the outbox page on the phone, so they open with no signal.
    if (me && navigator.onLine) navigator.serviceWorker.ready.then(function (r) { r.active.postMessage({ keep: ['/new', '/me'] }); });
  }

  // ---- outbox: notices and comments waiting for a connection ----
  function store(mode, work) {
    return new Promise(function (ok, no) {
      if (!window.indexedDB) return no(new Error('no storage'));
      var open = indexedDB.open('outbox', 1);
      open.onupgradeneeded = function () { open.result.createObjectStore('items', { keyPath: 'id', autoIncrement: true }); };
      open.onerror = function () { no(open.error); };
      open.onsuccess = function () {
        var tx = open.result.transaction('items', mode);
        var req = work(tx.objectStore('items'));
        tx.oncomplete = function () { open.result.close(); ok(req.result); };
        tx.onerror = tx.onabort = function () { no(tx.error); };
      };
    });
  }
  function mineWaiting() {
    return store('readonly', function (s) { return s.getAll(); })
      .then(function (all) { return all.filter(function (i) { return i.user === me; }); })
      .catch(function () { return []; });
  }

  // Resolves to {status, data}; rejects only when the network failed.
  function post(url, body) {
    var ctl = new AbortController();
    var timer = setTimeout(function () { ctl.abort(); }, 90000);
    return fetch(url, { method: 'POST', body: body, headers: { 'X-Requested-With': 'fetch' }, credentials: 'same-origin', signal: ctl.signal })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (data) {
          // A gateway error or a login page from the network is not an answer from us.
          if (r.status >= 500 || (!data.ok && !data.errors)) throw new Error('unreachable');
          return { status: r.status, data: data };
        });
      })
      .finally(function () { clearTimeout(timer); });
  }
  function toBody(fields, multipart) {
    var body = multipart ? new FormData() : new URLSearchParams();
    fields.forEach(function (f) { if (f[0] !== '_csrf') body.append(f[0], f[1]); });
    body.append('_csrf', csrf);
    return body;
  }

  var flushing = false;
  function flush() {
    if (flushing || !me || !navigator.onLine) return;
    flushing = true;
    mineWaiting().then(function (items) {
      var sent = 0;
      return items.filter(function (i) { return !i.problem; }).reduce(function (chain, item) {
        return chain.then(function () {
          return post(item.url, toBody(item.fields, item.multipart)).then(function (r) {
            if (r.data.ok) { sent++; return store('readwrite', function (s) { return s.delete(item.id); }); }
            if (r.status === 401 || r.status === 403 || r.status === 429) throw new Error('later');
            item.problem = Object.values(r.data.errors).join(' ');
            return store('readwrite', function (s) { return s.put(item); });
          });
        });
      }, Promise.resolve()).catch(function () {}).then(function () {
        if (sent) say(sent + (sent === 1 ? ' waiting item was' : ' waiting items were') + ' sent.', 'See', function () { location.href = '/me'; });
      });
    }).then(function () { flushing = false; showOutbox(); });
  }

  function showOutbox() {
    mineWaiting().then(function (items) {
      if (items.length && bar.hidden) say(items.length + ' waiting to send.', 'See', function () { location.href = '/me'; });
      var box = $('#outbox');
      if (!box) return;
      box.hidden = !items.length;
      box.textContent = '';
      if (!items.length) return;
      box.append(el('h2', { className: 'sub', textContent: 'Waiting to send' }));
      items.forEach(function (item) {
        var f = Object.fromEntries(item.fields);
        box.append(el('div', { className: 'out' }, [
          el('p', {}, [el('b', { textContent: f.title || 'Comment: ' + f.body })]),
          el('p', { textContent: item.problem ? 'Could not send. ' + item.problem : 'Saved on this phone. It will send when you have a connection and open the app.' }),
          el('button', { className: 'btn quiet danger', textContent: 'Delete', onclick: function () {
            if (confirm('Delete this without sending it?')) store('readwrite', function (s) { return s.delete(item.id); }).then(showOutbox);
          } }),
        ]));
      });
    });
  }
  if (me) { showOutbox(); flush(); }

  // ---- photos are made small on the phone before they use any data ----
  var smallPhoto = null;
  function shrink(file) {
    return new Promise(function (ok) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onerror = function () { URL.revokeObjectURL(url); ok(file); };
      img.onload = function () {
        var k = Math.min(1, 960 / Math.max(img.naturalWidth, img.naturalHeight));
        var c = el('canvas', { width: Math.round(img.naturalWidth * k), height: Math.round(img.naturalHeight * k) });
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        c.toBlob(function (b) { ok(b && b.size < file.size ? b : file); }, 'image/jpeg', 0.72);
      };
      img.src = url;
    });
  }
  var photo = $('#f-photo');
  if (photo) photo.addEventListener('change', function () {
    var file = photo.files[0];
    var info = $('#photo-info');
    smallPhoto = null;
    info.textContent = '';
    if (!file) return;
    info.textContent = 'Making the photo small…';
    smallPhoto = shrink(file).then(function (b) {
      info.textContent = 'Photo ready: ' + Math.round(b.size / 1024) + ' KB (was ' + Math.round(file.size / 1024) + ' KB)';
      return b;
    });
  });

  // ---- sending forms ----
  function showErrors(form, errors) {
    var first;
    $$('.err,.formerr', form).forEach(function (p) {
      var name = p.id.slice(2);
      p.textContent = errors[name] || '';
      var input = form.elements[name];
      if (input && input.setAttribute) {
        if (errors[name]) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
      }
      if (errors[name] && !first) first = input && input.focus ? input : p;
    });
    if (first) { if (first.focus) first.focus(); first.scrollIntoView({ block: 'center' }); }
  }
  $$('form[data-send]').forEach(function (form) {
    form.addEventListener('submit', function (e) {
      if (!window.fetch || !window.AbortController) return;
      e.preventDefault();
      var btn = $('button:not([type=button])', form);
      if (btn.disabled) return;
      var label = btn.textContent;
      var multipart = form.enctype === 'multipart/form-data';
      var url = form.getAttribute('action');
      var fields = [];
      btn.disabled = true;
      btn.textContent = 'Sending…';
      showErrors(form, {});
      Promise.resolve(smallPhoto).then(function (blob) {
        new FormData(form).forEach(function (v, k) {
          if (k !== 'photo') fields.push([k, v]);
        });
        if (blob && photo && form.contains(photo)) fields.push(['photo', blob]);
        return post(url, toBody(fields, multipart));
      }).then(function (r) {
        if (r.data.ok) {
          var here = location.pathname === r.data.url.split('#')[0];
          location.href = r.data.url;
          if (here) location.reload();
          return;
        }
        btn.disabled = false;
        btn.textContent = label;
        showErrors(form, r.data.errors);
      }).catch(function () {
        btn.disabled = false;
        btn.textContent = label;
        if (!form.hasAttribute('data-queue')) return showErrors(form, { form: 'No connection. Your changes are not saved yet. Try again.' });
        return store('readwrite', function (s) { return s.add({ user: me, url: url, multipart: multipart, fields: fields }); }).then(function () {
          // A new id, so the next thing written is not taken for a repeat of this one.
          form.reset();
          newId(form);
          smallPhoto = null;
          say('Saved on this phone. It will send when you have a connection.');
          scrollTo(0, 0);
          if ($('#photo-info')) $('#photo-info').textContent = '';
        }, function () { showErrors(form, { form: 'No connection. Copy your words and try again later.' }); });
      });
    });
  });
  // Pages saved for offline use carry an old id, so always make a fresh one.
  function newId(form) {
    if (!form.elements.client_id || !window.crypto) return;
    form.elements.client_id.value = Array.from(crypto.getRandomValues(new Uint8Array(12)), function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
  }
  $$('form[data-queue]').forEach(newId);

  $$('form[data-confirm]').forEach(function (f) {
    f.addEventListener('submit', function (e) { if (!confirm(f.dataset.confirm)) e.preventDefault(); });
  });
  $$('form[data-auto] select').forEach(function (s) {
    s.addEventListener('change', function () { s.form.submit(); });
  });

  var like = $('form[data-like]');
  if (like && me) like.addEventListener('submit', function (e) {
    e.preventDefault();
    var btn = $('button', like);
    var on = like.elements.on;
    var want = on.value;
    if (btn.disabled) return;
    btn.disabled = true;
    function paint(liked) { btn.classList.toggle('on', liked); btn.setAttribute('aria-pressed', liked); on.value = liked ? '0' : '1'; }
    paint(want === '1');
    post(like.getAttribute('action'), toBody([['on', want]])).then(function (r) {
      if (r.data.login) { location.href = '/login?next=' + encodeURIComponent(location.pathname); return; }
      if (!r.data.ok) throw new Error('no');
      paint(r.data.on);
      $('b', btn).textContent = r.data.count || '';
    }).catch(function () { paint(want !== '1'); say('Your like was not sent. Try again when you have a connection.'); })
      .then(function () { btn.disabled = false; });
  });

  $$('a[data-share]').forEach(function (a) {
    a.addEventListener('click', function (e) {
      if (navigator.share) {
        e.preventDefault();
        navigator.share({ text: a.dataset.title, url: a.dataset.share }).catch(function () {});
      } else if (navigator.clipboard && matchMedia('(hover:hover)').matches) {
        e.preventDefault();
        navigator.clipboard.writeText(a.dataset.share).then(function () { $('span', a).textContent = 'Link copied'; });
      }
    });
  });

  $$('a[data-photo]').forEach(function (a) {
    a.addEventListener('click', function (e) {
      e.preventDefault();
      a.replaceWith(el('img', { className: 'photo', src: a.href, width: a.dataset.w, height: a.dataset.h, alt: 'Photo posted with this notice' }));
    });
  });

  $$('input[data-reveal]').forEach(function (input) {
    var b = el('button', { type: 'button', className: 'link reveal', textContent: 'Show password' });
    b.onclick = function () {
      var show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      b.textContent = show ? 'Hide password' : 'Show password';
    };
    input.after(b);
  });

  // The posting form shows only the boxes that fit the kind of notice.
  var writing = $('form[data-post]');
  if (writing) {
    var fit = function () {
      var kind = $('input[name=category]:checked', writing);
      kind = kind ? kind.value : '';
      $$('[data-for]', writing).forEach(function (n) { n.hidden = n.dataset.for.split(' ').indexOf(kind) < 0; });
      $$('[data-label]', writing).forEach(function (n) { n.textContent = kind === 'jobs' ? n.dataset.labelJobs : n.dataset.label; });
    };
    writing.addEventListener('change', fit);
    writing.addEventListener('reset', function () { setTimeout(fit); });
    fit();
  }

  // ---- phone alerts ----
  function bytes(key) {
    var s = atob(key.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(s, function (c) { return c.charCodeAt(0); });
  }
  var canPush = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  function subscribe(key) {
    return navigator.serviceWorker.ready.then(function (r) {
      return r.pushManager.getSubscription().then(function (s) {
        return s || r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) });
      });
    }).then(function (s) {
      var j = s.toJSON();
      return post('/push/subscribe', toBody([['endpoint', j.endpoint], ['p256dh', j.keys.p256dh], ['auth', j.keys.auth]]));
    }).then(function (r) { if (!r.data.ok) throw new Error('refused'); });
  }
  var box = $('#push');
  if (box && canPush && !savedAt) {
    var text = $('p', box);
    var button = $('button', box);
    var fail = function () { text.textContent = 'Alerts could not be turned on. Check your connection and try again.'; button.disabled = false; };
    if (Notification.permission === 'granted') subscribe(box.dataset.key).catch(function () {});
    else {
      box.hidden = false;
      if (Notification.permission === 'denied') {
        button.hidden = true;
        text.textContent = 'Phone alerts are blocked. Open your browser settings for this site and allow notifications.';
      } else button.onclick = function () {
        button.disabled = true;
        Notification.requestPermission().then(function (p) {
          if (p !== 'granted') { box.hidden = true; return null; }
          return subscribe(box.dataset.key).then(function () { button.hidden = true; text.textContent = 'Phone alerts are on.'; });
        }).catch(fail);
      };
    }
  }
  // Signing out on a shared phone also stops this person's alerts on it.
  var out = $('form[action="/logout"]');
  if (out && canPush) navigator.serviceWorker.getRegistration().then(function (r) { return r && r.pushManager.getSubscription(); }).then(function (s) {
    if (s) out.append(el('input', { type: 'hidden', name: 'endpoint', value: s.endpoint }));
  }).catch(function () {});
})();
