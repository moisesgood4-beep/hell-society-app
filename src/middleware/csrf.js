'use strict';

const crypto = require('crypto');
const env = require('../config/env');

/**
 * Las cookies de sesión ya usan `sameSite: 'strict'`, lo que en la
 * práctica bloquea que un sitio de terceros las adjunte en sus
 * peticiones — eso ya mitiga la mayoría de CSRF "clásico". Aun así,
 * añadimos double-submit cookie como defensa en profundidad (por si en
 * el futuro se relaja sameSite para permitir integraciones, o por
 * navegadores/proxies con comportamientos distintos):
 *
 *  1. GET /api/csrf-token pone una cookie NO-httpOnly `csrf-token` con
 *     un valor aleatorio y lo devuelve también en el body.
 *  2. El frontend debe reenviar ese valor en el header `x-csrf-token`
 *     en cada POST/PUT/PATCH/DELETE.
 *  3. requireCsrf compara cookie vs header con comparación de tiempo
 *     constante; si no coinciden, 403.
 *
 * No se aplica a GET/HEAD/OPTIONS (no mutan estado). SÍ se aplica a
 * /api/login (y a /api/register, /api/refresh, /api/logout): aunque
 * todavía no exista sesión, el frontend (assets/js/api-client.js,
 * apiFetchInner) ya pide el token de /api/csrf-token automáticamente
 * antes de CUALQUIER POST/PUT/PATCH/DELETE, login incluido, así que
 * exigirlo ahí también es gratis y cierra un vector de CSRF sobre el
 * propio formulario de login (fijación de sesión / login CSRF).
 */

const CSRF_COOKIE = 'csrf-token';
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function issueCsrfTokenRoute(fastify) {
  fastify.get('/api/csrf-token', async (request, reply) => {
    const token = crypto.randomBytes(32).toString('hex');
    reply.setCookie(CSRF_COOKIE, token, {
      httpOnly: false, // el frontend necesita LEER este valor para reenviarlo en el header
      secure: env.COOKIE_SECURE,
      sameSite: 'strict',
      path: '/',
      maxAge: 60 * 60 * 2, // 2 horas
    });
    return reply.send({ csrfToken: token });
  });
}

function timingSafeEqual(a, b) {
  const bufA = Buffer.from(a || '', 'utf8');
  const bufB = Buffer.from(b || '', 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

async function requireCsrf(request, reply) {
  if (SAFE_METHODS.has(request.method)) return;

  const cookieToken = request.cookies?.[CSRF_COOKIE];
  const headerToken = request.headers['x-csrf-token'];

  if (!cookieToken || !headerToken || !timingSafeEqual(cookieToken, headerToken)) {
    return reply.code(403).send({ error: 'Token CSRF inválido o ausente' });
  }
}

module.exports = { requireCsrf, issueCsrfTokenRoute, CSRF_COOKIE };
