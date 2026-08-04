'use strict';

const env = require('../config/env');
const logger = require('./logger');

/**
 * PROBLEMA QUE RESUELVE ESTE ARCHIVO
 * ------------------------------------------------------------
 * bruteForce.js originalmente usaba un `Map` en memoria. Eso protege
 * bien en un VPS con un solo proceso de larga duración, pero en Netlify
 * Functions cada invocación puede caer en un contenedor distinto: un
 * atacante que reparte sus intentos entre invocaciones "frías" nunca
 * hace crecer el mismo Map, así que el bloqueo por IP deja de ser
 * confiable.
 *
 * Esta capa da una interfaz async mínima (get/set/incr con TTL) con dos
 * implementaciones:
 *   - RedisStore: respaldada por Redis (ioredis). Consistente entre
 *     todas las instancias/invocaciones. Úsala en producción real,
 *     sobre todo en Netlify. Sirve cualquier Redis compatible,
 *     incluido Upstash (que ofrece un endpoint Redis serverless que
 *     encaja bien con Netlify Functions).
 *   - MemoryStore: Map en memoria, TTL manual. Suficiente para
 *     desarrollo local o un VPS de un solo proceso, pero NO da
 *     garantías reales en un entorno serverless multi-instancia.
 *
 * Se elige automáticamente según si `REDIS_URL` está definido.
 */

class MemoryStore {
  constructor() {
    this.map = new Map();
  }

  _isExpired(entry, now) {
    return entry.expiresAt !== null && now > entry.expiresAt;
  }

  async get(key) {
    const entry = this.map.get(key);
    if (!entry) return null;
    if (this._isExpired(entry, Date.now())) {
      this.map.delete(key);
      return null;
    }
    return entry.value;
  }

  async set(key, value, ttlMs) {
    this.map.set(key, {
      value,
      expiresAt: ttlMs ? Date.now() + ttlMs : null,
    });
  }

  async delete(key) {
    this.map.delete(key);
  }

  /** Incrementa un contador numérico, inicializando en 0 con TTL si no existe. */
  async incr(key, ttlMs) {
    const current = (await this.get(key)) || 0;
    const next = current + 1;
    // Si ya existía, no reiniciamos su TTL (mismo comportamiento que
    // Redis INCR sobre una clave con TTL activo).
    const entry = this.map.get(key);
    if (entry && !this._isExpired(entry, Date.now())) {
      entry.value = next;
    } else {
      await this.set(key, next, ttlMs);
    }
    return next;
  }
}

class RedisStore {
  constructor(redisUrl) {
    // Import perezoso: si no hay REDIS_URL no queremos forzar la
    // dependencia en entornos donde no se instaló/usa.
    const Redis = require('ioredis');
    this.client = new Redis(redisUrl, { lazyConnect: false, maxRetriesPerRequest: 2 });
    this.client.on('error', (err) => {
      logger.error({ err: err.message }, 'Error de conexión a Redis (store compartido)');
    });
  }

  async get(key) {
    const raw = await this.client.get(key);
    return raw === null ? null : JSON.parse(raw);
  }

  async set(key, value, ttlMs) {
    const payload = JSON.stringify(value);
    if (ttlMs) {
      await this.client.set(key, payload, 'PX', ttlMs);
    } else {
      await this.client.set(key, payload);
    }
  }

  async delete(key) {
    await this.client.del(key);
  }

  async incr(key, ttlMs) {
    // Pipeline para incrementar y fijar TTL solo si es la primera vez,
    // evitando condiciones de carrera entre instancias concurrentes.
    const next = await this.client.incr(key);
    if (next === 1 && ttlMs) {
      await this.client.pexpire(key, ttlMs);
    }
    return next;
  }
}

let storeInstance = null;
function getStore() {
  if (storeInstance) return storeInstance;

  if (env.REDIS_URL) {
    logger.info('Usando Redis como store compartido (rate limit / fuerza bruta)');
    storeInstance = new RedisStore(env.REDIS_URL);
  } else {
    logger.warn(
      'REDIS_URL no configurado: usando store en memoria. ' +
        'En Netlify Functions (multi-instancia) esto NO da protección de fuerza bruta consistente. ' +
        'Configura REDIS_URL (ej. Upstash) antes de producción a gran escala.'
    );
    storeInstance = new MemoryStore();
  }
  return storeInstance;
}

module.exports = { getStore, MemoryStore, RedisStore };
