// Desktop-only overlay (injected by Tauri into every page): Backup / Restore + Cloud Sync panels. The ERP web app is not modified.
(function () {
  if (window.top !== window || window.__ikeepShell) return;
  window.__ikeepShell = true;
  var inv = function (c, a) { return window.__TAURI__.core.invoke(c, a); };
  var el = function (t, css, txt) { var e = document.createElement(t); if (css) e.style.cssText = css; if (txt != null) e.textContent = txt; return e; };
  var busy = false;
  var secondPc = false; // true when this computer is connected to a main computer (LAN)

  // Professional confirm dialog (replaces the browser's "tauri.localhost says" box).
  function askConfirm(title, text, okLabel, danger) {
    return new Promise(function (resolve) {
      var ov = el('div', 'position:fixed;inset:0;z-index:2147483002;background:rgba(16,24,40,.55);display:flex;align-items:center;justify-content:center;font:14px system-ui,sans-serif;color:#101828');
      var box = el('div', 'width:440px;max-width:92vw;background:#fff;border-radius:14px;padding:22px;box-shadow:0 24px 48px rgba(0,0,0,.3)');
      var head = el('div', 'display:flex;align-items:center;gap:12px;margin-bottom:10px');
      head.appendChild(el('div', 'width:36px;height:36px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:18px;flex:none;background:' + (danger ? '#fef3f2' : '#eff8ff') + ';color:' + (danger ? '#b42318' : '#1170ac'), danger ? '!' : '?'));
      head.appendChild(el('h3', 'margin:0;font-size:17px', title));
      box.appendChild(head);
      box.appendChild(el('p', 'margin:0 0 18px;color:#475467;line-height:1.5;white-space:pre-line', text));
      var row = el('div', 'display:flex;justify-content:flex-end;gap:8px');
      var no = el('button', 'padding:9px 16px;border:1px solid #d0d5dd;border-radius:8px;background:#fff;cursor:pointer;font:inherit', 'Cancel');
      var ok = el('button', 'padding:9px 16px;border:0;border-radius:8px;color:#fff;font:inherit;font-weight:600;cursor:pointer;background:' + (danger ? '#d92d20' : '#1170ac'), okLabel || 'Continue');
      function key(e) { if (e.key === 'Escape') done(false); else if (e.key === 'Enter') done(true); }
      function done(v) { document.removeEventListener('keydown', key, true); ov.remove(); resolve(v); }
      no.onclick = function () { done(false); };
      ok.onclick = function () { done(true); };
      document.addEventListener('keydown', key, true);
      row.appendChild(no); row.appendChild(ok); box.appendChild(row); ov.appendChild(box); document.body.appendChild(ov); ok.focus();
    });
  }

  function mount() {
    if (/launcher\.html$/.test(location.pathname)) return;
    // Activated PC ("Custom" plan = license): show the expiry banner only in the last 4 days.
    // It renews itself on every online check, so earlier warnings are just noise.
    function tidyBanner() {
      document.querySelectorAll('a,button').forEach(function (link) {
        if (link.textContent.trim() !== 'Renew / Upgrade') return;
        for (var box = link.parentElement, i = 0; box && i < 3; box = box.parentElement, i++) {
          var m = box.textContent.match(/Custom plan expires on .*?\((\d+) days? left\)/);
          if (!m) continue;
          var want = +m[1] > 4 ? 'none' : '';
          if (box.style.display !== want) box.style.display = want;
          return;
        }
      });
    }
    tidyBanner();
    new MutationObserver(tidyBanner).observe(document.body, { childList: true, subtree: true, characterData: true });
    // WebView2 can leave the scaled A4 preview (Invoice Settings, document previews) blank after scrolling: keep it on its own paint layer.
    var fix = document.createElement('style');
    fix.textContent = 'iframe[title="Document preview"]{will-change:transform;backface-visibility:hidden}';
    document.head.appendChild(fix);
    // One slim tab on the right edge (mid-height) so it never sits on top of page buttons like "Save Invoice".
    var tab = el('button', 'position:fixed;right:0;top:55%;z-index:2147483000;width:22px;padding:14px 0;border:0;border-radius:8px 0 0 8px;background:#0a3868;color:#fff;font:600 11px system-ui,sans-serif;letter-spacing:.08em;writing-mode:vertical-rl;opacity:.55;cursor:pointer;box-shadow:-2px 2px 8px rgba(0,0,0,.25);transition:opacity .15s,width .15s', 'DESKTOP');
    tab.title = 'Backup / Cloud Sync';
    tab.onmouseenter = function () { tab.style.opacity = 1; tab.style.width = '28px'; };
    tab.onmouseleave = function () { tab.style.opacity = .55; tab.style.width = '22px'; };
    var menu = null;
    function closeMenu() { if (menu) { menu.remove(); menu = null; } }
    tab.onclick = function (e) {
      e.stopPropagation();
      if (menu) { closeMenu(); return; }
      menu = el('div', 'position:fixed;right:34px;top:55%;z-index:2147483000;min-width:200px;background:#fff;border-radius:12px;padding:6px;box-shadow:0 12px 32px rgba(16,24,40,.25);font:13px system-ui,sans-serif;border:1px solid #eaecf0');
      var items = [['Network (LAN)', 'Use iKeep on more than one computer', openNetwork]];
      // backup and cloud sync work on the computer that holds the data
      if (!secondPc) items.unshift(['Cloud Sync', 'Sync data with the website', openSync], ['Backup / Restore', 'Create or restore data backups', openPanel]);
      items.forEach(function (it) {
        var b = el('button', 'display:block;width:100%;text-align:left;padding:9px 12px;border:0;background:none;border-radius:8px;cursor:pointer;font:inherit;color:#101828');
        b.appendChild(el('div', 'font-weight:600', it[0])); b.appendChild(el('div', 'font-size:11px;color:#667085;margin-top:1px', it[1]));
        b.onmouseenter = function () { b.style.background = '#f2f4f7'; }; b.onmouseleave = function () { b.style.background = 'none'; };
        b.onclick = function () { closeMenu(); it[2](); };
        menu.appendChild(b);
      });
      document.body.appendChild(menu);
    };
    document.addEventListener('click', function (e) { if (menu && !menu.contains(e.target)) closeMenu(); });
    document.body.appendChild(tab);
    var rs = el('button', 'position:fixed;left:14px;bottom:14px;z-index:2147483000;padding:6px 10px;border:0;border-radius:999px;background:rgba(16,24,40,.7);color:#fff;font:600 11px system-ui,sans-serif;cursor:pointer;display:none', 'Forgot password?');
    rs.onclick = openReset;
    document.body.appendChild(rs);
    // The web login page's own "Forgot password?" button has no action; open the local reset instead.
    document.addEventListener('click', function (e) {
      var b = e.target && e.target.closest && e.target.closest('button');
      if (!b || b === rs || b.textContent.trim() !== 'Forgot password?' || localToken()) return;
      e.preventDefault();
      if (secondPc) note('Reset the password on the main computer.'); else openReset();
    }, true);
    function tickReset() { rs.style.display = localToken() || secondPc ? 'none' : ''; }
    inv('network_status').then(function (n) { secondPc = !!n.server; tickReset(); }).catch(function () {});
    tickReset(); setInterval(tickReset, 1500);
    setTimeout(checkUpdate, 8000);
  }

  function fmtSize(b) { return b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB'; }
  var LABELS = { manual: 'Manual', auto: 'Auto (daily)', prerestore: 'Before restore' };

  function openPanel() {
    var ov = el('div', 'position:fixed;inset:0;z-index:2147483001;background:rgba(16,24,40,.55);display:flex;align-items:center;justify-content:center;font:14px system-ui,sans-serif;color:#101828');
    var box = el('div', 'width:560px;max-width:92vw;max-height:84vh;overflow:auto;background:#fff;border-radius:14px;padding:22px;box-shadow:0 24px 48px rgba(0,0,0,.3)');
    var head = el('div', 'display:flex;justify-content:space-between;align-items:center;margin-bottom:6px');
    head.appendChild(el('h3', 'margin:0;font-size:17px', 'Data Backup / Restore'));
    var x = el('button', 'border:0;background:none;font-size:20px;cursor:pointer;color:#667085', '\u00d7');
    x.onclick = function () { if (!busy) ov.remove(); };
    head.appendChild(x); box.appendChild(head);
    box.appendChild(el('p', 'margin:0 0 14px;color:#667085;font-size:13px', 'A backup is created automatically every day (the last 7 are kept). A safety backup of the current data is also created automatically before any restore.'));
    var row = el('div', 'display:flex;gap:8px;margin-bottom:14px');
    var mk = el('button', 'flex:1;padding:10px;border:0;border-radius:8px;background:#1170ac;color:#fff;font-weight:600;cursor:pointer', 'Create backup now');
    var op = el('button', 'padding:10px 14px;border:1px solid #d0d5dd;border-radius:8px;background:#fff;cursor:pointer', 'Open folder');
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
        if (!rows.length) { list.appendChild(el('div', 'color:#667085;padding:8px 0', 'No backups yet.')); return; }
        rows.forEach(function (b) {
          var r = el('div', 'display:flex;align-items:center;justify-content:space-between;padding:9px 0;border-top:1px solid #eaecf0');
          var t = el('div');
          t.appendChild(el('div', 'font-weight:600', new Date(b.created * 1000).toLocaleString()));
          t.appendChild(el('div', 'font-size:12px;color:#667085', (LABELS[b.label] || b.label) + ' \u00b7 ' + fmtSize(b.size)));
          var rb = el('button', 'padding:6px 12px;border:1px solid #d0d5dd;border-radius:8px;background:#fff;cursor:pointer', 'Restore');
          rb.onclick = function () {
            askConfirm('Restore backup?', 'Restore the backup from (' + new Date(b.created * 1000).toLocaleString() + ')?\n\nAny data added after this backup will be lost. A safety backup is created automatically before the restore.', 'Restore', true).then(function (yes) {
              if (!yes) return;
              lock(true, 'Restoring, please do not close the app...');
              inv('backup_restore', { name: b.name }).then(function () { busy = false; location.replace('/'); })
                .catch(function (e) { lock(false); say(String(e), true); refresh(); });
            });
          };
          r.appendChild(t); r.appendChild(rb); list.appendChild(r);
        });
      }).catch(function (e) { say(String(e), true); });
    }
    mk.onclick = function () {
      lock(true, 'Creating backup...');
      inv('backup_create').then(function () { lock(false); say('Backup created.'); refresh(); })
        .catch(function (e) { lock(false); say(String(e), true); });
    };
    op.onclick = function () { inv('backup_open_folder').catch(function (e) { say(String(e), true); }); };
    refresh();
  }


  // ---------------- Network (LAN) ----------------
  function openNetwork() {
    inv('network_status').then(function (n) {
      var ov = el('div', 'position:fixed;inset:0;z-index:2147483001;background:rgba(16,24,40,.55);display:flex;align-items:center;justify-content:center;font:14px system-ui,sans-serif;color:#101828');
      var box = el('div', 'width:460px;max-width:92vw;background:#fff;border-radius:14px;padding:22px;box-shadow:0 24px 48px rgba(0,0,0,.3)');
      var head = el('div', 'display:flex;justify-content:space-between;align-items:center;margin-bottom:6px');
      head.appendChild(el('h3', 'margin:0;font-size:17px', 'Network (LAN)'));
      var x = el('button', 'border:0;background:none;font-size:20px;cursor:pointer;color:#667085', '\u00d7');
      x.onclick = function () { ov.remove(); };
      head.appendChild(x); box.appendChild(head);
      var main = 'width:100%;margin-top:12px;padding:10px;border:0;border-radius:8px;background:#1170ac;color:#fff;font-weight:600;cursor:pointer';
      var plain = 'width:100%;margin-top:8px;padding:10px;border:1px solid #d0d5dd;border-radius:8px;background:#fff;cursor:pointer;font:inherit';
      var msg = el('div', 'margin-top:10px;font-size:13px;white-space:pre-wrap;color:#b42318');
      function save(server, share, title, text) {
        askConfirm(title, text + '\n\nThe app will restart.', 'Continue').then(function (yes) {
          if (!yes) return;
          msg.textContent = 'Please wait...';
          inv('network_save', { server: server, share: share }).catch(function (e) { msg.textContent = String(e); });
        });
      }
      function btn(css, label, fn) { var b = el('button', css, label); b.onclick = fn; box.appendChild(b); return b; }
      function info(t) { box.appendChild(el('p', 'margin:8px 0 0;color:#475467;font-size:13px;line-height:1.5;white-space:pre-line', t)); }
      if (n.server) {
        info('This computer is connected to the main computer: ' + n.server);
        btn(plain, 'Disconnect (use this computer on its own)', function () {
          save(null, false, 'Disconnect?', 'This computer will use its own separate data again.');
        });
      } else {
        info(n.share
          ? 'Sharing is ON. On the other computer enter:\n' + (n.name || '') + (n.ip ? '   or   ' + n.ip : '') + '\nKeep iKeep open on this computer.'
          : 'Sharing is OFF. Only this computer can use the data.');
        btn(main, n.share ? 'Turn sharing off' : 'Turn sharing on (main computer)', function () {
          save(null, !n.share, n.share ? 'Turn sharing off?' : 'Turn sharing on?', n.share ? 'Other computers will be disconnected.' : 'Use this only on your own office network. If Windows Firewall asks, click "Allow access".');
        });
        var inp = el('input', 'width:100%;box-sizing:border-box;padding:9px 10px;margin-top:18px;border:1px solid #d0d5dd;border-radius:8px;font:inherit');
        inp.placeholder = 'Main computer name or IP'; box.appendChild(inp);
        btn(plain, 'Connect this computer to the main computer', function () {
          if (!inp.value.trim()) { msg.textContent = 'Enter the name or IP of the main computer.'; return; }
          save(inp.value, false, 'Connect to the main computer?', 'This computer will show the data of the main computer. Its own data is kept but not shown.');
        });
      }
      box.appendChild(msg); ov.appendChild(box); document.body.appendChild(ov);
    });
  }

  // ---------------- Local password reset (only while logged out) ----------------
  function openReset() {
    var ov = el('div', 'position:fixed;inset:0;z-index:2147483001;background:rgba(16,24,40,.55);display:flex;align-items:center;justify-content:center;font:14px system-ui,sans-serif;color:#101828');
    var box = el('div', 'width:420px;max-width:92vw;background:#fff;border-radius:14px;padding:22px;box-shadow:0 24px 48px rgba(0,0,0,.3)');
    var head = el('div', 'display:flex;justify-content:space-between;align-items:center;margin-bottom:6px');
    head.appendChild(el('h3', 'margin:0;font-size:17px', 'Password reset'));
    var x = el('button', 'border:0;background:none;font-size:20px;cursor:pointer;color:#667085', '\u00d7');
    x.onclick = function () { ov.remove(); };
    head.appendChild(x); box.appendChild(head);
    box.appendChild(el('p', 'margin:0 0 6px;color:#667085;font-size:13px', 'Set a new password for the local account on this computer. This does not change your cloud (website) password.'));
    var inp = 'width:100%;box-sizing:border-box;padding:9px 10px;margin-top:8px;border:1px solid #d0d5dd;border-radius:8px;font:inherit';
    var em = el('input', inp); em.type = 'email'; em.placeholder = 'Email of the account';
    var p1 = el('input', inp); p1.type = 'password'; p1.placeholder = 'New password (at least 8 characters)';
    var p2 = el('input', inp); p2.type = 'password'; p2.placeholder = 'Repeat new password';
    var go = el('button', 'width:100%;margin-top:12px;padding:10px;border:0;border-radius:8px;background:#1170ac;color:#fff;font-weight:600;cursor:pointer', 'Change password');
    var msg = el('div', 'margin-top:10px;font-size:13px;white-space:pre-wrap;display:none');
    function say(t, bad) { msg.style.display = 'block'; msg.style.color = bad ? '#b42318' : '#067647'; msg.textContent = t; }
    go.onclick = function () {
      if (!em.value.trim()) return say('Enter the email.', true);
      if (p1.value.length < 8) return say('The password must be at least 8 characters.', true);
      if (p1.value !== p2.value) return say('The two passwords do not match.', true);
      go.disabled = true; say('Working...');
      inv('admin_reset_password', { email: em.value, password: p1.value })
        .then(function (r) { go.disabled = false; say('Password changed (' + r + '). Please sign in with the new password.'); p1.value = ''; p2.value = ''; })
        .catch(function (e) { go.disabled = false; say(String(e), true); });
    };
    [em, p1, p2, go, msg].forEach(function (n) { box.appendChild(n); });
    ov.appendChild(box); document.body.appendChild(ov); em.focus();
  }

  // ---------------- Cloud sync (master data) ----------------
  var ORDER = ['categories', 'units', 'warehouses', 'customers', 'suppliers', 'products', 'employees', 'purchase_docs', 'sales_docs', 'receipts', 'supplier_payments'];
  var DOCS = ['purchase_docs', 'sales_docs', 'receipts', 'supplier_payments'];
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
    if (!tok) throw new Error('Sign in to the local app first, then run the sync.');
    var cloud = function (m, p, b) { return inv('cloud_request', { method: m, path: p, body: b || null }); };
    var local = function (m, p, b) { return lreq(base, tok, m, p, b); };
    var src = dir === 'down' ? cloud : local, dst = dir === 'down' ? local : cloud;
    var st = await inv('cloud_store_get'), cur = st.cursors || {};
    // One-time: earlier syncs rejected some approved invoices (false "only X in stock" errors, now fixed in the backend patch).
    // Re-pull all documents once; this is safe because documents are applied only if their id does not exist yet.
    if (dir === 'down' && !cur._docsReset1) {
      DOCS.forEach(function (e) { delete cur['down:' + e]; });
      cur._docsReset1 = '1';
    }
    var tot = { applied: 0, stale: 0, rejected: 0, pending: 0, errs: [] };
    for (var n = 0; n < ORDER.length; n++) {
      var ent = ORDER[n], key = dir + ':' + ent;
      for (;;) {
        say('Syncing: ' + ent + ' ...');
        var c = {}; if (cur[key]) c[ent] = cur[key];
        var r = await src('GET', '/sync/changes?entities=' + ent + '&limit=200&cursors=' + encodeURIComponent(JSON.stringify(c)));
        if (r.status === 401) throw new Error(dir === 'down' || r.cloud ? 'Cloud login expired - unlink the account and link it again.' : 'Local login expired - sign in to the app again.');
        if (r.status >= 400) throw new Error(ent + ': ' + errOf(r));
        var ch = r.body && r.body.changes && r.body.changes[ent];
        if (!ch || !ch.rows.length) break;
        var ops = ch.rows.map(function (row) {
          var del = !!row.deletedAt;
          // ':r1' for documents: a new operation id so earlier "rejected" results (remembered by the server) are not replayed.
          return { operation_id: dir + ':' + ent + ':' + row.id + ':' + row.updatedAt + (DOCS.indexOf(ent) >= 0 ? ':r1' : ''), entity: ent, entity_id: row.id, op: del ? 'delete' : 'upsert', payload: del ? { reason: 'Sync' } : row, client_updated_at: row.updatedAt };
        });
        var pr = await dst('POST', '/sync/push', { deviceId: 'desktop-sync', operations: ops });
        if (pr.status === 401) throw new Error(dir === 'down' ? 'Local login expired - sign in to the app again.' : 'Cloud login expired - unlink the account and link it again.');
        if (pr.status >= 400) throw new Error(ent + ': ' + errOf(pr));
        var res = (pr.body && pr.body.results) || [];
        res.forEach(function (x) {
          if (DOCS.indexOf(ent) >= 0 && x.serverRow && x.serverRow.approvalStatus === 'Pending') tot.pending++;
          if (x.status === 'applied') tot.applied++; else if (x.status === 'stale') tot.stale++;
          else if (x.status === 'rejected') { tot.rejected++; if (x.error && tot.errs.length < 5 && tot.errs.indexOf(ent + ': ' + x.error) < 0) tot.errs.push(ent + ': ' + x.error); }
        });
        if (res.some(function (x) { return x.status === 'error'; })) throw new Error(ent + ': temporary server error, please try again.');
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
          body.appendChild(el('p', 'margin:0 0 6px;color:#667085;font-size:13px', 'Link your cloud account (app.ikeeperp.com) to sync data between this computer and the cloud. An internet connection is required.'));
          var em = el('input', inpCss); em.placeholder = 'Cloud email'; em.type = 'email';
          var pw = el('input', inpCss); pw.placeholder = 'Cloud password'; pw.type = 'password';
          var go = el('button', 'width:100%;margin-top:12px;padding:10px;border:0;border-radius:8px;background:#1170ac;color:#fff;font-weight:600;cursor:pointer', 'Link account');
          go.onclick = function () {
            busy = true; go.disabled = true; say('Signing in...');
            inv('cloud_login', { email: em.value, password: pw.value }).then(function () { busy = false; render(); })
              .catch(function (e) { busy = false; go.disabled = false; say(String(e), true); });
          };
          pw.onkeydown = function (e) { if (e.key === 'Enter') go.onclick(); };
          var fp = el('button', 'margin-top:12px;border:0;background:none;color:#1170ac;cursor:pointer;font:inherit;font-size:13px;padding:0;text-decoration:underline', 'Forgot password / signed up with Google? Set a password');
          fp.onclick = function () {
            if (busy) return;
            busy = true; say('Sending email...');
            inv('cloud_forgot_password', { email: em.value })
              .then(function () { busy = false; say('Request sent. If ' + em.value.trim() + ' has a cloud account, a password link will arrive by email (check Spam too). Open it, set a password, then link here with that password. No email after a few minutes? Please contact support.'); })
              .catch(function (e) { busy = false; say(String(e), true); });
          };
          [em, pw, go, document.createElement('br'), fp].forEach(function (n) { body.appendChild(n); });
          return;
        }
        body.appendChild(el('p', 'margin:0;font-size:13px', 'Linked: ' + (s.name ? s.name + ' \u00b7 ' : '') + s.email));
        body.appendChild(el('p', 'margin:2px 0 4px;color:#667085;font-size:12px', 'Last sync: ' + (s.lastSync ? new Date(s.lastSync).toLocaleString() : 'never')));
        body.appendChild(el('p', 'margin:6px 0 0;color:#667085;font-size:12px', 'Synced data: categories, units, warehouses, customers, suppliers, products, employees, plus approved purchase and sales documents, receipts and supplier payments (not cheque payments). Document numbers are kept; if a number is already used on the other side, a new one is given and the original is kept in Custom Reference. Voided or later-edited documents are not synced. Only Approved documents are synced: approve any \"Pending Approval\" documents first, then run the sync. If a master record changes on both sides, the latest change wins.'));
        function dirBtn(title, sub, dir, confirmText, pre) {
          var b = el('button', btnCss); b.appendChild(el('div', 'font-weight:600', title)); b.appendChild(el('div', 'font-size:12px;color:#667085;margin-top:2px', sub));
          var go = function () {
            busy = true; b.disabled = true; say('Starting...');
            Promise.resolve(pre ? pre() : null).then(function () { return runSync(dir, say); }).then(function (t) {
              busy = false; b.disabled = false;
              say('Sync complete.\nApplied: ' + t.applied + ' \u00b7 skipped (older): ' + t.stale + ' \u00b7 reject: ' + t.rejected + (t.errs.length ? '\n' + t.errs.join('\n') : '') + (t.pending ? '\n' + t.pending + ' document(s) are Pending Approval on the other side - approve them there, otherwise totals will not match.' : '') + (dir === 'down' ? '\n\nPress F5 to refresh the page and see the new data.' : ''), t.rejected > 0 || t.pending > 0);
              render2(); 
            }).catch(function (e) { busy = false; b.disabled = false; say(String(e && e.message || e), true); });
          };
          b.onclick = function () { askConfirm(title, confirmText, 'Start').then(function (yes) { if (yes) go(); }); };
          body.appendChild(b);
        }
        function render2() { /* keep the result message */ }
        dirBtn('Cloud \u2192 Local (download)', 'Bring the cloud data to this computer', 'down', 'New and changed records from the cloud will be added to this computer. Continue?');
        dirBtn('Local \u2192 Cloud (upload)', 'Send this computer\'s data to the cloud', 'up', 'This computer\'s data will be sent to your cloud account. Continue?');
        dirBtn('Migrate to Cloud (full upload, first time)', 'Re-send all data from this computer (including documents) from scratch', 'up',
          'All data from this computer (customers, suppliers, products and so on) will be sent to your cloud account. Approved documents (purchases, sales, receipts, payments) are included; a sale may be rejected if the cloud does not have enough stock. Continue?',
          function () { return inv('cloud_store_get').then(function (st) { var c = st.cursors || {}; Object.keys(c).forEach(function (k) { if (k.indexOf('up:') === 0) delete c[k]; }); return inv('cloud_store_set', { cursors: c, lastSync: null }); }); });
        var un = el('button', 'margin-top:14px;border:0;background:none;color:#b42318;cursor:pointer;font:inherit;padding:0', 'Unlink account');
        un.onclick = function () { if (busy) return; askConfirm('Unlink account?', 'The cloud account will be unlinked and the sync history will be cleared.', 'Unlink', true).then(function (yes) { if (yes) inv('cloud_logout').then(render); }); };
        body.appendChild(un);
      }).catch(function (e) { say(String(e), true); });
    }
    render();
  }


  // ---------------- Auto-update banner (release builds) ----------------
  function checkUpdate() {
    inv('update_check').then(function (u) {
      if (!u || !u.available) return;
      var b = el('button', 'position:fixed;left:50%;transform:translateX(-50%);bottom:18px;z-index:2147483000;padding:8px 14px;border:0;border-radius:999px;background:#067647;color:#fff;font:600 12px system-ui,sans-serif;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.3)', 'Update ' + u.version + ' available - click to install');
      b.onclick = function () {
        if (busy) return;
        askConfirm('New version ' + u.version, 'A backup of your data is created first, then the app closes, updates and reopens by itself.', 'Install').then(function (yes) {
          if (!yes) return;
          busy = true; b.disabled = true; b.textContent = 'Updating, please do not close the app...';
          inv('update_install').catch(function (e) { busy = false; b.disabled = false; b.textContent = 'Update fail: ' + e; });
        });
      };
      document.body.appendChild(b);
    }).catch(function () { /* offline / no feed */ });
  }

  // ---------------- Document sharing (Share -> WhatsApp / Email) ----------------
  // 1) The web app uploads the PDF to the API and puts the link in the message. Here the API is this computer
  //    (127.0.0.1), so that link would be useless to the receiver. Refusing the upload makes the app save the
  //    file to Downloads instead, so the user can attach it.
  // 2) With no internet, wa.me / Gmail can't open (blank error tab): skip opening them and say where the file is.
  function note(t) {
    var d = el('div', 'position:fixed;left:50%;bottom:28px;transform:translateX(-50%);z-index:2147483002;background:#101828;color:#fff;padding:10px 16px;border-radius:8px;font:13px system-ui,sans-serif;max-width:80vw;box-shadow:0 4px 16px rgba(0,0,0,.3)', t);
    document.body.appendChild(d); setTimeout(function () { d.remove(); }, 5000);
  }
  // Popup after every download (sample files, PDF, Excel): the app window has no browser download bar.
  var dlBox = null, dlTimer = null;
  window.__ikeepDownloaded = function (name, ok) {
    if (dlBox) dlBox.remove();
    clearTimeout(dlTimer);
    var box = dlBox = el('div', 'position:fixed;right:20px;bottom:20px;z-index:2147483003;width:320px;max-width:90vw;background:#fff;color:#101828;border:1px solid #eaecf0;border-left:4px solid ' + (ok ? '#067647' : '#d92d20') + ';border-radius:10px;padding:14px 16px;box-shadow:0 12px 32px rgba(16,24,40,.25);font:13px system-ui,sans-serif');
    box.appendChild(el('div', 'font-weight:700;margin-bottom:4px', ok ? 'File downloaded' : 'Download failed'));
    box.appendChild(el('div', 'color:#475467;word-break:break-all', ok ? (name || 'File') + ' - saved in Downloads folder' : 'Please try again.'));
    var row = el('div', 'display:flex;justify-content:flex-end;gap:8px;margin-top:10px');
    var close = el('button', 'padding:6px 12px;border:1px solid #d0d5dd;border-radius:8px;background:#fff;cursor:pointer;font:inherit', 'Close');
    close.onclick = function () { box.remove(); };
    row.appendChild(close);
    if (ok) {
      var open = el('button', 'padding:6px 12px;border:0;border-radius:8px;background:#1170ac;color:#fff;font:inherit;font-weight:600;cursor:pointer', 'Open folder');
      open.onclick = function () { inv('show_download', { name: name || '' }).catch(function () {}); box.remove(); };
      row.appendChild(open);
    }
    box.appendChild(row);
    document.body.appendChild(box);
    dlTimer = setTimeout(function () { box.remove(); }, 8000);
  };

  var shareFile = null; // PDF / image the web app has just built for sharing
  var rawFetch = window.fetch;
  window.fetch = function (input, init) {
    try {
      var u = typeof input === 'string' ? input : (input && input.url) || '';
      if (/\/share\/file(\?|$)/.test(u) && /^https?:\/\/(127\.0\.0\.1|localhost)/i.test(u)) {
        var f = init && init.body && init.body.get && init.body.get('file');
        shareFile = f || null;
        return Promise.reject(new TypeError('Link sharing is not available on this computer'));
      }
    } catch (e) { /* fall through */ }
    return rawFetch.apply(this, arguments);
  };
  // 3) The Windows share sheet does not work inside the app (it searches and then closes). Report "cannot share
  //    files" so the web app saves the PDF to Downloads and opens WhatsApp / Gmail instead.
  try { Object.defineProperty(navigator, 'canShare', { configurable: true, value: function () { return false; } }); } catch (e) { /* keep default */ }

  var EXTERNAL = /^(https:\/\/wa\.me\/|https:\/\/mail\.google\.com\/|mailto:)/i;
  function launch(url) {
    if (navigator.onLine === false) { note('No internet - the file is saved in Downloads. Attach it when you are online.'); return; }
    inv('open_external', { url: String(url) }).catch(function (e) { note('Could not open: ' + e); });
  }
  // A WhatsApp / email link cannot carry a file. So the file is put on the Windows clipboard and the chat is
  // opened without the typed message: the user only presses Ctrl+V to attach it.
  function withoutText(url, name) {
    try {
      var u = new URL(url);
      if (u.hostname === 'wa.me') {
        var num = u.pathname.replace(/\D/g, '');
        return num ? 'https://wa.me/' + num : 'https://wa.me/?text=' + encodeURIComponent(name); // no number: text needed for the contact list
      }
      if (u.hostname === 'mail.google.com') u.searchParams.delete('body');
      return u.toString();
    } catch (e) { return url; }
  }
  function openExternal(url) {
    var f = shareFile; shareFile = null;
    if (!f) { launch(url); return; }
    f.arrayBuffer()
      .then(function (buf) { return inv('share_copy', { name: f.name, data: Array.from(new Uint8Array(buf)) }); })
      .then(function () {
        note('File copied. Open the chat / email and press Ctrl+V to attach it.');
        launch(withoutText(String(url), f.name));
      })
      .catch(function (e) { note('Could not copy the file (' + e + '). Attach it from Downloads.'); launch(url); });
  }
  // The app window cannot open new tabs: the web app gets a stand-in tab and its link opens in the PC browser.
  var rawOpen = window.open;
  window.open = function (url) {
    if (!url || url === 'about:blank' || EXTERNAL.test(url)) {
      var stub = { closed: false, close: function () { stub.closed = true; } };
      Object.defineProperty(stub, 'location', { value: { set href(v) { openExternal(v); } } });
      if (url && url !== 'about:blank') openExternal(url);
      return stub;
    }
    return rawOpen.apply(this, arguments);
  };
  // Plain links ("Share text summary only") need the same treatment.
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest && e.target.closest('a[href]');
    if (a && EXTERNAL.test(a.href)) { e.preventDefault(); openExternal(a.href); }
  }, true);

  if (document.body) mount(); else document.addEventListener('DOMContentLoaded', mount);
})();
