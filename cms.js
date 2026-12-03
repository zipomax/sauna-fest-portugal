/* Sauna Fest Portugal: live edits.
   Visitors: saved text and photo changes are fetched from Supabase and applied over the built page.
   Editors: open https://saunafest.pt/edit/ , sign in by email link, then click any text or photo.
   Config comes from window.SFP_CMS = {url, key} (public anon key; writes are locked to the editors list by RLS). */
(() => {
  'use strict';
  const CFG = window.SFP_CMS || {};
  if (!CFG.url || !CFG.key) return;
  const EDIT = /[?&]edit\b/.test(location.search);
  const API = CFG.url.replace(/\/$/, '');
  const BUCKET = 'site-photos';

  /* ---------- which elements are editable, and their stable keys ---------- */
  const TEXT_SEL = 'h1,h2,h3,h4,p,li,figcaption,dt,dd,blockquote,.eyebrow,.btn,label,summary,td,th';
  const SKIP = '#byeQuote,[aria-hidden="true"],script,style,svg,canvas,.heat,#cmsBar,#cmsBar *,.cms-skip';
  const hash = s => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };
  const norm = s => (s || '').replace(/\s+/g, ' ').trim();
  const zone = el => { const z = el.closest('[id]'); return z ? z.id : 'page'; };

  function collect() {
    const out = [], seen = new Map();
    const roots = [document.getElementById('site'), document.getElementById('heroCap'), document.getElementById('arrive'), document.getElementById('nav')].filter(Boolean);
    const add = (el, kind, basis) => {
      const k0 = zone(el) + ':' + (kind === 'img' ? 'img' : el.tagName.toLowerCase()) + ':' + hash(basis);
      const n = (seen.get(k0) || 0) + 1; seen.set(k0, n);
      el.dataset.ek = k0 + ':' + n; el.dataset.ekind = kind;
      if (!('eorig' in el.dataset)) el.dataset.eorig = kind === 'img' ? el.getAttribute('src') : el.innerHTML;
      out.push(el);
    };
    for (const r of roots) {
      r.querySelectorAll(TEXT_SEL).forEach(el => {
        if (el.closest(SKIP)) return;
        if (el.querySelector(TEXT_SEL)) return;              // only leaf text blocks
        if (!norm(el.textContent)) return;
        add(el, 'text', norm(el.dataset.eorig ? stripTags(el.dataset.eorig) : el.textContent));
      });
      r.querySelectorAll('img').forEach(el => {
        if (el.closest(SKIP)) return;
        const src = el.dataset.eorig || el.getAttribute('src'); if (!src) return;
        add(el, 'img', src.replace(/^.*\/(photos\/)/, '$1'));
      });
    }
    return out;
  }
  function stripTags(h) { const d = document.createElement('div'); d.innerHTML = h; return d.textContent; }

  /* only simple formatting survives: bold, italic, line breaks, links */
  function clean(html) {
    const doc = new DOMParser().parseFromString('<div>' + html + '</div>', 'text/html');
    const ok = { B: 1, STRONG: 1, I: 1, EM: 1, BR: 1, A: 1 };
    const walk = node => {
      [...node.childNodes].forEach(c => {
        if (c.nodeType === 3) return;
        if (c.nodeType !== 1 || !ok[c.tagName]) { if (c.nodeType === 1 && /^(SPAN|DIV|P|FONT|U|SMALL|MARK)$/.test(c.tagName)) { walk(c); c.replaceWith(...c.childNodes); } else c.remove(); return; }
        [...c.attributes].forEach(a => { if (!(c.tagName === 'A' && a.name === 'href')) c.removeAttribute(a.name); });
        if (c.tagName === 'A') { const h = c.getAttribute('href') || ''; if (!/^(https?:|mailto:|tel:|#)/i.test(h)) c.removeAttribute('href'); }
        walk(c);
      });
    };
    const root = doc.body.firstChild; walk(root);
    return root.innerHTML.replace(/&nbsp;/g, ' ').trim();
  }
  const okUrl = u => /^https:\/\//.test(u) && u.startsWith(API + '/storage/');

  function apply(rows, els) {
    const by = new Map(els.map(e => [e.dataset.ek, e]));
    for (const r of rows) {
      const el = by.get(r.key); if (!el) continue;
      if (r.kind === 'img') { if (okUrl(r.value)) { el.src = r.value; el.removeAttribute('srcset'); } }
      else el.innerHTML = clean(r.value);
    }
  }

  /* ---------- visitors: fetch and apply (gives up after 3 s, the built page stays) ---------- */
  const H = { apikey: CFG.key, Authorization: 'Bearer ' + CFG.key };
  let rowsCache = [];
  const ready = new Promise(res => document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', res) : res());
  ready.then(async () => {
    const els = collect();
    try {
      const ctl = new AbortController(); setTimeout(() => ctl.abort(), 3000);
      const r = await fetch(API + '/rest/v1/content?select=key,kind,value', { headers: H, signal: ctl.signal });
      if (r.ok) { rowsCache = await r.json(); apply(rowsCache, els); }
    } catch (e) { /* offline or paused: keep the built page */ }
    if (EDIT) startEditor(els);
  });

  /* ---------- editors ---------- */
  async function startEditor(els) {
    if (!window.supabase) await loadScript('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.min.js');
    const sb = window.supabase.createClient(API, CFG.key);
    const { data: { session } } = await sb.auth.getSession();
    if (!session) { location.href = '/edit/'; return; }
    const email = session.user.email;
    const { data: me } = await sb.from('editors').select('email').ilike('email', email).maybeSingle();

    const css = document.createElement('style');
    css.textContent = `
      body.cms [data-ek]{cursor:text;outline:1.5px dashed transparent;outline-offset:4px;border-radius:4px;transition:outline-color .15s}
      body.cms [data-ek]:hover{outline-color:rgba(255,97,48,.8)}
      body.cms [data-ekind=img]{cursor:pointer}
      body.cms [data-ek][contenteditable=true]{outline:2px solid #FF6130;background:rgba(255,97,48,.08)}
      body.cms [data-ek].cms-dirty{outline:2px solid #F8B9B5}
      body.cms .rv{opacity:1!important;transform:none!important}
      #cmsBar{position:fixed;z-index:2147483000;left:50%;bottom:max(14px,env(safe-area-inset-bottom,0px));transform:translateX(-50%);display:flex;gap:6px;align-items:center;flex-wrap:wrap;justify-content:center;max-width:calc(100vw - 24px);padding:8px;background:#1E1918;color:#FBEFDC;border-radius:16px;box-shadow:0 8px 30px rgba(0,0,0,.35);font:500 13px/1.2 ui-monospace,Menlo,monospace}
      #cmsBar b{padding:0 8px;font-weight:600;white-space:nowrap}
      @media(min-width:760px){#cmsBar{flex-wrap:nowrap;max-width:none;white-space:nowrap}}
      #cmsBar button{font:inherit;border:0;border-radius:10px;padding:9px 12px;background:#FBEFDC;color:#1E1918;cursor:pointer}
      #cmsBar button.hot{background:#FF6130;color:#fff}
      #cmsBar button:disabled{opacity:.4;cursor:default}
      #cmsPanel{position:fixed;z-index:2147483001;right:12px;bottom:84px;width:min(420px,calc(100vw - 24px));max-height:60vh;overflow:auto;background:#FBEFDC;color:#1E1918;border-radius:16px;box-shadow:0 8px 30px rgba(0,0,0,.35);padding:14px;font:13px/1.4 ui-monospace,Menlo,monospace}
      #cmsPanel h4{margin:0 0 8px;font-size:14px}
      #cmsPanel .it{border-top:1px solid rgba(30,25,24,.15);padding:8px 0}
      #cmsPanel .it small{opacity:.6;display:block}
      #cmsPanel .it button{margin-top:6px;font:inherit;border:1px solid #1E1918;background:none;border-radius:8px;padding:4px 8px;cursor:pointer}
      #cmsToast{position:fixed;z-index:2147483002;left:50%;top:16px;transform:translateX(-50%);background:#1E1918;color:#FBEFDC;padding:10px 14px;border-radius:12px;font:13px ui-monospace,Menlo,monospace;opacity:0;transition:opacity .25s;pointer-events:none}
      #cmsToast.on{opacity:1}`;
    document.head.appendChild(css);
    document.body.classList.add('cms');

    const bar = document.createElement('div'); bar.id = 'cmsBar';
    bar.innerHTML = `<b>Edit mode</b><b id="cmsN">0 changes</b><button id="cmsSave" class="hot" disabled>Save</button><button id="cmsUndo" disabled>Discard</button><button id="cmsReset">Reset item</button><button id="cmsHist">History</button><button id="cmsOut">Sign out</button>`;
    document.body.appendChild(bar);
    const toast = document.createElement('div'); toast.id = 'cmsToast'; document.body.appendChild(toast);
    const say = (t, ms = 2600) => { toast.textContent = t; toast.classList.add('on'); clearTimeout(say.t); say.t = setTimeout(() => toast.classList.remove('on'), ms); };
    if (!me) say('Signed in as ' + email + ', but this address is not on the editors list. Changes will not save.', 8000);
    else say('Click any text to edit it, or any photo to replace it.');

    const dirty = new Map();          // key -> {kind, value}
    let current = null;
    const $ = id => document.getElementById(id);
    const refresh = () => { const n = dirty.size; $('cmsN').textContent = n + (n === 1 ? ' change' : ' changes'); $('cmsSave').disabled = !n; $('cmsUndo').disabled = !n; };

    // in edit mode links and buttons do not navigate
    document.addEventListener('click', e => {
      if (e.target.closest('#cmsBar,#cmsPanel')) return;
      const el = e.target.closest('[data-ek]');
      if (el) { e.preventDefault(); e.stopPropagation(); el.dataset.ekind === 'img' ? pickPhoto(el) : editText(el); return; }
      if (e.target.closest('a,button')) e.preventDefault();
    }, true);

    function editText(el) {
      if (current && current !== el) finish(current);
      current = el; el.contentEditable = 'true'; el.focus();
    }
    function finish(el) {
      el.contentEditable = 'false';
      const v = clean(el.innerHTML), was = savedValue(el);
      if (v !== clean(was)) { dirty.set(el.dataset.ek, { kind: 'text', value: v }); el.classList.add('cms-dirty'); }
      else { dirty.delete(el.dataset.ek); el.classList.remove('cms-dirty'); }
      if (current === el) current = null; refresh();
    }
    const savedValue = el => { const r = rowsCache.find(x => x.key === el.dataset.ek); return r ? r.value : el.dataset.eorig; };
    document.addEventListener('input', e => { if (current && current.contains(e.target)) { dirty.set(current.dataset.ek, { kind: 'text', value: clean(current.innerHTML) }); current.classList.add('cms-dirty'); refresh(); } });
    document.addEventListener('pointerdown', e => { if (current && !current.contains(e.target) && !e.target.closest('#cmsBar')) finish(current); }, true);
    document.addEventListener('focusout', e => { const el = e.target.closest && e.target.closest('[data-ek][contenteditable=true]'); if (el) finish(el); });
    document.addEventListener('keydown', e => {
      if (!current) return;
      if (e.key === 'Escape') { current.innerHTML = clean(savedValue(current)); finish(current); }
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); current.blur(); }
    });
    // pasted text comes in plain
    document.addEventListener('paste', e => { if (!current) return; e.preventDefault(); document.execCommand('insertText', false, (e.clipboardData || window.clipboardData).getData('text/plain')); });

    function pickPhoto(img) {
      const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*';
      inp.onchange = async () => {
        const f = inp.files && inp.files[0]; if (!f) return;
        say('Uploading photo…', 60000);
        try {
          const blob = await shrink(f, 2000, .84);
          const path = 'photos/' + Date.now() + '-' + (f.name || 'photo').replace(/\.[^.]+$/, '').replace(/[^a-z0-9]+/gi, '-').toLowerCase().slice(0, 40) + '.jpg';
          const up = await sb.storage.from(BUCKET).upload(path, blob, { contentType: 'image/jpeg', upsert: false });
          if (up.error) throw up.error;
          const url = sb.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
          img.src = url; img.removeAttribute('srcset');
          dirty.set(img.dataset.ek, { kind: 'img', value: url }); img.classList.add('cms-dirty'); refresh();
          say('Photo ready. Press Save to publish it.');
        } catch (err) { say('Upload failed: ' + (err.message || err), 6000); }
      };
      inp.click();
    }
    function shrink(file, max, q) {
      return new Promise((res, rej) => {
        const u = URL.createObjectURL(file), im = new Image();
        im.onload = () => { const s = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight)); const c = document.createElement('canvas'); c.width = Math.round(im.naturalWidth * s); c.height = Math.round(im.naturalHeight * s); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(u); c.toBlob(b => b ? res(b) : rej(new Error('could not read the photo')), 'image/jpeg', q); };
        im.onerror = () => rej(new Error('not an image this browser can read'));
        im.src = u;
      });
    }

    $('cmsSave').onclick = async () => {
      if (current) finish(current);
      const rows = [...dirty].map(([key, v]) => ({ key, kind: v.kind, value: v.value, original: (els.find(e => e.dataset.ek === key) || {}).dataset?.eorig || null, updated_by: email, updated_at: new Date().toISOString() }));
      const { error } = await sb.from('content').upsert(rows);
      if (error) { say('Not saved: ' + error.message, 7000); return; }
      rows.forEach(r => { const i = rowsCache.findIndex(x => x.key === r.key); if (i >= 0) rowsCache[i] = r; else rowsCache.push(r); });
      document.querySelectorAll('.cms-dirty').forEach(e => e.classList.remove('cms-dirty'));
      dirty.clear(); refresh(); say('Saved. It is live for everyone now.');
    };
    $('cmsUndo').onclick = () => {
      for (const key of dirty.keys()) { const el = els.find(e => e.dataset.ek === key); if (!el) continue; if (el.dataset.ekind === 'img') el.src = savedValue(el); else el.innerHTML = clean(savedValue(el)); el.classList.remove('cms-dirty'); }
      dirty.clear(); refresh(); say('Unsaved changes discarded.');
    };
    $('cmsReset').onclick = () => {
      say('Now click the text or photo to put back to the original.', 5000);
      const once = async e => {
        const el = e.target.closest('[data-ek]'); if (!el) return;
        e.preventDefault(); e.stopImmediatePropagation(); document.removeEventListener('click', once, true);
        const { error } = await sb.from('content').delete().eq('key', el.dataset.ek);
        if (error) { say('Could not reset: ' + error.message, 6000); return; }
        rowsCache = rowsCache.filter(x => x.key !== el.dataset.ek); dirty.delete(el.dataset.ek);
        if (el.dataset.ekind === 'img') el.src = el.dataset.eorig; else el.innerHTML = el.dataset.eorig;
        el.classList.remove('cms-dirty'); refresh(); say('Back to the original.');
      };
      document.addEventListener('click', once, true);
    };
    $('cmsHist').onclick = async () => {
      let p = $('cmsPanel'); if (p) { p.remove(); return; }
      p = document.createElement('div'); p.id = 'cmsPanel'; p.innerHTML = '<h4>Last changes</h4><div>Loading…</div>'; document.body.appendChild(p);
      const { data, error } = await sb.from('content_history').select('*').order('changed_at', { ascending: false }).limit(40);
      if (error) { p.lastChild.textContent = error.message; return; }
      p.lastChild.innerHTML = data.length ? '' : 'No changes yet.';
      data.forEach(h => {
        const d = document.createElement('div'); d.className = 'it';
        const txt = v => v == null ? '(original)' : h.kind === 'img' ? 'photo' : stripTags(v).slice(0, 120);
        d.innerHTML = `<small>${new Date(h.changed_at).toLocaleString()} · ${h.changed_by || ''}</small><div></div><button>Restore the version before this</button>`;
        d.children[1].textContent = txt(h.old_value) + '  →  ' + txt(h.new_value);
        d.lastChild.onclick = async () => {
          const q = h.old_value == null ? sb.from('content').delete().eq('key', h.key) : sb.from('content').upsert({ key: h.key, kind: h.kind, value: h.old_value, updated_by: email, updated_at: new Date().toISOString() });
          const { error } = await q; if (error) { say(error.message, 6000); return; }
          say('Restored. Reloading…'); setTimeout(() => location.reload(), 700);
        };
        p.lastChild.appendChild(d);
      });
    };
    $('cmsOut').onclick = async () => { await sb.auth.signOut(); location.href = '/'; };
    addEventListener('beforeunload', e => { if (dirty.size) { e.preventDefault(); e.returnValue = ''; } });
  }

  function loadScript(src) { return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = rej; document.head.appendChild(s); }); }
})();
