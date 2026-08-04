'use strict';

const buildApp = require('./app');
const env = require('./config/env');

const app = buildApp();

app
  .listen({ port: env.PORT, host: '0.0.0.0' })
  .then((address) => {
    app.log.info(`he11society API gateway escuchando en ${address}`);
  })
  .catch((err) => {
    app.log.error(err, 'Error al arrancar el servidor');
    process.exit(1);
  });
