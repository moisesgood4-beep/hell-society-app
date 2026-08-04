// He11 Society — service worker mínimo.
// Solo cachea el "cascarón" estático de la app (HTML/manifest/iconos).
// Todo lo dinámico (Supabase, auth, datos) siempre va directo a la red.
const CACHE_NAME = 'he11society-shell-v2';
const SHELL_FILES = [
  '/',
  '/index.html',
  '/manifest.json',
  '/assets/logo-64.png',
  '/assets/logo-128.png',
  '/assets/logo-256.png',
  '/assets/logo-512.png'
];

self.addEventListener('install', function(event){
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then(function(cache){
      return cache.addAll(SHELL_FILES).catch(function(){ /* red no disponible durante install, ok */ });
    })
  );
});

self.addEventListener('activate', function(event){
  event.waitUntil(
    caches.keys().then(function(keys){
      return Promise.all(
        keys.filter(function(k){ return k !== CACHE_NAME; })
            .map(function(k){ return caches.delete(k); })
      );
    }).then(function(){ return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function(event){
  var req = event.request;
  if(req.method !== 'GET') return;

  var url = new URL(req.url);
  // Nunca interceptar llamadas a Supabase ni a otros orígenes: siempre red real.
  if(url.origin !== self.location.origin){ return; }

  // Cascarón estático: cache-first con actualización en segundo plano.
  if(SHELL_FILES.indexOf(url.pathname) !== -1){
    event.respondWith(
      caches.match(req).then(function(cached){
        var networkFetch = fetch(req).then(function(res){
          if(res && res.ok){
            var copy = res.clone();
            caches.open(CACHE_NAME).then(function(cache){ cache.put(req, copy); });
          }
          return res;
        }).catch(function(){ return cached; });
        return cached || networkFetch;
      })
    );
    return;
  }

  // Todo lo demás (rutas bonitas /temas/, /perfiles/, /archivos/, etc.): red normal,
  // con el index.html cacheado como respaldo si no hay conexión.
  event.respondWith(
    fetch(req).catch(function(){ return caches.match('/index.html'); })
  );
});
