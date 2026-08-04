'use strict';

const authRoutes = require('./auth.routes');
const apiRoutes = require('./api.routes');
const { issueCsrfTokenRoute } = require('../middleware/csrf');
const env = require('../config/env');

async function registerRoutes(fastify) {
  // El frontend debe pedir este token (una vez que ya tiene cookie de
  // sesión) y reenviarlo en el header x-csrf-token en cada POST/PUT/
  // PATCH/DELETE. Ver src/middleware/csrf.js.
  issueCsrfTokenRoute(fastify);

  // Config pública, sin datos sensibles: solo la base de URLs públicas de
  // Storage, necesaria para construir getPublicUrl() en el cliente sin
  // que el navegador tenga que saber SUPABASE_URL completo por su cuenta
  // ni ninguna clave. No requiere sesión.
  fastify.get('/api/config', async () => ({
    storagePublicBase: `${env.SUPABASE_URL}/storage/v1/object/public`,
  }));

  await fastify.register(authRoutes);
  await fastify.register(apiRoutes);

  // Healthcheck simple, sin datos sensibles, útil para monitoreo.
  fastify.get('/api/health', async () => ({ ok: true }));
}

module.exports = registerRoutes;
