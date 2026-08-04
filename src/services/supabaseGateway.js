'use strict';

const env = require('../config/env');
const { getAdminClient } = require('../config/supabase');
const { isGlobalAdmin, isCommunityStaff } = require('./authz');

/**
 * POR QUÉ CAMBIÓ ESTE ARCHIVO
 * La versión anterior reimplementaba a mano cada combinación de
 * select/insert (sin filtros, sin order, sin range configurable), lo
 * cual obligaba a escribir una función nueva por cada patrón de query
 * que el frontend necesitara. he11society en realidad usa el
 * constructor de queries completo de supabase-js (.eq, .order, .in,
 * .match, .ilike, .contains, .or, .filter, .limit, .single...) sobre
 * 33 tablas distintas.
 *
 * En vez de reimplementar ese constructor en el servidor, este gateway
 * hace de PROXY INVERSO hacia el endpoint REST de Supabase
 * (PostgREST), que es exactamente lo que supabase-js llama por debajo.
 * El navegador ya NO habla con Supabase: manda su query (select, eq,
 * order, etc.) como querystring a /api/data/:resource, y este backend:
 *
 *   1. Verifica que :resource esté en RESOURCE_ALLOWLIST (si no,
 *      404 — nada fuera de esta lista es alcanzable).
 *   2. Reenvía la query tal cual a
 *      `${SUPABASE_URL}/rest/v1/<tabla_real>?<querystring>`
 *      usando SUPABASE_PUBLISHABLE_KEY (anon) + el JWT del usuario
 *      como Authorization. Postgres sigue aplicando RLS exactamente
 *      igual que si el navegador llamara a Supabase directo — la
 *      autorización fina no se reimplementa aquí, solo se reubica el
 *      transporte.
 *   3. La SERVICE ROLE KEY nunca se usa en esta ruta ni se acerca al
 *      navegador.
 *
 * Esto no es un "proxy libre": solo tablas de RESOURCE_ALLOWLIST son
 * alcanzables, con las operaciones (select/insert/update/delete) que
 * cada una permite explícitamente, y solo columnas/filas que RLS deje
 * ver al usuario autenticado.
 */

const REST_URL = `${env.SUPABASE_URL}/rest/v1`;

// clave usada en /api/data/:resource -> { tabla real, operaciones permitidas }
const RESOURCE_ALLOWLIST = {
  achievements: { table: 'achievements', operations: ['select'] },
  user_achievements: { table: 'user_achievements', operations: ['select'] },
  attachments: { table: 'attachments', operations: ['select', 'insert', 'delete'] },
  categories: { table: 'categories', operations: ['select'] },
  chat_bubbles: { table: 'chat_bubbles', operations: ['select'] },
  circles: { table: 'circles', operations: ['select', 'insert', 'update', 'delete'] },
  circle_members: { table: 'circle_members', operations: ['select', 'insert', 'delete'] },
  communities: { table: 'communities', operations: ['select', 'insert', 'update', 'delete'] },
  community_cuy_taps: { table: 'community_cuy_taps', operations: ['select', 'insert'] },
  community_invites: { table: 'community_invites', operations: ['select', 'insert', 'update', 'delete'] },
  community_members: { table: 'community_members', operations: ['select', 'insert', 'update', 'delete'] },
  community_messages: { table: 'community_messages', operations: ['select', 'insert', 'update', 'delete'] },
  dm_conversations: { table: 'dm_conversations', operations: ['select', 'insert', 'update'] },
  dm_messages: { table: 'dm_messages', operations: ['select', 'insert', 'update', 'delete'] },
  follows: { table: 'follows', operations: ['select', 'insert', 'delete'] },
  frames: { table: 'frames', operations: ['select'] },
  gifts: { table: 'gifts', operations: ['select'] },
  meet_messages: { table: 'meet_messages', operations: ['select', 'insert'] },
  meet_sessions: { table: 'meet_sessions', operations: ['select', 'insert', 'update'] },
  notifications: { table: 'notifications', operations: ['select', 'update'] },
  posts: { table: 'posts', operations: ['select', 'insert', 'update', 'delete'] },
  private_group_members: { table: 'private_group_members', operations: ['select', 'insert', 'update', 'delete'] },
  private_group_messages: { table: 'private_group_messages', operations: ['select', 'insert', 'update', 'delete'] },
  private_groups: { table: 'private_groups', operations: ['select', 'insert', 'update', 'delete'] },
  profile_flags: { table: 'profile_flags', operations: ['select', 'insert'] },
  profile_private: { table: 'profile_private', operations: ['select', 'insert', 'update'] },
  profile_visits: { table: 'profile_visits', operations: ['select', 'insert'] },
  profile_wall_notes: { table: 'profile_wall_notes', operations: ['select', 'insert', 'delete'] },
  profiles: { table: 'profiles', operations: ['select', 'insert', 'update'] },
  reports: { table: 'reports', operations: ['select', 'insert'] },
  thread_likes: { table: 'thread_likes', operations: ['select', 'insert', 'delete'] },
  threads: { table: 'threads', operations: ['select', 'insert', 'update', 'delete'] },
  user_chat_bubbles: { table: 'user_chat_bubbles', operations: ['select'] },
  user_frames: { table: 'user_frames', operations: ['select'] },
};

