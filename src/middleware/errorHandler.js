'use strict';

const logger = require('../utils/logger');

/**
 * Handler global de errores para Fastify. Se registra una sola vez en
 * app.js con fastify.setErrorHandler(...).
 *
 * Regla de oro: todo lo que pueda contener detalles internos (stack
 * traces, mensajes crudos de Postgres/PostgREST, rutas del filesystem,
 * nombres de tabla) se loguea server-side con logger.error, y al cliente
 * solo se le devuelve un mensaje genérico + status code apropiado.
 */
function errorHandler(error, request, reply) {
  // Errores de validación de Fastify (schema de ruta) -> 400 genérico
  if (error.validation) {
    return reply.code(400).send({ error: 'Solicitud inválida' });
  }

  // Body demasiado grande
  if (error.code === 'FST_ERR_CTP_BODY_TOO_LARGE' || error.statusCode === 413) {
    return reply.code(413).send({ error: 'Cuerpo de la solicitud demasiado grande' });
  }

  // Rate limit (el plugin ya arma su propia respuesta, pero por si acaso)
  if (error.statusCode === 429) {
    return reply.code(429).send({ error: 'Demasiadas solicitudes, intenta más tarde' });
  }

  const statusCode = error.statusCode && error.statusCode < 500 ? error.statusCode : 500;

  logger.error(
    { err: error, reqId: request.id, url: request.url, method: request.method },
    'Error no controlado en request'
  );

  if (statusCode >= 500) {
    return reply.code(500).send({ error: 'Error interno del servidor' });
  }

  return reply.code(statusCode).send({ error: error.message || 'Solicitud inválida' });
}

module.exports = errorHandler;
