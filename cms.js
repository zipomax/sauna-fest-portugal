/* Sauna Fest Portugal: lineup bios + photos sent by guests through /guests/.
   Newest bio and photo per name replace the built-in ones. If the database is
   slow or down, the site keeps its built-in text. */
(function () {
  var C = window.SFP_CMS || {};
  if (!C.url || !C.key) return;
  var PHOTO = C.url + '/storage/v1/object/public/lineup-photos/';
  var ctl = window.AbortController ? new AbortController() : null;
  if (ctl) setTimeout(function () { ctl.abort(); }, 4000);
  fetch(C.url + '/rest/v1/rpc/lineup_live', {
    method: 'POST',
    headers: { apikey: C.key, Authorization: 'Bearer ' + C.key, 'Content-Type': 'application/json' },
    body: '{}',
    signal: ctl ? ctl.signal : undefined
  }).then(function (r) { return r.ok ? r.json() : []; }).then(function (rows) {
    (rows || []).forEach(function (row) {
      if (!row || !/^[a-z0-9-]+$/.test(row.k)) return;
      document.querySelectorAll('.lineup li[data-k="' + row.k + '"]').forEach(function (li) {
        if (row.bio) li.dataset.desc = row.bio;
        if (row.photo_url && row.photo_url.indexOf(PHOTO) === 0) li.dataset.photo = row.photo_url;
      });
    });
  }).catch(function () {});
})();
