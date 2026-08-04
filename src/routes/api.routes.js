'use strict';

const { z } = require('zod');
const { requireAuth } = require('../middleware/auth');
const { requireCsrf } = require('../middleware/csrf');
const { validateBody } = require('../middleware/validate');
const { sanitizeObject } = require('../utils/sanitize');
const storageService = require('../services/storageService');
const gateway = require('../services/supabaseGateway');

const signUploadSchema = z.object({
  bucket: z.enum(['avatars', 'attachments']),
  path: z.string().min(1).max(400),
});

async function apiRoutes(fastify) {
  // Todas las rutas de este plugin exigen sesión válida, y las mutantes
  // (POST/PUT/PATCH/DELETE) además exigen el token CSRF (ver
  // src/middleware/csrf.js -- requireCsrf ya ignora GET/HEAD/OPTIONS).
  fastify.addHook('preHandler', requireAuth);
  fastify.addHook('preHandler', requireCsrf);

  // --- Gateway genérico (proxy PostgREST) ---
  // Ver src/services/supabaseGateway.js: solo tablas en RESOURCE_ALLOWLIST
  // son alcanzables, con RLS aplicado igual que antes vía el JWT del
  // usuario. El querystring (select, order, eq.*, in.*, etc.) lo arma el
  // shim del frontend (assets/js/api-client.js) igual que lo hacía
  // supabase-js en el navegador — esto es lo que atiende TODAS las
  // llamadas .from(...) del sitio (perfiles, comunidades, mensajes,
  // círculos, tienda, roleplay, etc.).
  fastify.get('/api/data/:resource', async (request) => {
    return gateway.selectResource(request.accessToken, request.params.resource, request.query);
  });

  fastify.post('/api/data/:resource', async (request) => {
    const body = sanitizeObject(request.body ?? {});
    const upsert = request.query?.upsert === 'true' || request.query?.upsert === true;
    const select = request.query?.select;
    return gateway.insertResource(request.accessToken, request.params.resource, body, { upsert, select });
  });

  fastify.patch('/api/data/:resource', async (request) => {
    const body = sanitizeObject(request.body ?? {});
    return gateway.updateResource(request.accessToken, request.params.resource, request.query, body);
  });

  fastify.delete('/api/data/:resource', async (request) => {
    return gateway.deleteResource(request.accessToken, request.params.resource, request.query);
  });

  // Atiende TODAS las llamadas .rpc(...) del sitio (envío de regalos,
  // seguidores, invitaciones, tokens de voz/cine, etc.) — ver
  // RPC_ALLOWLIST en supabaseGateway.js.
  fastify.post('/api/rpc/:fnName', async (request) => {
    const args = sanitizeObject(request.body ?? {});
    return gateway.callRpc(request.accessToken, request.params.fnName, args);
  });

  // --- Storage (avatares, adjuntos del foro) ---
  // Devuelve un token de subida de un solo uso; el navegador sube el
  // archivo DIRECTO a Supabase Storage con ese token (ver storageService.js
  // para el porqué: límite de body de Vercel). El backend nunca ve los
  // bytes del archivo, pero sí controla, vía RLS + el JWT del usuario, a
  // qué bucket/ruta puede subir.
  fastify.post(
    '/api/storage/sign-upload',
    { preHandler: validateBody(signUploadSchema) },
    async (request) => {
      const { bucket, path } = request.body;
      return storageService.createSignedUploadUrl(request.accessToken, bucket, path);
    }
  );
}

module.exports = apiRoutes;
