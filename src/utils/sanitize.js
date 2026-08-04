'use strict';

/**
 * Sanitización defensiva de strings provenientes del cliente.
 * No sustituye la validación de esquema (zod) ni la protección que da
 * usar siempre parámetros ligados (Supabase/PostgREST ya parametriza
 * las queries, así que no hay inyección SQL clásica), pero:
 *  - Recorta espacios.
 *  - Elimina caracteres de control invisibles (posible smuggling).
 *  - Limita longitud como red de seguridad adicional.
 */
function sanitizeString(value, { maxLength = 4000 } = {}) {
  if (typeof value !== 'string') return value;
  const stripped = value
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim();
  return stripped.slice(0, maxLength);
}

/**
 * Sanitiza recursivamente todos los strings de un objeto plano
 * (body ya parseado como JSON). Úsalo en un preHandler antes de pasar
 * el body a los servicios.
 */
function sanitizeObject(obj, opts) {
  if (obj == null || typeof obj !== 'object') return obj;
  const out = Array.isArray(obj) ? [] : {};
  for (const [key, value] of Object.entries(obj)) {
    if (typeof value === 'string') {
      out[key] = sanitizeString(value, opts);
    } else if (typeof value === 'object' && value !== null) {
      out[key] = sanitizeObject(value, opts);
    } else {
      out[key] = value;
    }
  }
  return out;
}

module.exports = { sanitizeString, sanitizeObject };
