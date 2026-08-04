'use strict';

const { getUserClient } = require('../config/supabase');

// Cache muy corto (5s) para no golpear Supabase en cada request de una
// ráfaga legítima (ej. un admin abriendo su panel), sin dejar una
// ventana grande de "sigue siendo admin" tras revocarle el rol.
const roleCache = new Map();
const ROLE_CACHE_TTL_MS = 5000;

async function getOwnRole(accessToken, userId) {
  const cacheKey = `${userId}:${accessToken.slice(-16)}`;
  const cached = roleCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) return cached.role;

  const supabase = getUserClient(accessToken);
  const { data, error } = await supabase.from('profiles').select('role').eq('id', userId).single();
  const role = !error && data ? data.role : null;
  roleCache.set(cacheKey, { role, expiresAt: Date.now() + ROLE_CACHE_TTL_MS });
  return role;
}

/** true si el usuario autenticado es admin global (columna profiles.role). */
async function isGlobalAdmin(accessToken, userId) {
  const role = await getOwnRole(accessToken, userId);
  return role === 'admin';
}

/**
 * true si el usuario es admin/co_admin DE ESA comunidad puntual, o admin
 * global. Nunca confía en un flag mandado por el cliente: siempre relee
 * el registro real de community_members con el propio JWT del usuario
 * (respeta RLS igual que cualquier otra consulta del gateway).
 */
async function isCommunityStaff(accessToken, userId, communityId) {
  if (await isGlobalAdmin(accessToken, userId)) return true;
  const supabase = getUserClient(accessToken);
  const { data, error } = await supabase
    .from('community_members')
    .select('role')
    .eq('community_id', communityId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error || !data) return false;
  return data.role === 'admin' || data.role === 'co_admin';
}

module.exports = { isGlobalAdmin, isCommunityStaff };