const RPC_ALLOWLIST = new Set([
  'record_login_streak',
  'claim_achievement',
  'get_followers_list',
  'get_following_list',
  'get_profile_visit_count',
  'get_profile_visitors',
  'invite_to_community',
  'tap_community_cuy',
  'hide_dm_conversation',
  'leave_community',
  'leave_private_group',
  'respond_community_invite',
  'respond_dm_request',
  'try_match_meet',
  'leave_meet_queue',
  'admin_grant_currency',
  'admin_grant_currency_all',
  'gift_from_creator_stock',
  'open_gift',
  'purchase_item',
  'send_community_gift_message',
  'send_dm_gift_message',
  'send_dm_message',
  'send_gift',
  'send_group_gift_message',
  // Tokens de voz/sala de cine: la app llama a estas RPC directo desde
  // app-10-voice.js / app-11-voice-activities.js (create_livekit_token,
  // create_activity_livekit_token). Tu base de datos ya las genera de
  // forma segura (el token de LiveKit se firma dentro de Postgres, no
  // aquí), así que basta con dejarlas pasar por este mismo proxy.
  'create_livekit_token',
  'create_activity_livekit_token',
]);

// Roleplay (app-17) y Tienda (app-19) arman el nombre de tabla en tiempo
// de ejecución (conf.characterTable, conf.claimTable, `table` según tipo
// de ítem) en vez de usar un literal fijo. Sus nombres reales se agregan
// aquí; si tu base de datos usa otros nombres, ajusta esta lista (son los
// únicos lugares del código donde hace falta tocar algo a mano).
Object.assign(RESOURCE_ALLOWLIST, {
  rp_characters: { table: 'rp_characters', operations: ['select', 'insert', 'update', 'delete'] },
  rp_character_claims: { table: 'rp_character_claims', operations: ['select', 'insert', 'delete'] },
  shop_frames: { table: 'shop_frames', operations: ['select', 'insert', 'update'] },
  shop_bubbles: { table: 'shop_bubbles', operations: ['select', 'insert', 'update'] },
  user_frames_owned: { table: 'user_frames', operations: ['select', 'insert', 'update'] },
  user_bubbles_owned: { table: 'user_chat_bubbles', operations: ['select', 'insert', 'update'] },
});

function assertAllowedResource(resource, operation) {
  const cfg = RESOURCE_ALLOWLIST[resource];
  if (!cfg || !cfg.operations.includes(operation)) {
    const err = new Error('Recurso no permitido');
    err.statusCode = 404;
    throw err;
  }
  return cfg;
}

const ADMIN_ONLY_RPCS = new Set(['admin_grant_currency', 'admin_grant_currency_all']);

// Columnas que solo un admin (global o, para tablas de membresía, de
// esa comunidad puntual) puede escribir. Bloquear esto aquí es defensa
// en profundidad: la autorización real debe vivir en RLS (políticas
// WITH CHECK), pero como este backend es el único punto de paso ahora
// que el navegador no habla con Supabase, tiene sentido no confiar
// ciegamente en que esas políticas ya existen o están bien escritas.
const PROTECTED_COLUMNS = {
  profiles: { columns: ['role', 'verified', 'banned'], scope: 'global' },
  community_members: { columns: ['role'], scope: 'community' },
};

/**
 * Mira, con el cliente admin, qué community_id tiene la fila que se va
 * a modificar (identificada por los mismos filtros `eq.` que ya trae el
 * PATCH, normalmente `id=eq.<uuid>`). Solo se usa para decidir un
 * true/false de autorización — el resultado nunca se devuelve al cliente.
 */
