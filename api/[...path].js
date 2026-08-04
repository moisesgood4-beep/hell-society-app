'use strict';

const buildApp = require('../src/app');

// Vercel invoca este archivo para CUALQUIER ruta bajo /api/... gracias
// al nombre de carpeta "[...path]" (catch-all). No hace falta un
// adaptador tipo @fastify/aws-lambda: Fastify ya corre sobre un
// http.Server de Node normal, así que basta con reenviarle el
// req/res que nos da el runtime de Vercel.
//
// La instancia de Fastify se crea UNA sola vez por contenedor/función
// "caliente" (module scope), no en cada invocación — mismo patrón que
// se recomienda para cualquier framework Node en Vercel.
const appPromise = buildApp().ready();

module.exports = async (req, res) => {
  const app = await appPromise;
  app.server.emit('request', req, res);
};
