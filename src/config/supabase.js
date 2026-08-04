'use strict';

const { createClient } = require('@supabase/supabase-js');
const env = require('./env');

/**
 * Cliente ADMIN (service_role).
 * - Bypassa Row Level Security.
 * - Se usa SOLO para operaciones puramente administrativas y controladas
 *   por nuestra propia lógica de autorización en el backend
 *   (ej. login/registro contra Supabase Auth, revocar sesiones, tareas
 *   internas de moderación/admin).
 * - Nunca se expone directa ni indirectamente al cliente HTTP.
 */
let adminClient = null;
function getAdminClient() {
  if (!adminClient) {
    adminClient = createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  }
  return adminClient;
}

/**
 * Cliente "a nombre del usuario".
 * - Usa la clave PUBLICABLE (anon), la misma pensada para ser pública.
 * - Se le adjunta el access_token del usuario ya autenticado como header
 *   Authorization, de modo que Postgres aplica las políticas de RLS
 *   como si el propio usuario estuviera llamando a Supabase.
 * - Este es el patrón recomendado por Supabase para backends "proxy":
 *   la autorización fina sigue viviendo en RLS, no hay que reimplementar
 *   cada política a mano en Node.
 */
function getUserClient(accessToken) {
  return createClient(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  });
}

/**
 * Cliente anónimo (sin sesión), solo para operaciones previas al login
 * como signInWithPassword. Igualmente corre en el servidor, nunca en
 * el navegador.
 */
let anonClient = null;
function getAnonClient() {
  if (!anonClient) {
    anonClient = createClient(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  }
  return anonClient;
}

/**
 * Cliente para el flujo OAuth (PKCE) server-side. `storageAdapter` es un
 * objeto { getItem, setItem, removeItem } que persiste el code_verifier
 * en nuestro store compartido (Redis/memoria) en vez de localStorage
 * (que no existe en el servidor). Ver services/authService.js.
 */
function getOAuthClient(storageAdapter) {
  return createClient(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY, {
    auth: {
      flowType: 'pkce',
      autoRefreshToken: false,
      persistSession: true,
      detectSessionInUrl: false,
      storage: storageAdapter,
    },
  });
}

module.exports = { getAdminClient, getUserClient, getAnonClient, getOAuthClient };