async function lookupCommunityIdForRow(resource, rawQuery) {
  const table = RESOURCE_ALLOWLIST[resource]?.table;
  if (!table) return null;
  const query = sanitizeIncomingQuery(rawQuery);
  query.select = 'community_id';
  query.limit = 1;

  const admin = getAdminClient();
  let builder = admin.from(table).select('community_id').limit(1);
  for (const [key, value] of Object.entries(query)) {
    if (key === 'select' || key === 'limit') continue;
    const raw = Array.isArray(value) ? value[0] : value;
    const m = /^eq\.(.*)$/.exec(String(raw));
    if (m) builder = builder.eq(key, m[1]);
  }
  const { data, error } = await builder.maybeSingle();
  return !error && data ? data.community_id : null;
}

async function assertColumnAuthorized(accessToken, userId, resource, payload, rawQuery) {
  const rule = PROTECTED_COLUMNS[resource];
  if (!rule) return;
  const touched = rule.columns.filter((c) => Object.prototype.hasOwnProperty.call(payload || {}, c));
  if (touched.length === 0) return;

  let allowed = false;
  if (rule.scope === 'global') {
    allowed = await isGlobalAdmin(accessToken, userId);
  } else if (rule.scope === 'community') {
    // La app real nunca manda community_id en el body de este PATCH
    // (solo { role: nuevoRol } filtrado por id de la fila) — hay que
    // averiguarlo mirando la fila que se está por modificar, con el
    // cliente admin (esta consulta interna nunca se expone al cliente).
    let communityId = payload && payload.community_id;
    if (!communityId) communityId = await lookupCommunityIdForRow(resource, rawQuery);
    allowed = communityId ? await isCommunityStaff(accessToken, userId, communityId) : false;
  }

  if (!allowed) {
    const err = new Error('No autorizado para modificar ese campo');
    err.statusCode = 403;
    throw err;
  }
}

function assertAllowedRpc(fnName) {
  if (!RPC_ALLOWLIST.has(fnName)) {
    const err = new Error('Función no permitida');
    err.statusCode = 404;
    throw err;
  }
}

/**
 * Reenvía la petición al REST de Supabase (PostgREST) a nombre del
 * usuario. Nunca usa la service role key.
 */
async function forwardToPostgrest({ accessToken, table, method, query = {}, body, prefer }) {
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) {
      for (const v of value) qs.append(key, v);
    } else {
      qs.append(key, value);
    }
  }
  const url = `${REST_URL}/${table}${qs.toString() ? `?${qs.toString()}` : ''}`;

  const headers = {
    apikey: env.SUPABASE_PUBLISHABLE_KEY,
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
  };
  if (prefer) headers.Prefer = prefer;

  const res = await fetch(url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch (_e) {
      data = text;
    }
  }

  if (!res.ok) {
    const err = new Error('No se pudo completar la operación');
    err.statusCode = res.status === 401 || res.status === 403 ? 403 : 502;
    err.cause = data;
    throw err;
  }

  return data;
}

/**
 * Filtra qué parámetros de query se reenvían a PostgREST: `select`,
 * `order`, `limit`, `offset` tal cual, y cualquier filtro de columna
 * (`<columna>=eq.<valor>`, `<columna>=not.eq.<valor>`, `or=(...)`, etc.)
 * siempre que el nombre de columna sea un identificador válido. Esto
 * evita que el cliente inyecte parámetros PostgREST no contemplados.
 */
const SAFE_TOP_LEVEL_PARAMS = new Set(['select', 'order', 'limit', 'offset', 'or', 'and']);
const COLUMN_NAME_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

function sanitizeIncomingQuery(rawQuery) {
  const out = {};
  for (const [key, value] of Object.entries(rawQuery || {})) {
    if (SAFE_TOP_LEVEL_PARAMS.has(key)) {
      out[key] = value;
      continue;
    }
    if (COLUMN_NAME_RE.test(key)) {
      out[key] = value;
    }
  }
  return out;
}

/** SELECT: GET /rest/v1/<tabla>?<query completa> */
async function selectResource(accessToken, resource, rawQuery) {
  const cfg = assertAllowedResource(resource, 'select');
  const query = sanitizeIncomingQuery(rawQuery);
  const safeLimit = Math.min(Math.max(parseInt(query.limit, 10) || 50, 1), 200);
  query.limit = safeLimit;

  return forwardToPostgrest({ accessToken, table: cfg.table, method: 'GET', query });
}

