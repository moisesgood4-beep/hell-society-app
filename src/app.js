'use strict';

const fastify = require('fastify');
const helmet = require('@fastify/helmet');
const cors = require('@fastify/cors');
const rateLimit = require('@fastify/rate-limit');
const cookie = require('@fastify/cookie');

const env = require('./config/env');
const logger = require('./utils/logger');
const errorHandler = require('./middleware/errorHandler');
const registerRoutes = require('./routes/index');

function buildApp() {
  const app = fastify({
    logger,
    // Detrás de Vercel (y de la mayoría de proxies/CDNs) hay un proxy
    // que añade x-forwarded-for; sin trustProxy, request.ip sería
    // siempre la IP interna del proxy y el rate-limit / bruteForce por
    // IP no funcionarían de verdad. Vercel ya setea ese header solo.
    trustProxy: true,
    // 8) Límite de tamaño del body a nivel del propio servidor HTTP.
    bodyLimit: env.BODY_LIMIT_BYTES,
    // 13) Timeout de conexión/petición.
    connectionTimeout: env.REQUEST_TIMEOUT_MS,
    requestTimeout: env.REQUEST_TIMEOUT_MS,
  });

  // 7) Helmet: cabeceras de seguridad HTTP estándar.
  app.register(helmet, {
    contentSecurityPolicy: false, // este backend no sirve HTML; ajusta si sí lo hace
  });

  // 8) CORS restringido exclusivamente a los dominios del frontend.
  app.register(cors, {
    origin: env.ALLOWED_ORIGINS,
    credentials: true, // necesario para que las cookies httpOnly viajen
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
  });

  // Necesario para leer/escribir las cookies de sesión httpOnly firmadas.
  app.register(cookie, {
    secret: env.COOKIE_SECRET,
    hook: 'onRequest',
  });

  // 4) Rate limiting global por IP (además del específico de /api/login).
  // Si hay REDIS_URL, @fastify/rate-limit comparte el contador entre
  // todas las instancias/invocaciones (crítico en Netlify Functions);
  // si no, cae a su store en memoria por proceso, igual que antes.
  const rateLimitOptions = {
    max: env.RATE_LIMIT_MAX,
    timeWindow: env.RATE_LIMIT_WINDOW_MS,
  };
  if (env.REDIS_URL) {
    // eslint-disable-next-line global-require
    const Redis = require('ioredis');
    rateLimitOptions.redis = new Redis(env.REDIS_URL, {
      lazyConnect: false,
      maxRetriesPerRequest: 2,
    });
  }
  app.register(rateLimit, rateLimitOptions);

  app.setErrorHandler(errorHandler);

  // Ninguna respuesta de /api/* debe cachearse (session, saldo, mensajes
  // privados, etc.) — evita que un proxy/CDN intermedio o el propio
  // navegador guarde datos sensibles y se los sirva después a quien no
  // corresponde.
  app.addHook('onSend', async (request, _reply, payload) => {
    if (request.url.startsWith('/api/')) {
      _reply.header('Cache-Control', 'no-store');
    }
    return payload;
  });

  // Lista negra de IP: corta antes que cualquier otra lógica (incluso
  // antes del rate-limit) si la IP está en IP_BLOCKLIST.
  app.addHook('onRequest', async (request, reply) => {
    if (env.IP_BLOCKLIST.includes(request.ip)) {
      return reply.code(403).send({ error: 'Acceso denegado' });
    }
  });

  app.register(registerRoutes);

  return app;
}

module.exports = buildApp;
