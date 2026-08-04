'use strict';

const env = require('../config/env');
const { getUserClient } = require('../config/supabase');

/**
 * POR QUÉ SIGNED UPLOAD URLS Y NO "SUBIR EL ARCHIVO AL BACKEND"
 * Las funciones serverless de Vercel tienen un límite duro de tamaño de
 * body (~4.5MB) que no se puede subir por configuración. Los avatares
 * del sitio ya permiten hasta 5MB (ver MAX_AVATAR_SIZE en
 * app-03-profile.js) y los adjuntos del foro pueden ser más grandes
 * aún, así que enviar el archivo primero a nuestra función y de ahí a
 * Supabase no es viable en Vercel.
 *
 * La solución soportada oficialmente por Supabase Storage es un
 * "signed upload URL": el backend (con el JWT del usuario, respetando
 * las mismas políticas RLS de storage.objects que ya tenías) pide a
 * Supabase un token de subida de un solo uso, ligado a exactamente un
 * bucket+path, válido pocos minutos. El navegador sube el archivo
 * DIRECTO a Supabase Storage usando ese token — nunca ve la anon key
 * ni la service role key, y el token no sirve para nada más que esa
 * subida puntual. Es el mismo patrón recomendado por Supabase para
 * arquitecturas "backend como proxy" con archivos grandes.
 */
const BUCKET_ALLOWLIST = new Set(['avatars', 'attachments']);

function assertAllowedBucket(bucket) {
  if (!BUCKET_ALLOWLIST.has(bucket)) {
    const err = new Error('Bucket no permitido');
    err.statusCode = 404;
    throw err;
  }
}

function sanitizePath(path) {
  const clean = String(path || '')
    .replace(/\\/g, '/')
    .replace(/\.\.+/g, '')
    .replace(/^\/+/, '');
  if (!clean || clean.length > 400) {
    const err = new Error('Ruta de archivo inválida');
    err.statusCode = 400;
    throw err;
  }
  return clean;
}

/** Pide a Supabase un token de subida de un solo uso para bucket+path. */
async function createSignedUploadUrl(accessToken, userId, bucket, path) {
  assertAllowedBucket(bucket);
  let safePath = sanitizePath(path);

  // Defensa en profundidad: aunque el bucket "avatars" ya debería tener
  // una policy de Storage que restrinja escritura a la propia carpeta
  // del usuario, forzamos acá también el prefijo — así un error de
  // configuración en esa policy no permite sobrescribir el avatar de
  // otra persona.
  if (bucket === 'avatars' && !safePath.startsWith(`${userId}/`)) {
    const err = new Error('Ruta de archivo no autorizada para este usuario');
    err.statusCode = 403;
    throw err;
  }

  const supabase = getUserClient(accessToken);

  const { data, error } = await supabase.storage.from(bucket).createSignedUploadUrl(safePath);
  if (error) {
    const err = new Error('No se pudo preparar la subida');
    err.statusCode = 502;
    err.cause = error;
    throw err;
  }

  return {
    signedUrl: data.signedUrl,
    token: data.token,
    path: safePath,
    publicUrl: getPublicUrl(bucket, safePath),
  };
}

function getPublicUrl(bucket, path) {
  assertAllowedBucket(bucket);
  return `${env.SUPABASE_URL}/storage/v1/object/public/${bucket}/${sanitizePath(path)}`;
}

module.exports = { createSignedUploadUrl, getPublicUrl, BUCKET_ALLOWLIST };
