'use strict';

const env = require('../config/env');
const logger = require('./logger');

/**
 * Este módulo NO monta un sistema completo de correo/SMS (eso requiere
 * credenciales que no tenemos: un proveedor SMTP, claves de Twilio,
 * etc.). Lo que sí da, y que resuelve la queja concreta de "no hay
 * alertas", es:
 *
 *  1. Un punto único (`raiseSecurityAlert`) para marcar eventos de
 *     seguridad con un campo `security_alert: true` en los logs
 *     estructurados de pino, para que puedas crear una alerta en tu
 *     agregador de logs (Netlify log drains, Datadog, Grafana Loki,
 *     Better Stack, etc.) con una simple regla "security_alert=true".
 *  2. Un webhook opcional (`ALERT_WEBHOOK_URL`) que, si lo configuras
 *     (por ejemplo con un "Incoming Webhook" de Slack o Discord),
 *     recibe el mismo evento en tiempo real sin que tengas que montar
 *     infraestructura de email.
 *
 * Para correo real, lo más simple es conectar un log drain de Netlify
 * a un servicio como Better Stack o Datadog y configurar la alerta ahí
 * — reinventar el envío de emails dentro de esta API añade una
 * dependencia (SMTP) y una superficie de fallo que no aporta tanto
 * como delegarlo a una herramienta de observabilidad ya pensada para eso.
 */
async function raiseSecurityAlert(type, details = {}) {
  logger.warn({ security_alert: true, type, ...details }, `Alerta de seguridad: ${type}`);

  if (!env.ALERT_WEBHOOK_URL) return;

  try {
    await fetch(env.ALERT_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: `🚨 he11society API — ${type}\n${JSON.stringify(details)}`,
      }),
    });
  } catch (err) {
    // Si el webhook falla, no queremos que eso tumbe la request original;
    // solo lo dejamos en logs.
    logger.error({ err: err.message }, 'No se pudo enviar la alerta al webhook configurado');
  }
}

module.exports = { raiseSecurityAlert };
