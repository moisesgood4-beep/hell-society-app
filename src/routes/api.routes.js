'use strict';

const { z } = require('zod');
const { requireAuth } = require('../middleware/auth');
const { requireCsrf } = require('../middleware/csrf');
const { validateBody } = require('../middleware/validate');
const { sanitizeObject } = require('../utils/sanitize');
const { getStore } = require('../utils/store');
const env = require('../config/env');
const storageService = require('../services/storageService');
const gateway = require('../services/supabaseGateway');

const signUploadSchema = z.object({
  bucket: z.enum(['avatars', 'attachments']),
  path: z.string().min(1).max(400),
});

// Rate limit adicional POR USUARIO (no solo por IP): el rate-limit
// global de app.js cuenta por IP, así que varios usuarios detrás del
// mismo NAT/proxy corporativo no se afectan entre sí, pero tampoco
// frena a un único usuario autenticado haciendo scraping/abuso desde
// IPs rotativas. Ventana más corta y estricta que la global.
const USER_RATE_LIMIT_MAX = 60;
const USER_RATE_LIMIT_WINDOW_MS = 60000;

async function perUserRateLimit(request, reply) {
  const store = getStore();
  const key = `ratelimit:user:${request.user.sub}`;
  const count = await store.incr(key, USER_RATE_LIMIT_WINDOW_MS);
  if (count > USER_RATE_LIMIT_MAX) {
    return reply.code(429).send({ error: 'Demasiadas solicitudes, intenta más tarde' });
  }
}

async function apiRoutes(fastify) {
  // Todas las rutas de este plugin exigen sesión válida, y las mutantes
  // (POST/PUT/PATCH/DELETE) además exigen el token CSRF (ver
  // src/middleware/csrf.js -- requireCsrf ya ignora GET/HEAD/OPTIONS).
  fastify.addHook('preHandler', requireAuth);
  fastify.addHook('preHandler', requireCsrf);
  fastify.addHook('preHandler', perUserRateLimit);

  // --- Gateway genérico (proxy PostgREST) ---
  // Ver src/services/supabaseGateway.js: solo tablas en RESOURCE_ALLOWLIST
  // son alcanzables, con RLS aplicado igual que antes vía el JWT del
  // usuario, más columnas protegidas (role/verified/banned) que exigen
  // verificación server-side de rol real. El querystring (select, order,
  // eq.*, in.*, etc.) lo arma el shim del frontend
  // (assets/js/api-client.js) igual que lo hacía supabase-js.
  fastify.get('/api/data/:resource', async (request) => {
    return gateway.selectResource(request.accessToken, request.params.resource, request.query);
  });

  fastify.post('/api/data/:resource', async (request) => {
    const body = sanitizeObject(request.body ?? {});
    const upsert = request.query?.upsert === 'true' || request.query?.upsert === true;
    const select = request.query?.select;
    return gateway.insertResource(request.accessToken, request.user.sub, request.params.resource, body, {
      upsert,
      select,
    });
  });

  fastify.patch('/api/data/:resource', async (request) => {
    const body = sanitizeObject(request.body ?? {});
    return gateway.updateResource(request.accessToken, request.user.sub, request.params.resource, request.query, body);
  });

  fastify.delete('/api/data/:resource', async (request) => {
    return gateway.deleteResource(request.accessToken, request.params.resource, request.query);
  });

  // Atiende TODAS las llamadas .rpc(...) del sitio (envío de regalos,
  // seguidores, invitaciones, tokens de voz/cine, etc.) — ver
  // RPC_ALLOWLIST/ADMIN_ONLY_RPCS en supabaseGateway.js.
  fastify.post('/api/rpc/:fnName', async (request) => {
    const args = sanitizeObject(request.body ?? {});
    return gateway.callRpc(request.accessToken, request.user.sub, request.params.fnName, args);
  });

  // --- Storage (avatares, adjuntos del foro) ---
  // Devuelve un token de subida de un solo uso; el navegador sube el
  // archivo DIRECTO a Supabase Storage con ese token (ver storageService.js
  // para el porqué: límite de body de Vercel). El backend nunca ve los
  // bytes del archivo, pero sí controla, vía RLS + el JWT del usuario, a
  // qué bucket/ruta puede subir; para "avatars" además fuerza que la
  // ruta empiece con el propio ID del usuario.
  fastify.post(
    '/api/storage/sign-upload',
    { preHandler: validateBody(signUploadSchema) },
    async (request) => {
      const { bucket, path } = request.body;
      return storageService.createSignedUploadUrl(request.accessToken, request.user.sub, bucket, path);
    }
  );
}

module.exports = apiRoutes;
