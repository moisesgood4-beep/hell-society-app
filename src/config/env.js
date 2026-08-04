'use strict';

// dotenv solo tiene efecto si existe un archivo .env físico (desarrollo
// local / VPS). En Vercel las variables ya vienen inyectadas
// por la plataforma, así que esta llamada es un no-op inofensivo allí.
require('dotenv').config();

const REQUIRED_VARS = [
  'SUPABASE_URL',
  'SUPABASE_PUBLISHABLE_KEY',
  'SUPABASE_SECRET_KEY',
  'SUPABASE_JWKS_URL',
  'ALLOWED_ORIGIN',
  'COOKIE_SECRET',
];

function required(name) {
  const value = process.env[name];
  if (!value || !value.trim()) {
    // Fallamos al arrancar, nunca en medio de una petición: es preferible
    // que el despliegue falle de forma ruidosa a que sirva tráfico
    // sin credenciales o sin CORS configurado correctamente.
    throw new Error(`[env] Falta la variable de entorno requerida: ${name}`);
  }
  return value.trim();
}

function optional(name, fallback) {
  const value = process.env[name];
  return value && value.trim() ? value.trim() : fallback;
}

for (const name of REQUIRED_VARS) required(name);

const env = {
  NODE_ENV: optional('NODE_ENV', 'production'),
  PORT: parseInt(optional('PORT', '3000'), 10),

  SUPABASE_URL: required('SUPABASE_URL'),
  SUPABASE_PUBLISHABLE_KEY: required('SUPABASE_PUBLISHABLE_KEY'),
  SUPABASE_SECRET_KEY: required('SUPABASE_SECRET_KEY'),
  SUPABASE_JWKS_URL: required('SUPABASE_JWKS_URL'),
  SUPABASE_JWT_ISSUER: optional('SUPABASE_JWT_ISSUER', undefined),
  // Secreto legacy (HS256) de Supabase Auth -- Project Settings → API →
  // JWT Settings ("JWT Secret"), o Project Settings → JWT Keys →
  // "Legacy JWT Secret" si ya visitaste esa pantalla. Si tu proyecto NO
  // migró a "JWT Signing Keys" (firma asimétrica) -- que es la mayoría
  // de los proyectos existentes -- esta variable es OBLIGATORIA para
  // que requireAuth funcione: sin ella, cae a JWKS remoto, que en
  // proyectos legacy no publica ninguna clave y rechaza todo. Ver
  // src/middleware/auth.js.
  SUPABASE_JWT_SECRET: optional('SUPABASE_JWT_SECRET', null),

  ALLOWED_ORIGINS: required('ALLOWED_ORIGIN')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),

  // URL pública fija del sitio, para construir redirects (OAuth, etc.)
  // sin depender del header Host de la petición entrante — un Host
  // falsificado no debe poder decidir a dónde redirigimos al navegador
  // (open redirect / host header injection). Por defecto, el primer
  // origen permitido.
  PUBLIC_APP_URL: optional('PUBLIC_APP_URL', null),

  COOKIE_SECRET: required('COOKIE_SECRET'),
  COOKIE_SECURE: optional('COOKIE_SECURE', 'true') === 'true',

  RATE_LIMIT_MAX: parseInt(optional('RATE_LIMIT_MAX', '100'), 10),
  RATE_LIMIT_WINDOW_MS: parseInt(optional('RATE_LIMIT_WINDOW_MS', '60000'), 10),

  LOGIN_MAX_ATTEMPTS: parseInt(optional('LOGIN_MAX_ATTEMPTS', '5'), 10),
  LOGIN_BLOCK_WINDOW_MS: parseInt(optional('LOGIN_BLOCK_WINDOW_MS', '900000'), 10),
  LOGIN_BLOCK_DURATION_MS: parseInt(optional('LOGIN_BLOCK_DURATION_MS', '900000'), 10),

  BODY_LIMIT_BYTES: parseInt(optional('BODY_LIMIT_BYTES', '102400'), 10),
  REQUEST_TIMEOUT_MS: parseInt(optional('REQUEST_TIMEOUT_MS', '15000'), 10),

  // Opcional: si se define, el store de fuerza bruta / rate-limit usa
  // Redis (consistente entre instancias) en vez de memoria local.
  REDIS_URL: optional('REDIS_URL', null),

  // Umbral a partir del cual se emite una "alerta de seguridad" en logs
  // (ver src/utils/alerts.js) por JWT inválidos repetidos desde una IP.
  JWT_FAILURE_ALERT_THRESHOLD: parseInt(optional('JWT_FAILURE_ALERT_THRESHOLD', '10')),
  JWT_FAILURE_ALERT_WINDOW_MS: parseInt(optional('JWT_FAILURE_ALERT_WINDOW_MS', '300000')),

  // Webhook opcional (ej. Slack incoming webhook) para recibir alertas
  // de seguridad en tiempo real. Si no se define, las alertas solo
  // quedan en los logs (nivel warn/error).
  // IPs bloqueadas manualmente (lista negra), separadas por coma.
  IP_BLOCKLIST: optional('IP_BLOCKLIST', '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
};

if (!env.PUBLIC_APP_URL) env.PUBLIC_APP_URL = env.ALLOWED_ORIGINS[0];

module.exports = env;
