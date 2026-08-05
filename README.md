# he11society — backend (API Gateway) para Vercel

Este repo es **solo el backend**: una API Fastify que corre como función
serverless en Vercel y hace de gateway hacia Supabase (el navegador nunca
habla con Supabase directamente). El frontend estático vive en un repo
aparte, pensado para Netlify.

```
backend/
├── api/
│   └── [...path].js       ← función catch-all de Vercel (todas las rutas /api/*)
├── src/
│   ├── app.js, server.js
│   ├── config/            (env.js, supabase.js)
│   ├── middleware/        (auth JWT/JWKS, CSRF, fuerza bruta, rate limit, validate, errores)
│   ├── routes/            (auth.routes.js, api.routes.js, index.js)
│   ├── services/          (authService, supabaseGateway, storageService)
│   └── utils/             (logger, sanitize, store, alerts, pkce)
├── package.json
├── vercel.json
└── .env.example
```

## Cómo se conecta con el frontend (Netlify)

El frontend, en su `netlify.toml`, tiene un redirect tipo *proxy*:

```
/api/*  →  https://TU-BACKEND.vercel.app/api/:splat   (status 200, force)
```

Esto hace que, para el navegador, el backend siga pareciendo "mismo
origen" que el frontend (mismo dominio de Netlify) aunque en realidad
vivan en dos proyectos/dominios distintos. Gracias a eso:

- Las cookies httpOnly de sesión (`sameSite: 'strict'`) siguen
  funcionando exactamente igual que cuando todo estaba en un solo
  repo — **no hace falta relajarlas a `sameSite: 'none'`**.
- No debería activarse CORS en el uso normal (las peticiones le llegan
  al backend vía el proxy de Netlify, no directo desde el navegador).

El backend va a vivir en el dominio propio **`estedesastre.space`**, así
que el `netlify.toml` del frontend ya apunta ahí (`/api/* → 
https://estedesastre.space/api/:splat`). Los pasos que faltan de tu lado:

1. En Vercel: **Project Settings → Domains** → agregá `estedesastre.space`
   como dominio custom de este proyecto, y seguí las instrucciones para
   apuntar el DNS (registro `A`/`ALIAS` al apex, o `CNAME` si terminás
   usando un subdominio en vez del apex).
2. Si en vez del apex terminás usando un subdominio (ej.
   `api.estedesastre.space`), actualizá esa única línea en el
   `netlify.toml` del frontend para que coincida.
3. Una vez que el dominio propague, redesplegá el frontend en Netlify
   (o simplemente esperá a que tome el `netlify.toml` ya commiteado).

## Variables de entorno

Copiá `.env.example` como `.env` para desarrollo local, o cargalas en
**Vercel → Project Settings → Environment Variables**. Obligatorias:

- `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`,
  `SUPABASE_JWKS_URL`
- `SUPABASE_JWT_SECRET` — casi seguro la necesitás (ver comentario en
  `.env.example`)
- `ALLOWED_ORIGIN` → el dominio de **Netlify** del frontend, ej.
  `https://he11society.dpdns.org`
- `PUBLIC_APP_URL` → también el dominio de **Netlify** (importante
  para que el login con Google/GitHub deje la cookie de sesión en el
  dominio correcto — ver el comentario largo en `.env.example`)
- `COOKIE_SECRET` (generalo con
  `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`)

Recomendada para producción: `REDIS_URL` (ej. Upstash), para que el
rate-limit y el bloqueo por fuerza bruta se compartan entre invocaciones
"frías" de la función.

## Desplegar en Vercel

1. Subí este repo (solo el backend) a GitHub, en su propio repositorio.
2. En Vercel: **New Project → Import** ese repo. Framework preset:
   "Other" (no hay build step).
3. Cargá las variables de entorno de arriba.
4. Deploy. Copiá la URL resultante y usala en el `netlify.toml` del
   frontend (ver arriba).
5. En **Supabase → Authentication → URL Configuration**:
   - *Redirect URL* permitida: `https://he11society.dpdns.org/api/auth/callback`
     (dominio de **Netlify**, no de Vercel — pasa por el proxy).
   - *Site URL* / redirect de confirmación de email:
     `https://he11society.dpdns.org/verify.html`.

## Desarrollo local

```
npm install
npm run dev
```

Levanta el servidor Fastify en `http://localhost:3000` (usa tu `.env`
local). Para probar el frontend contra este backend local, apuntá
temporalmente el proxy del `netlify.toml` del frontend a
`http://localhost:3000/api/:splat`, o corré `netlify dev` en el repo
del frontend.
