# he11society — proyecto integrado (frontend + API Gateway) para Vercel

Este repo es la unión de tu frontend y tu backend en **un solo proyecto**
listo para desplegar en Vercel. El navegador **ya no habla con Supabase
directamente**: todo pasa por `/api/...`, que corre como función
serverless de Vercel (Fastify).

## Cómo quedó armado

```
he11society/
├── index.html, verify.html, reglas.html, manifest.json, sw.js   ← frontend (sin cambios de diseño)
├── assets/                                                       ← CSS/imágenes/JS del frontend
│   └── js/
│       ├── api-client.js        ← NUEVO: reemplaza a supabase-js en el navegador
│       └── app-01-core.js ... app-21-onboarding.js   ← intactos, casi sin tocar
├── api/
│   └── [...path].js             ← función catch-all de Vercel (todas las rutas /api/*)
├── src/                          ← el backend (Fastify), corre dentro de la función de arriba
│   ├── app.js, server.js
│   ├── config/        (env.js, supabase.js)
│   ├── middleware/     (auth JWT/JWKS, CSRF, fuerza bruta, rate limit, validate, errores)
│   ├── routes/         (auth.routes.js, api.routes.js, index.js)
│   ├── services/       (authService, supabaseGateway, storageService)
│   └── utils/          (logger, sanitize, store, alerts, pkce)
├── package.json
├── vercel.json
└── .env.example
```

## La pieza clave: `assets/js/api-client.js`

Tus 21 archivos `app-XX-*.js` siguen escribiendo exactamente lo mismo
que antes:

```js
supabase.from('posts').select('*').eq('author_id', userId).order('created_at', {ascending:false})
supabase.rpc('send_gift', { ... })
supabase.auth.signInWithPassword({ email, password })
supabase.storage.from('avatars').upload(path, file)
```

`api-client.js` implementa un `window.supabase` compatible con esa
misma sintaxis (mismo `.eq()/.order()/.single()/.then()`, mismo
`.auth.*`, mismo `.storage.*`), pero por debajo hace `fetch()` a
`/api/data/...`, `/api/rpc/...`, `/api/login`, etc. **No tuvimos que
tocar ninguno de los 21 archivos de la app.**

En `app-01-core.js` solo se reemplazó esta línea (antes tenía la URL de
Supabase y la clave anon hardcodeadas):

```js
var supabase = window.supabase; // ahora lo provee api-client.js
```

## Cómo funciona el backend por dentro

- **`src/services/supabaseGateway.js`**: en vez de reimplementar a mano
  cada combinación de filtros que tu app necesita, es un **proxy
  inverso hacia el REST de Supabase (PostgREST)**. Reenvía la query
  (select, eq, order, in, etc.) usando el **JWT del usuario**, así que
  **tus políticas RLS existentes se siguen aplicando exactamente
  igual** — no se reimplementó ninguna regla de autorización, solo se
  reubicó el transporte. Solo están alcanzables las 33 tablas y 27 RPCs
  que tu frontend realmente usa (`RESOURCE_ALLOWLIST` / `RPC_ALLOWLIST`
  en ese archivo); todo lo demás da 404.
- **`src/services/storageService.js`**: usa *signed upload URLs* de
  Supabase Storage (no sube el archivo a través del backend), porque
  las funciones de Vercel tienen un límite duro de ~4.5MB de body y tus
  avatares permiten hasta 5MB. El backend pide un token de subida de un
  solo uso (con el JWT del usuario, respeta RLS de `storage.objects`) y
  el navegador sube el archivo directo a Supabase con ese token — nunca
  ve la anon key ni la service role key.
- **`src/services/authService.js`**: login, registro, sesión, y
  **OAuth (Google/GitHub) con PKCE resuelto en el servidor** — el
  navegador nunca maneja tokens de acceso, solo cookies httpOnly.
- La **Service Role Key nunca se usa** para servir datos a usuarios;
  solo aparece en `authService.logout` para invalidar sesiones del lado
  del servidor.

## Variables de entorno

Copia `.env.example` y complétalo, o cárgalas en **Vercel → Project
Settings → Environment Variables**. Las obligatorias:

- `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`,
  `SUPABASE_JWKS_URL`
- `ALLOWED_ORIGIN` (tu dominio de Vercel, ej.
  `https://tu-app.vercel.app`)
- `COOKIE_SECRET` (genera uno con
  `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`)

Recomendada para producción real: `REDIS_URL` (ej. Upstash), para que
el rate-limit y el bloqueo por fuerza bruta funcionen de forma
consistente entre invocaciones de la función (si no, cada invocación
"fría" arranca su contador en memoria desde cero).

## Desplegar en Vercel

1. Sube este repo a GitHub.
2. En Vercel: **New Project → Import** ese repo. Framework preset:
   "Other" (no hace falta build step).
3. Carga las variables de entorno de arriba.
4. En **Supabase → Authentication → URL Configuration**, agrega como
   *Redirect URL* permitida: `https://tu-app.vercel.app/api/auth/callback`
   (necesaria para el login con Google/GitHub) y confirma que el
   *Site URL* / redirect de confirmación de email apunte a
   `https://tu-app.vercel.app/verify.html`.
5. Deploy.

## Cosas que revisar de tu lado antes de dar por cerrado esto

Como arquitecto, esto es una integración real y coherente, pero hay
piezas que **no pude verificar en caliente** porque este entorno no
tiene acceso a red (no hay forma de correr `npm install` ni de pegarle
a tu Supabase/Vercel reales desde acá):

1. **`RESOURCE_ALLOWLIST` / `RPC_ALLOWLIST`** en
   `src/services/supabaseGateway.js` se armaron a partir de un `grep`
   exhaustivo de tu código (33 tablas, 27 RPCs) — pero si alguna tabla
   se usa con un nombre armado dinámicamente en tiempo de ejecución de
   una forma que no pude ver por texto plano, esa tabla no va a
   aparecer en la lista y el gateway le va a responder 404. Si ves un
   404 en `/api/data/<tabla>` en producción, es probablemente eso: solo
   hay que agregar la tabla a la lista.
2. **OAuth (Google/GitHub)**: el flujo PKCE server-side sigue el patrón
   oficial de Supabase para backends, pero solo se puede confirmar que
   funciona probándolo contra tu proyecto real (requiere que los
   proveedores OAuth estén configurados en tu dashboard de Supabase).
3. **`npm install`**: no se pudo ejecutar acá (sin red), así que las
   versiones en `package.json` no se probaron instalando de verdad. Son
   las mismas que ya usaba tu backend original, así que no debería
   haber sorpresas, pero corre `npm install` localmente antes de tu
   primer deploy para confirmarlo.
4. La ruta de **confirmación de email** (`verify.html`) ahora entrega
   el token al backend en vez de manejarlo con supabase-js — probala
   con un registro real.
5. **Detalle menor de OAuth**: antes, al volver de Google/GitHub,
   supabase-js te dejaba en la misma página desde la que iniciaste
   sesión (login o registro). Ahora el regreso siempre aterriza en `/`
   (la sesión se crea igual, solo cambia la página de aterrizaje). Si
   te importa preservarlo, es un cambio chico en
   `src/routes/auth.routes.js` (pasar un parámetro `next` de ida y
   vuelta).

Ninguno de estos puntos es "puede que no funcione en general": es
"probalo con tus datos reales antes de considerar esto cerrado",
porque yo no tengo forma de hacerlo desde acá.
 
 
