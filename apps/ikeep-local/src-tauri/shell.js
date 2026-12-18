// Desktop-only overlay (injected by Tauri into every page): Backup / Restore panel. The ERP web app is not modified.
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

  if (document.body) mount(); else document.addEventListener('DOMContentLoaded', mount);
})();
