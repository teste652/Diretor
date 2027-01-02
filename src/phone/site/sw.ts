// Guarda a casca do site (não os vídeos nem os pedidos): ele abre mesmo sem internet, com as marcações que ficaram no celular.
const sw = self as unknown as {
  addEventListener(t: 'install' | 'activate', fn: (e: { waitUntil(p: Promise<unknown>): void }) => void): void;
  addEventListener(t: 'fetch', fn: (e: { request: Request; respondWith(p: Promise<Response>): void }) => void): void;
  skipWaiting(): Promise<void>;
  clients: { claim(): Promise<void> };
};
const NAME = 'diretor-__VERSAO__';
const SHELL = ['/', '/app.js', '/style.css', '/manifest.webmanifest', '/icon.png'];

sw.addEventListener('install', (e) => e.waitUntil(caches.open(NAME).then((c) => c.addAll(SHELL)).then(() => sw.skipWaiting())));
sw.addEventListener('activate', (e) =>
  e.waitUntil(
    caches
      .keys()
      .then((ks) => Promise.all(ks.filter((k) => k.startsWith('diretor-') && k !== NAME).map((k) => caches.delete(k))))
      .then(() => sw.clients.claim()),
  ),
);
sw.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || !SHELL.includes(u.pathname)) return;
  // A rede primeiro: uma versão nova do site aparece logo.
  e.respondWith(fetch(e.request).catch(async () => (await caches.match(u.pathname)) ?? Response.error()));
});
