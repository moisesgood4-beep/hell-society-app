'use strict';

const { getAnonClient, getAdminClient, getOAuthClient } = require('../config/supabase');
const { getStore } = require('../utils/store');
const env = require('../config/env');

/**
 * Intenta iniciar sesion contra Supabase Auth. Nunca devuelve la URL de
 * Supabase ni las API keys; solo devuelve lo minimo necesario para que
 * el frontend sepa que quedo logueado (el token real vive en una cookie
 * httpOnly que el JS del navegador no puede leer).
 */
async function login({ email, password }) {
  const client = getAnonClient();
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error || !data.session) {
    return { ok: false, error: error?.message || 'Credenciales invalidas' };
  }
  return {
    ok: true,
    session: data.session, // { access_token, refresh_token, expires_in, ... }
    user: { id: data.user.id, email: data.user.email },
  };
}

/**
 * Registro con email/contrasena. `metadata` viaja como user_metadata
 * (username, name, ip, location, device -- lo mismo que antes mandaba
 * el frontend en `options.data`). `emailRedirectTo` debe ser una URL ya
 * permitida en la config de Supabase Auth (ej. .../verify.html).
 */
async function signUp({ email, password, metadata, emailRedirectTo }) {
  const client = getAnonClient();
  const { data, error } = await client.auth.signUp({
    email,
    password,
    options: { data: metadata, emailRedirectTo },
  });
  if (error) {
    return { ok: false, error: error.message };
  }
  return {
    ok: true,
    user: data.user ? { id: data.user.id, email: data.user.email } : null,
    session: data.session || null, // null si Supabase exige confirmar el email antes
  };
}

/** Invalida la sesion del lado de Supabase usando el access token actual. */
async function logout(accessToken) {
  if (!accessToken) return;
  try {
    const admin = getAdminClient();
    // scope 'local' revoca solo esta sesion/token, no todas las del usuario.
    await admin.auth.admin.signOut(accessToken, 'local');
  } catch (_err) {
    // Si el token ya expiro o es invalido, no pasa nada: igual vamos a
    // borrar la cookie del lado del cliente. No filtramos el motivo.
  }
}

/**
 * Intercambia un refresh_token por un access_token nuevo. Supabase rota
 * el refresh_token en cada uso (uno nuevo, el viejo queda invalidado),
 * así que si alguien roba un refresh_token de una cookie vieja/filtrada,
 * usarlo una vez ya deja al legítimo dueño con un token distinto la
 * próxima vez -- eso es lo que detecta el robo, no lo que lo previene,
 * pero es la señal que da pie a revocar todo si hace falta.
 */
async function refresh(refreshToken) {
  const client = getAnonClient();
  const { data, error } = await client.auth.refreshSession({ refresh_token: refreshToken });
  if (error || !data.session) {
    return { ok: false, error: error?.message || 'Sesion invalida' };
  }
  return { ok: true, session: data.session, user: { id: data.user.id, email: data.user.email } };
}

/** Devuelve el usuario actual a partir de un access_token valido. */
async function getUserFromToken(accessToken) {
  if (!accessToken) return null;
  const client = getAnonClient();
  const { data, error } = await client.auth.getUser(accessToken);
  if (error || !data.user) return null;
  return { id: data.user.id, email: data.user.email };
}

/** Opciones estandar y seguras para las cookies de sesion. */
function sessionCookieOptions(maxAgeSeconds) {
  return {
    httpOnly: true, // inaccesible desde JS del navegador (mitiga XSS robando el token)
    secure: env.COOKIE_SECURE, // solo por HTTPS en produccion
    sameSite: 'strict', // mitiga CSRF
    path: '/',
    maxAge: maxAgeSeconds,
    signed: true,
  };
}

/**
 * OAuth (Google / GitHub) -- flujo PKCE server-side
 * El navegador nunca ve el code_verifier ni llama a supabase-js: solo
 * navega a /api/auth/oauth/:provider (redirige a Supabase) y vuelve a
 * /api/auth/callback (que ya deja la sesion en cookies httpOnly, igual
 * que /api/login). El code_verifier que genera supabase-js internamente
 * se guarda en nuestro store compartido (Redis/memoria), indexado por
 * un `state` de un solo uso que viaja en una cookie corta.
 */
function makeStoreAdapter(state) {
  const store = getStore();
  const k = (key) => `oauth:${state}:${key}`;
  return {
    async getItem(key) {
      const v = await store.get(k(key));
      return v === null || v === undefined ? null : v;
    },
    async setItem(key, value) {
      await store.set(k(key), value, 5 * 60 * 1000); // 5 min, igual que la validez del code de Supabase
    },
    async removeItem(key) {
      await store.delete(k(key));
    },
  };
}

const ALLOWED_OAUTH_PROVIDERS = new Set(['google', 'github', 'discord']);

/** Devuelve la URL de autorizacion de Supabase para redirigir al navegador. */
async function startOAuth(provider, state, callbackUrl) {
  if (!ALLOWED_OAUTH_PROVIDERS.has(provider)) {
    const err = new Error('Proveedor OAuth no soportado');
    err.statusCode = 400;
    throw err;
  }
  const client = getOAuthClient(makeStoreAdapter(state));
  const { data, error } = await client.auth.signInWithOAuth({
    provider,
    options: { redirectTo: callbackUrl, skipBrowserRedirect: true },
  });
  if (error || !data?.url) {
    const err = new Error('No se pudo iniciar sesion OAuth');
    err.statusCode = 502;
    throw err;
  }
  return data.url;
}

/** Intercambia el ?code= que Supabase devuelve por una sesion real. */
async function completeOAuth(code, state) {
  const client = getOAuthClient(makeStoreAdapter(state));
  const { data, error } = await client.auth.exchangeCodeForSession(code);
  if (error || !data.session) {
    return { ok: false, error: error?.message || 'No se pudo completar el inicio de sesion' };
  }
  return {
    ok: true,
    session: data.session,
    user: { id: data.user.id, email: data.user.email },
  };
}

/**
 * Confirma una sesion que llego por el link de verificacion de email
 * (Supabase manda access_token/refresh_token en el fragmento #hash de
 * la URL de verify.html -- eso solo lo puede leer el navegador, no hay
 * forma de evitarlo). Aqui solo se valida que el token sea real antes
 * de convertirlo en cookies httpOnly; nunca se guarda en localStorage
 * ni se vuelve a exponer al JS de la pagina.
 */
async function confirmFromTokens({ accessToken, refreshToken, expiresIn }) {
  const user = await getUserFromToken(accessToken);
  if (!user) return { ok: false, error: 'Token de verificacion invalido o expirado' };
  return {
    ok: true,
    user,
    session: { access_token: accessToken, refresh_token: refreshToken, expires_in: expiresIn || 3600 },
  };
}

module.exports = {
  login,
  signUp,
  logout,
  refresh,
  getUserFromToken,
  confirmFromTokens,
  sessionCookieOptions,
  startOAuth,
  completeOAuth,
  ALLOWED_OAUTH_PROVIDERS,
};
