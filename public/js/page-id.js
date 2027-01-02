// Code secret de la page ouverte, gardé seulement dans sa mémoire et joint à chaque demande au serveur (voir server/auth.js).
// Une page en veille l'a toujours et reste connectée ; un navigateur fermé puis rouvert ne l'a plus.
// Le calendrier affiché dans Gestion utilise le code de la page qui l'entoure.
(() => {
  const make = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  let id = make();
  window.pageId = () => id;
  const inside = window.parent !== window && typeof window.parent.pageId === 'function';
  const current = () => (inside ? window.parent.pageId() : id);

  const send = window.fetch.bind(window);
  window.fetch = (url, opts = {}) => {
    if (typeof url !== 'string' || !url.startsWith('/api/')) return send(url, opts);
    const headers = new Headers(opts.headers);
    headers.set('X-Page', current());
    return send(url, { ...opts, headers });
  };
  if (inside) return;
  // Page fermée : le serveur oublie son code. Si le navigateur la ressort telle quelle (retour en arrière), elle en prend un autre.
  window.addEventListener('pagehide', () => navigator.sendBeacon('/api/fermeture', new Blob([JSON.stringify({ page: id })], { type: 'application/json' })));
  window.addEventListener('pageshow', (e) => { if (e.persisted) id = make(); });
})();