/** INSERT: POST /rest/v1/<tabla> (soporta upsert vía header Prefer) */
async function insertResource(accessToken, userId, resource, payload, { upsert = false, select } = {}) {
  const cfg = assertAllowedResource(resource, 'insert');
  await assertColumnAuthorized(accessToken, userId, resource, payload);
  const safePayload = await guardMembershipInsert(accessToken, userId, resource, payload);
  const prefer = upsert
    ? 'return=representation,resolution=merge-duplicates'
    : 'return=representation';
  const query = select ? { select } : {};
  return forwardToPostgrest({ accessToken, table: cfg.table, method: 'POST', query, body: safePayload, prefer });
}

/**
 * circle_members y private_group_members permiten que cualquier miembro
 * se auto-inserte con el `role` que quiera en el body (así funciona hoy
 * el flujo normal de "crear círculo -> soy admin"). Sin este chequeo,
 * cualquiera podría auto-declararse 'admin' de un círculo/grupo ya
 * existente. Solo se permite un role distinto de 'member' cuando la fila
 * es el primer miembro de ese circle_id/group_id (o sea, se está
 * creando la entidad recién).
 */
const MEMBERSHIP_TABLES = {
  circle_members: 'circle_id',
  private_group_members: 'group_id',
};

async function guardMembershipInsert(accessToken, userId, resource, payload) {
  const parentIdField = MEMBERSHIP_TABLES[resource];
  if (!parentIdField) return payload;
  const rows = Array.isArray(payload) ? payload : [payload];
  const table = RESOURCE_ALLOWLIST[resource].table;

  return Promise.all(
    rows.map(async (row) => {
      if (!row || row.role === undefined || row.role === 'member') return row;
      const parentId = row[parentIdField];
      if (!parentId) return { ...row, role: 'member' };
      // Chequeo interno con el cliente admin (bypassa RLS a propósito):
      // necesitamos saber si YA existe algún miembro para este
      // circle_id/group_id sin importar si RLS le ocultaría esas filas
      // al usuario actual (que todavía no es miembro). El resultado
      // nunca se expone al cliente, solo decide un true/false.
      const admin = getAdminClient();
      const { count, error } = await admin
        .from(table)
        .select('id', { count: 'exact', head: true })
        .eq(parentIdField, parentId);
      const isFirstMember = !error && count === 0;
      return isFirstMember ? row : { ...row, role: 'member' };
    })
  ).then((out) => (Array.isArray(payload) ? out : out[0]));
}

/** UPDATE: PATCH /rest/v1/<tabla>?<filtros> */
async function updateResource(accessToken, userId, resource, rawQuery, payload) {
  const cfg = assertAllowedResource(resource, 'update');
  await assertColumnAuthorized(accessToken, userId, resource, payload, rawQuery);
  const query = sanitizeIncomingQuery(rawQuery);
  return forwardToPostgrest({
    accessToken,
    table: cfg.table,
    method: 'PATCH',
    query,
    body: payload,
    prefer: 'return=representation',
  });
}

/** DELETE: DELETE /rest/v1/<tabla>?<filtros> */
async function deleteResource(accessToken, resource, rawQuery) {
  const cfg = assertAllowedResource(resource, 'delete');
  const query = sanitizeIncomingQuery(rawQuery);
  return forwardToPostgrest({
    accessToken,
    table: cfg.table,
    method: 'DELETE',
    query,
    prefer: 'return=representation',
  });
}

/** RPC: POST /rest/v1/rpc/<fnName> */
async function callRpc(accessToken, userId, fnName, args = {}) {
  assertAllowedRpc(fnName);
  if (ADMIN_ONLY_RPCS.has(fnName) && !(await isGlobalAdmin(accessToken, userId))) {
    const err = new Error('No autorizado');
    err.statusCode = 403;
    throw err;
  }
  return forwardToPostgrest({
    accessToken,
    table: `rpc/${fnName}`,
    method: 'POST',
    body: args,
    prefer: 'return=representation',
  });
}

module.exports = {
  selectResource,
  insertResource,
  updateResource,
  deleteResource,
  callRpc,
  RESOURCE_ALLOWLIST,
  RPC_ALLOWLIST,
};
