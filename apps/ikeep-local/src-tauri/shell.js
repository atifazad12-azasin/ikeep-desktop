// Desktop-only overlay (injected by Tauri into every page): Backup / Restore + Cloud Sync panels. The ERP web app is not modified.
(function () {
  if (window.top !== window || window.__ikeepShell) return;
  window.__ikeepShell = true;
  var inv = function (c, a) { return window.__TAURI__.core.invoke(c, a); };
  var el = function (t, css, txt) { var e = document.createElement(t); if (css) e.style.cssText = css; if (txt != null) e.textContent = txt; return e; };
  var busy = false;

  function mount() {
    if (/launcher\.html$/.test(location.pathname)) return;
    var btn = el('button', 'position:fixed;right:14px;bottom:14px;z-index:2147483000;padding:7px 12px;border:0;border-radius:999px;background:#0a3868;color:#fff;font:600 12px system-ui,sans-serif;opacity:.85;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.3)', 'Backup');
    btn.onmouseenter = function () { btn.style.opacity = 1; };
    btn.onmouseleave = function () { btn.style.opacity = .85; };
    btn.onclick = openPanel;
    document.body.appendChild(btn);
    var sb = el('button', 'position:fixed;right:14px;bottom:50px;z-index:2147483000;padding:7px 12px;border:0;border-radius:999px;background:#0a3868;color:#fff;font:600 12px system-ui,sans-serif;opacity:.85;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.3)', 'Cloud Sync');
    sb.onmouseenter = function () { sb.style.opacity = 1; };
    sb.onmouseleave = function () { sb.style.opacity = .85; };
    sb.onclick = openSync;
    document.body.appendChild(sb);
    setTimeout(checkUpdate, 8000);
  }

  function fmtSize(b) { return b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB'; }
  var LABELS = { manual: 'Manual', auto: 'Auto (daily)', prerestore: 'Restore se pehle' };

  function openPanel() {
    var ov = el('div', 'position:fixed;inset:0;z-index:2147483001;background:rgba(16,24,40,.55);display:flex;align-items:center;justify-content:center;font:14px system-ui,sans-serif;color:#101828');
    var box = el('div', 'width:560px;max-width:92vw;max-height:84vh;overflow:auto;background:#fff;border-radius:14px;padding:22px;box-shadow:0 24px 48px rgba(0,0,0,.3)');
    var head = el('div', 'display:flex;justify-content:space-between;align-items:center;margin-bottom:6px');
    head.appendChild(el('h3', 'margin:0;font-size:17px', 'Data Backup / Restore'));
    var x = el('button', 'border:0;background:none;font-size:20px;cursor:pointer;color:#667085', '\u00d7');
    x.onclick = function () { if (!busy) ov.remove(); };
    head.appendChild(x); box.appendChild(head);
    box.appendChild(el('p', 'margin:0 0 14px;color:#667085;font-size:13px', 'Roz ek automatic backup banta hai (aakhri 7 rakhe jate hain). Restore se pehle current data ka safety backup khud ban jata hai.'));
    var row = el('div', 'display:flex;gap:8px;margin-bottom:14px');
    var mk = el('button', 'flex:1;padding:10px;border:0;border-radius:8px;background:#1170ac;color:#fff;font-weight:600;cursor:pointer', 'Abhi backup banayein');
    var op = el('button', 'padding:10px 14px;border:1px solid #d0d5dd;border-radius:8px;background:#fff;cursor:pointer', 'Folder kholein');
    row.appendChild(mk); row.appendChild(op); box.appendChild(row);
    var msg = el('div', 'margin-bottom:10px;font-size:13px;display:none');
    box.appendChild(msg);
    var list = el('div'); box.appendChild(list);
    ov.appendChild(box); document.body.appendChild(ov);

    function say(t, bad) { msg.style.display = 'block'; msg.style.color = bad ? '#b42318' : '#067647'; msg.style.whiteSpace = 'pre-wrap'; msg.textContent = t; }
    function lock(on, t) { busy = on; mk.disabled = on; list.style.opacity = on ? .5 : 1; list.style.pointerEvents = on ? 'none' : ''; if (t) say(t); }

    function refresh() {
      inv('backup_list').then(function (rows) {
        list.textContent = '';
        if (!rows.length) { list.appendChild(el('div', 'color:#667085;padding:8px 0', 'Abhi koi backup nahi.')); return; }
        rows.forEach(function (b) {
          var r = el('div', 'display:flex;align-items:center;justify-content:space-between;padding:9px 0;border-top:1px solid #eaecf0');
          var t = el('div');
          t.appendChild(el('div', 'font-weight:600', new Date(b.created * 1000).toLocaleString()));
          t.appendChild(el('div', 'font-size:12px;color:#667085', (LABELS[b.label] || b.label) + ' \u00b7 ' + fmtSize(b.size)));
          var rb = el('button', 'padding:6px 12px;border:1px solid #d0d5dd;border-radius:8px;background:#fff;cursor:pointer', 'Restore');
          rb.onclick = function () {
            if (!window.confirm('Is backup (' + new Date(b.created * 1000).toLocaleString() + ') par wapas jayen?\n\nIs ke baad ka data hat jayega (safety backup khud ban jayega).')) return;
            lock(true, 'Restore ho raha hai, band na karein...');
            inv('backup_restore', { name: b.name }).then(function () { busy = false; location.replace('/'); })
              .catch(function (e) { lock(false); say(String(e), true); refresh(); });
          };
          r.appendChild(t); r.appendChild(rb); list.appendChild(r);
        });
      }).catch(function (e) { say(String(e), true); });
    }
    mk.onclick = function () {
      lock(true, 'Backup ban raha hai...');
      inv('backup_create').then(function () { lock(false); say('Backup ban gaya.'); refresh(); })
        .catch(function (e) { lock(false); say(String(e), true); });
    };
    op.onclick = function () { inv('backup_open_folder').catch(function (e) { say(String(e), true); }); };
    refresh();
  }


  // ---------------- Cloud sync (master data) ----------------
  var ORDER = ['categories', 'units', 'warehouses', 'customers', 'suppliers', 'products', 'employees'];
  var JWT = /^eyJ[\w-]+\.[\w-]+\.[\w-]+$/;

  function localToken() {
    var best = null;
    function take(v) {
      if (typeof v !== 'string' || !JWT.test(v)) return;
      try {
        var p = JSON.parse(atob(v.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
        if (p.exp && p.exp * 1000 < Date.now()) return;
        if (!best || (p.iat || 0) > best.iat) best = { t: v, iat: p.iat || 0 };
      } catch (e) { /* ignore */ }
    }
    [window.localStorage, window.sessionStorage].forEach(function (st) {
      try {
        for (var i = 0; i < st.length; i++) {
          var raw = st.getItem(st.key(i)); take(raw);
          try { var o = JSON.parse(raw); if (o && typeof o === 'object') Object.keys(o).forEach(function (k) { take(o[k]); if (o[k] && typeof o[k] === 'object') Object.keys(o[k]).forEach(function (k2) { take(o[k][k2]); }); }); } catch (e) { /* not json */ }
        }
      } catch (e) { /* storage blocked */ }
    });
    return best && best.t;
  }

  function lreq(base, tok, method, path, body) {
    return fetch(base + path, { method: method, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok }, body: body ? JSON.stringify(body) : undefined })
      .then(function (r) { return r.json().catch(function () { return null; }).then(function (j) { return { status: r.status, body: j }; }); });
  }
  function errOf(r) { var m = r.body && r.body.message; return (Array.isArray(m) ? m.join(', ') : m) || ('HTTP ' + r.status); }

  // dir: 'down' = cloud -> local, 'up' = local -> cloud. Pull changes from the source, push them to the destination.
  async function runSync(dir, say) {
    var base = (await inv('stack_info')).apiBase, tok = localToken();
    if (!tok) throw new Error('Pehle local app mein login karein, phir sync chalayen.');
    var cloud = function (m, p, b) { return inv('cloud_request', { method: m, path: p, body: b || null }); };
    var local = function (m, p, b) { return lreq(base, tok, m, p, b); };
    var src = dir === 'down' ? cloud : local, dst = dir === 'down' ? local : cloud;
    var st = await inv('cloud_store_get'), cur = st.cursors || {};
    var tot = { applied: 0, stale: 0, rejected: 0, errs: [] };
    for (var n = 0; n < ORDER.length; n++) {
      var ent = ORDER[n], key = dir + ':' + ent;
      for (;;) {
        say('Sync ho raha hai: ' + ent + ' ...');
        var c = {}; if (cur[key]) c[ent] = cur[key];
        var r = await src('GET', '/sync/changes?entities=' + ent + '&limit=200&cursors=' + encodeURIComponent(JSON.stringify(c)));
        if (r.status === 401) throw new Error(dir === 'down' || r.cloud ? 'Cloud login expire ho gaya - Unlink karke dobara link karein.' : 'Local login expire - app mein dobara login karein.');
        if (r.status >= 400) throw new Error(ent + ': ' + errOf(r));
        var ch = r.body && r.body.changes && r.body.changes[ent];
        if (!ch || !ch.rows.length) break;
        var ops = ch.rows.map(function (row) {
          var del = !!row.deletedAt;
          return { operation_id: dir + ':' + ent + ':' + row.id + ':' + row.updatedAt, entity: ent, entity_id: row.id, op: del ? 'delete' : 'upsert', payload: del ? { reason: 'Sync' } : row, client_updated_at: row.updatedAt };
        });
        var pr = await dst('POST', '/sync/push', { deviceId: 'desktop-sync', operations: ops });
        if (pr.status === 401) throw new Error(dir === 'down' ? 'Local login expire - app mein dobara login karein.' : 'Cloud login expire ho gaya - Unlink karke dobara link karein.');
        if (pr.status >= 400) throw new Error(ent + ': ' + errOf(pr));
        var res = (pr.body && pr.body.results) || [];
        res.forEach(function (x) {
          if (x.status === 'applied') tot.applied++; else if (x.status === 'stale') tot.stale++;
          else if (x.status === 'rejected') { tot.rejected++; if (x.error && tot.errs.length < 5 && tot.errs.indexOf(ent + ': ' + x.error) < 0) tot.errs.push(ent + ': ' + x.error); }
        });
        if (res.some(function (x) { return x.status === 'error'; })) throw new Error(ent + ': server par temporary error, dobara try karein.');
        cur[key] = ch.cursor;
        await inv('cloud_store_set', { cursors: cur, lastSync: null });
        if (!ch.hasMore) break;
      }
    }
    await inv('cloud_store_set', { cursors: cur, lastSync: new Date().toISOString() });
    return tot;
  }

  function openSync() {
    var ov = el('div', 'position:fixed;inset:0;z-index:2147483001;background:rgba(16,24,40,.55);display:flex;align-items:center;justify-content:center;font:14px system-ui,sans-serif;color:#101828');
    var box = el('div', 'width:520px;max-width:92vw;max-height:84vh;overflow:auto;background:#fff;border-radius:14px;padding:22px;box-shadow:0 24px 48px rgba(0,0,0,.3)');
    var head = el('div', 'display:flex;justify-content:space-between;align-items:center;margin-bottom:6px');
    head.appendChild(el('h3', 'margin:0;font-size:17px', 'Cloud Sync'));
    var x = el('button', 'border:0;background:none;font-size:20px;cursor:pointer;color:#667085', '\u00d7');
    x.onclick = function () { if (!busy) ov.remove(); };
    head.appendChild(x); box.appendChild(head);
    var body = el('div'); box.appendChild(body);
    var msg = el('div', 'margin-top:12px;font-size:13px;white-space:pre-wrap;display:none'); box.appendChild(msg);
    ov.appendChild(box); document.body.appendChild(ov);
    function say(t, bad) { msg.style.display = 'block'; msg.style.color = bad ? '#b42318' : '#067647'; msg.textContent = t; }
    var btnCss = 'width:100%;text-align:left;padding:12px 14px;margin-top:10px;border:1px solid #d0d5dd;border-radius:10px;background:#fff;cursor:pointer;font:inherit';
    var inpCss = 'width:100%;box-sizing:border-box;padding:9px 10px;margin-top:8px;border:1px solid #d0d5dd;border-radius:8px;font:inherit';

    function render() {
      body.textContent = ''; msg.style.display = 'none';
      inv('cloud_status').then(function (s) {
        if (!s.linked) {
          body.appendChild(el('p', 'margin:0 0 6px;color:#667085;font-size:13px', 'Apna cloud (app.ikeeperp.com) account link karein taake data local aur cloud ke darmiyan sync ho sake. Internet chahiye.'));
          var em = el('input', inpCss); em.placeholder = 'Cloud email'; em.type = 'email';
          var pw = el('input', inpCss); pw.placeholder = 'Cloud password'; pw.type = 'password';
          var go = el('button', 'width:100%;margin-top:12px;padding:10px;border:0;border-radius:8px;background:#1170ac;color:#fff;font-weight:600;cursor:pointer', 'Account link karein');
          go.onclick = function () {
            busy = true; go.disabled = true; say('Login ho raha hai...');
            inv('cloud_login', { email: em.value, password: pw.value }).then(function () { busy = false; render(); })
              .catch(function (e) { busy = false; go.disabled = false; say(String(e), true); });
          };
          pw.onkeydown = function (e) { if (e.key === 'Enter') go.onclick(); };
          [em, pw, go].forEach(function (n) { body.appendChild(n); });
          return;
        }
        body.appendChild(el('p', 'margin:0;font-size:13px', 'Linked: ' + (s.name ? s.name + ' \u00b7 ' : '') + s.email));
        body.appendChild(el('p', 'margin:2px 0 4px;color:#667085;font-size:12px', 'Aakhri sync: ' + (s.lastSync ? new Date(s.lastSync).toLocaleString() : 'abhi tak nahi')));
        body.appendChild(el('p', 'margin:6px 0 0;color:#667085;font-size:12px', 'Sync hone wala data: categories, units, warehouses, customers, suppliers, products, employees. Sales/purchase/receipt documents abhi sync nahi hote. Dono taraf se change ho to naya (latest) wala jeet-ta hai.'));
        function dirBtn(title, sub, dir, confirmText) {
          var b = el('button', btnCss); b.appendChild(el('div', 'font-weight:600', title)); b.appendChild(el('div', 'font-size:12px;color:#667085;margin-top:2px', sub));
          b.onclick = function () {
            if (!window.confirm(confirmText)) return;
            busy = true; b.disabled = true; say('Shuru ho raha hai...');
            runSync(dir, say).then(function (t) {
              busy = false; b.disabled = false;
              say('Sync mukammal.\nLag gaye: ' + t.applied + ' \u00b7 purane (skip): ' + t.stale + ' \u00b7 reject: ' + t.rejected + (t.errs.length ? '\n' + t.errs.join('\n') : '') + (dir === 'down' ? '\n\nNaya data dekhne ke liye page refresh karein (F5).' : ''), t.rejected > 0);
              render2(); 
            }).catch(function (e) { busy = false; b.disabled = false; say(String(e && e.message || e), true); });
          };
          body.appendChild(b);
        }
        function render2() { /* keep the result message; just refresh the "last sync" line */ }
        dirBtn('Cloud \u2192 Local (download)', 'Cloud ka data is computer par laayein', 'down', 'Cloud ka data is computer par aayega (naye/badle hue records). Jaari rakhein?');
        dirBtn('Local \u2192 Cloud (upload)', 'Is computer ka data cloud par bhejein', 'up', 'Is computer ka data cloud account mein jayega. Jaari rakhein?');
        var un = el('button', 'margin-top:14px;border:0;background:none;color:#b42318;cursor:pointer;font:inherit;padding:0', 'Account unlink karein');
        un.onclick = function () { if (busy) return; if (window.confirm('Cloud account unlink karein? Sync ki history bhi saaf ho jayegi.')) inv('cloud_logout').then(render); };
        body.appendChild(un);
      }).catch(function (e) { say(String(e), true); });
    }
    render();
  }


  // ---------------- Auto-update banner (release builds) ----------------
  function checkUpdate() {
    inv('update_check').then(function (u) {
      if (!u || !u.available) return;
      var b = el('button', 'position:fixed;right:14px;bottom:86px;z-index:2147483000;padding:8px 14px;border:0;border-radius:999px;background:#067647;color:#fff;font:600 12px system-ui,sans-serif;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.3)', 'Naya update ' + u.version + ' - install karein');
      b.onclick = function () {
        if (busy || !window.confirm('Version ' + u.version + ' install karein?\n\nPehle data ka backup banega, phir app band hokar update hogi aur khud dobara khulegi.')) return;
        busy = true; b.disabled = true; b.textContent = 'Update ho raha hai, band na karein...';
        inv('update_install').catch(function (e) { busy = false; b.disabled = false; b.textContent = 'Update fail: ' + e; });
      };
      document.body.appendChild(b);
    }).catch(function () { /* offline / no feed */ });
  }

  if (document.body) mount(); else document.addEventListener('DOMContentLoaded', mount);
})();
