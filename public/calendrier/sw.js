/* ============================================================================
   MCN DALOA — EMPLOI DU TEMPS
   sw.js  —  "Service worker" : ce qui tourne en arriere-plan, page fermee.
     . rend le site INSTALLABLE (icone sur l'ecran d'accueil, plein ecran) ;
     . affiche les notifications envoyees par le serveur (rappels.php) ;
     . un clic sur la notification ouvre / ramene le planning.
   Volontairement, il ne garde AUCUNE note en cache : le planning reste
   protege par le mot de passe. Hors connexion, une petite page l'explique.
   ============================================================================ */
const VERSION = 'cal-sw-2';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

/* Ouverture de l'application sans reseau : message clair au lieu d'une erreur. */
self.addEventListener('fetch', e => {
  if (e.request.mode !== 'navigate') return;
  e.respondWith(fetch(e.request).catch(() => new Response(
    '<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<title>Calendrier — Hors connexion</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;'
    + 'font-family:-apple-system,Segoe UI,sans-serif;background:#F5F7F9;color:#0f172a;padding:24px;text-align:center}'
    + 'h1{color:#3D5A80;font-size:1.4rem}button{margin-top:14px;padding:12px 22px;font-size:1rem;border:0;border-radius:10px;'
    + 'background:#0E8A9A;color:#fff}</style></head><body><div><h1>Pas de connexion internet</h1>'
    + '<p>Le planning s\'ouvrira dès que le réseau sera revenu.<br>Vos changements non envoyés sont gardés sur cet appareil.</p>'
    + '<button onclick="location.reload()">Réessayer</button></div></body></html>',
    { headers: { 'Content-Type': 'text/html; charset=utf-8' } }
  )));
});

/* Notification envoyee par le serveur (page fermee ou ouverte). */
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Rappel', {
    body: d.body || '',
    tag: d.tag || undefined,           // meme tag = pas de doublon avec la page ouverte
    icon: '/img/logo-192.png',
    badge: '/img/logo-192.png',
    lang: 'fr',
    data: { url: d.url || './' }
  }));
});

/* Clic sur la notification : on revient sur le planning (ou on l'ouvre). */
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || './', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const c of list) {
      if (c.url.startsWith(self.registration.scope) && 'focus' in c) return c.focus();
    }
    return self.clients.openWindow(url);
  }));
});
