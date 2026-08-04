'use strict';

const { sanitizeObject } = require('../utils/sanitize');

/**
 * Devuelve un preHandler de Fastify que:
 *  1) Sanitiza los strings del body/query (trim, quita caracteres de
 *     control, limita longitud).
 *  2) Valida la forma resultante contra un esquema zod.
 *  3) Si es válido, reemplaza request.body/query por los datos ya
 *     tipados y "parseados" (zod aplica defaults, coerce, etc).
 *  4) Si no es válido, responde 400 con un mensaje genérico (sin
 *     exponer detalles internos del esquema más allá de qué campo falló).
 *
 * Uso:
 *   fastify.post('/api/login', { preHandler: validateBody(loginSchema) }, handler)
 */
function validateBody(schema) {
  return async function (request, reply) {
    const clean = sanitizeObject(request.body ?? {});
    const result = schema.safeParse(clean);
    if (!result.success) {
      return reply.code(400).send({
        error: 'Datos de entrada inválidos',
        issues: result.error.issues.map((i) => ({
          path: i.path.join('.'),
          message: i.message,
        })),
      });
    }
    request.body = result.data;
  };
}

function validateQuery(schema) {
  return async function (request, reply) {
    const clean = sanitizeObject(request.query ?? {});
    const result = schema.safeParse(clean);
    if (!result.success) {
      return reply.code(400).send({
        error: 'Parámetros de consulta inválidos',
        issues: result.error.issues.map((i) => ({
          path: i.path.join('.'),
          message: i.message,
        })),
      });
    }
    request.query = result.data;
  };
}

module.exports = { validateBody, validateQuery };
