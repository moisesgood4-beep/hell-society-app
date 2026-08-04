'use strict';

const pino = require('pino');
const env = require('../config/env');

// Redactamos cualquier campo que pueda contener secretos, tokens o
// contraseñas antes de que llegue a la salida de logs. "censor" reemplaza
// el valor, nunca lo omite silenciosamente (para notar que existía).
const logger = pino({
  level: env.NODE_ENV === 'production' ? 'info' : 'debug',
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'res.headers["set-cookie"]',
      'body.password',
      'body.access_token',
      'body.refresh_token',
      'body.accessToken',
      'body.refreshToken',
      '*.SUPABASE_SECRET_KEY',
      '*.SUPABASE_PUBLISHABLE_KEY',
      '*.SUPABASE_URL',
      '*.SUPABASE_JWKS_URL',
    ],
    censor: '[REDACTADO]',
  },
});

module.exports = logger;
