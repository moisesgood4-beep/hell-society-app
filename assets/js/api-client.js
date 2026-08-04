'use strict';

/**
 * ============================================================
 * api-client.js — reemplazo de @supabase/supabase-js en el navegador
 * ============================================================
 * Este archivo existe para que TODO el resto del frontend
 * (app-01-core.js ... app-21-onboarding.js) siga funcionando sin
 * cambios: siguen escribiendo `supabase.from('tabla').select().eq(...)`,
 * `supabase.rpc(...)`, `supabase.auth.*` y `supabase.storage.from(...)`
 * exactamente igual que antes.
 *
 * La diferencia es que, en vez de hablar con Supabase directo (con la
 * clave anon expuesta en el navegador), cada llamada termina en un
 * fetch() a `/api/...` de nuestro propio backend, que reenvía la
 * petición a Supabase desde el servidor usando el JWT de la sesión
 * (guardado en una cookie httpOnly que este archivo NUNCA lee ni
 * toca) — RLS se sigue aplicando igual que siempre.
 *
 * Debe cargarse ANTES de app-01-core.js y DESPUÉS de quitar el
 * <script> del CDN de supabase-js (ver index.html).
 */
(function (global) {
  const API_BASE = ''; // mismo origen: el frontend se sirve desde el mismo proyecto de Vercel

  /* ---------------------------------------------------------
     CSRF: se pide una vez al cargar la página y se reenvía en
     cada POST/PUT/PATCH/DELETE, igual que documenta el backend.
  --------------------------------------------------------- */
  let csrfTokenPromise = null;
  function getCsrfToken() {
    if (!csrfTokenPromise) {
      csrfTokenPromise = fetch(API_BASE + '/api/csrf-token', { credentials: 'include' })
        .then(function (r) { return r.json(); })
        .then(function (j) { return j.csrfToken; })
        .catch(function () { csrfTokenPromise = null; return null; });
    }
    return csrfTokenPromise;
  }

  const MUTATING = { POST: 1, PUT: 1, PATCH: 1, DELETE: 1 };

  async function apiFetch(path, options) {
    options = options || {};
    const method = (options.method || 'GET').toUpperCase();
    const headers = Object.assign({}, options.headers || {});
    let body = options.body;

    if (body !== undefined && !(body instanceof FormData)) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(body);
    }
    if (MUTATING[method]) {
      const csrfToken = await getCsrfToken();
      if (csrfToken) headers['x-csrf-token'] = csrfToken;
    }

    let res;
    try {
      res = await fetch(API_BASE + path, { method, headers, body, credentials: 'include' });
    } catch (networkErr) {
      return { data: null, error: { message: 'Error de red', details: networkErr.message } };
    }

    let json = null;
    const text = await res.text();
    if (text) {
      try { json = JSON.parse(text); } catch (_e) { json = null; }
    }

    if (!res.ok) {
      return { data: null, error: (json && (json.error ? { message: json.error, issues: json.issues } : json)) || { message: 'Error ' + res.status } };
    }
    return { data: json, error: null };
  }

  /* ---------------------------------------------------------
     Query builder compatible con supabase-js, traduce a la sintaxis
     de filtros de PostgREST que espera /api/data/:resource
     (col=eq.valor, order=col.asc, etc.) — ver src/services/supabaseGateway.js.
  --------------------------------------------------------- */
  function encodeValue(v) {
    if (v === null) return 'null';
    if (Array.isArray(v)) return v.map(String).join(',');
    return String(v);
  }

  class QueryBuilder {
    constructor(resource) {
      this.resource = resource;
      this.method = 'GET';
      this.params = {}; // clave -> valor (o array de valores) de querystring
      this.body = undefined;
      this.singleMode = null; // 'single' | 'maybeSingle' | null
      this._promise = null;
    }

    _addFilter(column, expr) {
      const existing = this.params[column];
      if (existing === undefined) this.params[column] = expr;
      else if (Array.isArray(existing)) existing.push(expr);
      else this.params[column] = [existing, expr];
      return this;
    }

    select(cols) {
      this.params.select = cols || '*';
      if (this.method === 'GET' && !this._explicitMethod) this.method = 'GET';
      return this;
    }
    insert(rows, opts) {
      this.method = 'POST';
      this.body = rows;
      this._explicitMethod = true;
      if (opts && opts.upsert) this._upsert = true;
      return this;
    }
    upsert(rows) {
      this.method = 'POST';
      this.body = rows;
      this._explicitMethod = true;
      this._upsert = true;
      return this;
    }
    update(patch) {
      this.method = 'PATCH';
      this.body = patch;
      this._explicitMethod = true;
      return this;
    }
    delete() {
      this.method = 'DELETE';
      this._explicitMethod = true;
      return this;
    }

    eq(col, val) { return this._addFilter(col, 'eq.' + encodeValue(val)); }
    neq(col, val) { return this._addFilter(col, 'neq.' + encodeValue(val)); }
    gt(col, val) { return this._addFilter(col, 'gt.' + encodeValue(val)); }
    gte(col, val) { return this._addFilter(col, 'gte.' + encodeValue(val)); }
    lt(col, val) { return this._addFilter(col, 'lt.' + encodeValue(val)); }
    lte(col, val) { return this._addFilter(col, 'lte.' + encodeValue(val)); }
    like(col, val) { return this._addFilter(col, 'like.' + encodeValue(val)); }
    ilike(col, val) { return this._addFilter(col, 'ilike.' + encodeValue(val)); }
    is(col, val) { return this._addFilter(col, 'is.' + encodeValue(val)); }
    in(col, vals) { return this._addFilter(col, 'in.(' + (vals || []).map(encodeValue).join(',') + ')'); }
    contains(col, val) {
      const formatted = Array.isArray(val) ? '{' + val.map(encodeValue).join(',') + '}' : JSON.stringify(val);
      return this._addFilter(col, 'cs.' + formatted);
    }
    match(obj) {
      Object.keys(obj || {}).forEach((k) => this.eq(k, obj[k]));
      return this;
    }
    or(expr) { this.params.or = '(' + expr + ')'; return this; }
    filter(col, op, val) { return this._addFilter(col, op + '.' + encodeValue(val)); }
    not(col, op, val) { return this._addFilter(col, 'not.' + op + '.' + encodeValue(val)); }

    order(col, opts) {
      const dir = opts && opts.ascending === false ? 'desc' : 'asc';
      const nulls = opts && opts.nullsFirst ? '.nullsfirst' : '';
      const entry = col + '.' + dir + nulls;
      this.params.order = this.params.order ? this.params.order + ',' + entry : entry;
      return this;
    }
    limit(n) { this.params.limit = n; return this; }
    range(from, to) {
      this.params.offset = from;
      this.params.limit = to - from + 1;
      return this;
    }
    single() { this.singleMode = 'single'; return this; }
    maybeSingle() { this.singleMode = 'maybeSingle'; return this; }

    async _execute() {
      const qs = new URLSearchParams();
      Object.keys(this.params).forEach((key) => {
        const val = this.params[key];
        if (Array.isArray(val)) val.forEach((v) => qs.append(key, v));
        else qs.append(key, val);
      });
      if (this._upsert) qs.set('upsert', 'true');

      const path = '/api/data/' + encodeURIComponent(this.resource) + (qs.toString() ? '?' + qs.toString() : '');
      const result = await apiFetch(path, { method: this.method, body: this.body });

      if (result.error) {
        if (this.singleMode === 'maybeSingle') return { data: null, error: null };
        return result;
      }

      let data = result.data;
      if (this.singleMode) {
        if (Array.isArray(data)) {
          if (data.length === 0) {
            return this.singleMode === 'maybeSingle'
              ? { data: null, error: null }
              : { data: null, error: { message: 'No se encontró ninguna fila' } };
          }
          data = data[0];
        }
      }
      return { data, error: null };
    }

    then(onFulfilled, onRejected) {
      if (!this._promise) this._promise = this._execute();
      return this._promise.then(onFulfilled, onRejected);
    }
    catch(onRejected) { return this.then(undefined, onRejected); }
    finally(onFinally) { return this.then().finally(onFinally); }
  }

  /* ---------------------------------------------------------
     RPC
  --------------------------------------------------------- */
  function rpc(fnName, args) {
    return apiFetch('/api/rpc/' + encodeURIComponent(fnName), { method: 'POST', body: args || {} });
  }

  /* ---------------------------------------------------------
     Auth
  --------------------------------------------------------- */
  const authListeners = [];

  const auth = {
    async signInWithPassword({ email, password }) {
      const res = await apiFetch('/api/login', { method: 'POST', body: { email, password } });
      if (!res.error) authListeners.forEach((cb) => cb('SIGNED_IN', { user: res.data.user }));
      return { data: { user: res.data ? res.data.user : null, session: null }, error: res.error };
    },
    async signUp({ email, password, options }) {
      const opts = options || {};
      const meta = opts.data || {};
      const res = await apiFetch('/api/register', {
        method: 'POST',
        body: {
          email,
          password,
          username: meta.username,
          name: meta.name,
          ip: meta.ip,
          location: meta.location,
          device: meta.device,
        },
      });
      if (res.error) return { data: { user: null, session: null }, error: res.error };
      if (!res.data.needsEmailConfirmation) {
        authListeners.forEach((cb) => cb('SIGNED_IN', { user: res.data.user }));
      }
      return { data: { user: res.data.user, session: res.data.needsEmailConfirmation ? null : { user: res.data.user } }, error: null };
    },
    async signOut() {
      const res = await apiFetch('/api/logout', { method: 'POST' });
      authListeners.forEach((cb) => cb('SIGNED_OUT', null));
      return { error: res.error };
    },
    async getUser() {
      const res = await apiFetch('/api/session', { method: 'GET' });
      if (res.error) return { data: { user: null }, error: res.error };
      return { data: { user: res.data.user }, error: null };
    },
    async getSession() {
      const res = await apiFetch('/api/session', { method: 'GET' });
      if (res.error || !res.data.user) return { data: { session: null }, error: res.error || null };
      return { data: { session: { user: res.data.user } }, error: null };
    },
    async signInWithOAuth({ provider }) {
      // Navegación completa: el backend maneja el flujo OAuth (PKCE)
      // server-side y nunca expone tokens ni claves al navegador. Ver
      // POST /api/auth/oauth/:provider en src/routes/auth.routes.js.
      global.location.href = '/api/auth/oauth/' + encodeURIComponent(provider);
      return new Promise(() => {}); // la navegación corta la ejecución; nunca resuelve
    },
    onAuthStateChange(callback) {
      authListeners.push(callback);
      // Si venimos de /api/auth/callback (?authed=1), dispara SIGNED_IN
      // una sola vez, imitando lo que hacía el listener real de
      // supabase-js al volver del redirect de Google/GitHub.
      const url = new URL(global.location.href);
      if (url.searchParams.get('authed') === '1') {
        url.searchParams.delete('authed');
        global.history.replaceState({}, '', url.pathname + url.search + url.hash);
        auth.getUser().then((res) => {
          if (res.data.user) callback('SIGNED_IN', { user: res.data.user });
        });
      }
      return { data: { subscription: { unsubscribe() { const i = authListeners.indexOf(callback); if (i >= 0) authListeners.splice(i, 1); } } } };
    },
  };

  /* ---------------------------------------------------------
     Storage
  --------------------------------------------------------- */
  let storagePublicBaseElem = null;
  function getStoragePublicBase() {
    if (!storagePublicBaseElem) {
      storagePublicBaseElem = fetch(API_BASE + '/api/config')
        .then((r) => r.json())
        .then((j) => j.storagePublicBase)
        .catch(() => null);
    }
    return storagePublicBaseElem;
  }
  // Se precarga al inicio para que getPublicUrl() (síncrono, igual que
  // en supabase-js) ya tenga el valor disponible cuando se necesite.
  let cachedStorageBase = null;
  getStoragePublicBase().then((base) => { cachedStorageBase = base; });

  const storage = {
    from(bucket) {
      return {
        async upload(path, file, opts) {
          const signRes = await apiFetch('/api/storage/sign-upload', { method: 'POST', body: { bucket, path } });
          if (signRes.error) return { data: null, error: signRes.error };

          const { signedUrl, token, publicUrl } = signRes.data;
          const headers = { 'Content-Type': (opts && opts.contentType) || file.type || 'application/octet-stream', Authorization: 'Bearer ' + token };
          if (opts && opts.upsert) headers['x-upsert'] = 'true';

          try {
            const putRes = await fetch(signedUrl, { method: 'PUT', headers, body: file });
            if (!putRes.ok) {
              return { data: null, error: { message: 'No se pudo subir el archivo (código ' + putRes.status + ')' } };
            }
          } catch (networkErr) {
            return { data: null, error: { message: 'Error de red al subir el archivo', details: networkErr.message } };
          }
          if (!cachedStorageBase) cachedStorageBase = await getStoragePublicBase();
          return { data: { path, publicUrl }, error: null };
        },
        getPublicUrl(path) {
          const base = cachedStorageBase || '';
          return { data: { publicUrl: base + '/' + bucket + '/' + path } };
        },
      };
    },
  };

  global.supabase = { from: (resource) => new QueryBuilder(resource), rpc, auth, storage };
})(window);
