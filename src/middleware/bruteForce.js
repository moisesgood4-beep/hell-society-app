'use strict';

const env = require('../config/env');
const { getStore } = require('../utils/store');
const { raiseSecurityAlert } = require('../utils/alerts');

/**
 * Ahora respaldado por src/utils/store.js: usa Redis si REDIS_URL está
 * definido (recomendado, sobre todo en Vercel donde cada
 * invocación puede correr en una instancia distinta), y cae a memoria
 * en su defecto. Ver ese archivo para el porqué.
 */

function getClientIp(request) {
  return request.ip;
}

function blockKey(ip) {
  return `login:blocked:${ip}`;
}

function countKey(ip) {
  return `login:attempts:${ip}`;
}

/**
 * preHandler: corta la petición ANTES de tocar Supabase si la IP está
 * bloqueada por demasiados intentos fallidos recientes.
 */
async function checkBruteForce(request, reply) {
  const ip = getClientIp(request);
  const store = getStore();

  const blockedUntil = await store.get(blockKey(ip));
  if (blockedUntil && Date.now() < blockedUntil) {
    const retryAfterSec = Math.ceil((blockedUntil - Date.now()) / 1000);
    reply.header('Retry-After', retryAfterSec);
    return reply.code(429).send({
      error: 'Demasiados intentos fallidos. Intenta más tarde.',
      retryAfterSeconds: retryAfterSec,
    });
  }
}

/** Llamar tras un login fallido para incrementar el contador de esa IP. */
async function registerFailedAttempt(request) {
  const ip = getClientIp(request);
  const store = getStore();

  const count = await store.incr(countKey(ip), env.LOGIN_BLOCK_WINDOW_MS);

  if (count >= env.LOGIN_MAX_ATTEMPTS) {
    const blockedUntil = Date.now() + env.LOGIN_BLOCK_DURATION_MS;
    await store.set(blockKey(ip), blockedUntil, env.LOGIN_BLOCK_DURATION_MS);
    await raiseSecurityAlert('ip_bloqueada_por_fuerza_bruta', {
      ip,
      intentosFallidos: count,
      bloqueadaPorMs: env.LOGIN_BLOCK_DURATION_MS,
    });
  }
}

/** Llamar tras un login exitoso para limpiar el historial de esa IP. */
async function registerSuccess(request) {
  const ip = getClientIp(request);
  const store = getStore();
  await store.delete(countKey(ip));
  await store.delete(blockKey(ip));
}

module.exports = { checkBruteForce, registerFailedAttempt, registerSuccess };
