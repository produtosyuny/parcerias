/* sw.js — deixa o Painel instalável como app e abrindo rápido.
 * Regra: arquivos do próprio site = busca a versão nova primeiro (rede) e,
 * só se estiver sem internet, usa a cópia guardada. Os dados da planilha
 * (script.google.com) NUNCA passam por aqui — sempre vêm ao vivo. */
var CACHE = "painel-parcerias-v1";
self.addEventListener("install", function (e) { self.skipWaiting(); });
self.addEventListener("activate", function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener("fetch", function (e) {
  var url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return;
  e.respondWith(fetch(e.request).then(function (res) {
    if (res && res.ok) { var copia = res.clone(); caches.open(CACHE).then(function (c) { c.put(e.request, copia); }); }
    return res;
  }).catch(function () { return caches.match(e.request); }));
});
