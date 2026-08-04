'use strict';

const { jwtVerify, createRemoteJWKSet } = require('jose');
const env = require('../config/env');
const logger = require('../utils/logger');
const { getStore } = require('../utils/store');
const { raiseSecurityAlert } = require('../utils/alerts');

// createRemoteJWKSet cachea las claves públicas en memoria y las
// refresca solas cuando rota el key set de Supabase. Una sola instancia
// se reutiliza entre requests (y entre invocaciones "warm" de Lambda).
//
// OJO — esto SOLO sirve para proyectos que migraron a "JWT Signing Keys"
// (firma asimétrica, RS256/ES256). La gran mayoría de proyectos de
// Supabase (todos los que no hicieron esa migración explícita en
// Project Settings → JWT Keys) siguen firmando con el secreto legacy
// (HS256): para esos, /auth/v1/.well-known/jwks.json no publica NINGUNA
// clave y jwtVerify(token, JWKS) falla siempre con
// "no applicable key found" — es decir, todo lo que dependa de
// requireAuth (perfil, feed, DMs, RPCs...) devuelve 401 aunque el login
// haya sido perfecto, porque login no pasa por acá (llama a Supabase
// directo) pero cualquier ruta protegida sí. Por eso login "funciona" y
// después "no se pudo cargar tu perfil".
//
// Fix: si SUPABASE_JWT_SECRET está definido (el secreto legacy, en
// Project Settings → API → JWT Settings, o Project Settings → JWT Keys
// → "Legacy JWT Secret"), se verifica localmente con HS256 usando ese
// secreto — es lo que Supabase mismo recomienda para proyectos legacy y
// no depende de red en cada request. Si NO está definido, se cae al
// JWKS remoto (para proyectos que sí migraron a claves asimétricas).
const JWKS = createRemoteJWKSet(new URL(env.SUPABASE_JWKS_URL));
const HS256_SECRET = env.SUPABASE_JWT_SECRET ? new TextEncoder().encode(env.SUPABASE_JWT_SECRET) : null;

async function verifySupabaseJwt(token, verifyOptions) {
  if (HS256_SECRET) {
    return jwtVerify(token, HS256_SECRET, { ...verifyOptions, algorithms: ['HS256'] });
  }
  return jwtVerify(token, JWKS, verifyOptions);
}

function extractToken(request) {
  // 1) Preferido: cookie httpOnly seteada por /api/login. El frontend
  //    JAMÁS ve ni maneja este token directamente.
  if (request.cookies && request.cookies['sb-access-token']) {
    return request.cookies['sb-access-token'];
  }
  // 2) Fallback: header Authorization Bearer, útil para pruebas server-to-server
  //    o clientes no-navegador. El frontend web no debería usar esta vía.
  const header = request.headers['authorization'];
  if (header && header.startsWith('Bearer ')) {
    return header.slice('Bearer '.length).trim();
  }
  return null;
}

/**
 * preHandler de Fastify: exige un JWT válido de Supabase.
 * En éxito, deja disponible:
 *   request.user         -> payload del JWT (sub, email, role, etc.)
 *   request.accessToken   -> el JWT crudo, para crear el cliente
 *                            Supabase "a nombre del usuario"
 */
async function requireAuth(request, reply) {
  const token = extractToken(request);
  if (!token) {
    return reply.code(401).send({ error: 'No autenticado' });
  }

  try {
    const verifyOptions = { audience: 'authenticated' };
    if (env.SUPABASE_JWT_ISSUER) verifyOptions.issuer = env.SUPABASE_JWT_ISSUER;

    const { payload } = await verifySupabaseJwt(token, verifyOptions);
    request.user = payload;
    request.accessToken = token;
  } catch (err) {
    // No filtramos el motivo exacto (expirado vs firma inválida vs...) al
    // cliente: solo logueamos internamente para diagnóstico.
    logger.warn({ err: err.message }, 'JWT inválido en requireAuth');
    await maybeAlertJwtFailureBurst(request);
    return reply.code(401).send({ error: 'Sesión inválida o expirada' });
  }
}

/**
 * Cuenta JWT inválidos por IP en una ventana deslizante y dispara una
 * alerta de seguridad si supera el umbral: útil para detectar
 * escaneo de rutas o intentos de forjar/reutilizar tokens robados,
 * algo que el rate-limit genérico no distingue de tráfico normal.
 */
async function maybeAlertJwtFailureBurst(request) {
  const store = getStore();
  const key = `jwt:invalid:${request.ip}`;
  const count = await store.incr(key, env.JWT_FAILURE_ALERT_WINDOW_MS);
  if (count === env.JWT_FAILURE_ALERT_THRESHOLD) {
    await raiseSecurityAlert('rafaga_jwt_invalidos', {
      ip: request.ip,
      url: request.url,
      intentos: count,
    });
  }
}

module.exports = { requireAuth, extractToken };
