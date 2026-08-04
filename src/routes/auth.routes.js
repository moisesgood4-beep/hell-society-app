'use strict';

const { z } = require('zod');
const authService = require('../services/authService');
const { validateBody } = require('../middleware/validate');
const { checkBruteForce, registerFailedAttempt, registerSuccess } = require('../middleware/bruteForce');
const { requireAuth } = require('../middleware/auth');
const { requireCsrf } = require('../middleware/csrf');
const { generateState } = require('../utils/pkce');
const env = require('../config/env');

const loginSchema = z.object({
  email: z.string().email().max(320),
  password: z.string().min(1).max(200),
});

const signUpSchema = z.object({
  email: z.string().email().max(320),
  password: z.string().min(8).max(200),
  username: z.string().min(1).max(24).optional(),
  name: z.string().min(1).max(80).optional(),
  ip: z.string().max(64).optional(),
  location: z.string().max(200).optional(),
  device: z.string().max(120).optional(),
});

function setSessionCookies(reply, session) {
  reply
    .setCookie('sb-access-token', session.access_token, authService.sessionCookieOptions(session.expires_in))
    .setCookie(
      'sb-refresh-token',
      session.refresh_token,
      authService.sessionCookieOptions(60 * 60 * 24 * 30) // 30 dias
    );
}

// URL fija (env.PUBLIC_APP_URL), NUNCA derivada del header Host de la
// petición: un Host falsificado no debe poder decidir a dónde
// redirigimos al navegador (open redirect / host header injection).
// eslint-disable-next-line no-unused-vars -- firma intencional: se
// llama como getFrontendOrigin(request) en varios lugares por si algún
// día hace falta variar el origen según la petición, pero HOY es fijo
// a propósito (ver comentario arriba de la función).
function getFrontendOrigin(_request) {
  return env.PUBLIC_APP_URL;
}

async function authRoutes(fastify) {
  fastify.post(
    '/api/login',
    {
      // checkBruteForce corta ANTES de validar/llamar a Supabase si la IP
      // esta bloqueada. El rate limit global (registrado en app.js) tambien
      // aplica, pero esta capa es especifica y mas agresiva para /login.
      preHandler: [requireCsrf, checkBruteForce, validateBody(loginSchema)],
    },
    async (request, reply) => {
      const { email, password } = request.body;
      const result = await authService.login({ email, password });

      if (!result.ok) {
        await registerFailedAttempt(request);
        // Mensaje deliberadamente generico: no revelamos si el email
        // existe o si fue la contrasena la que fallo.
        return reply.code(401).send({ error: 'Email o contrasena incorrectos' });
      }

      await registerSuccess(request);
      setSessionCookies(reply, result.session);

      // Nunca devolvemos tokens, URL de Supabase ni claves en el body.
      return reply.send({ ok: true, user: result.user });
    }
  );

  fastify.post('/api/logout', { preHandler: [requireAuth, requireCsrf] }, async (request, reply) => {
    await authService.logout(request.accessToken);
    reply
      .clearCookie('sb-access-token', { path: '/' })
      .clearCookie('sb-refresh-token', { path: '/' });
    return reply.send({ ok: true });
  });

  // Renueva la sesion usando el refresh token (httpOnly, nunca lo ve el
  // JS del navegador). Supabase emite un refresh token NUEVO en cada
  // llamada y el anterior deja de servir, asi que la cookie se
  // reemplaza siempre completa (rotacion).
  fastify.post('/api/refresh', { preHandler: [requireCsrf, checkBruteForce] }, async (request, reply) => {
    const refreshToken = request.cookies?.['sb-refresh-token'];
    if (!refreshToken) return reply.code(401).send({ error: 'No hay sesion que renovar' });

    const result = await authService.refresh(refreshToken);
    if (!result.ok) {
      await registerFailedAttempt(request);
      reply
        .clearCookie('sb-access-token', { path: '/' })
        .clearCookie('sb-refresh-token', { path: '/' });
      return reply.code(401).send({ error: 'Sesion expirada, inicia sesion de nuevo' });
    }
    await registerSuccess(request);
    setSessionCookies(reply, result.session);
    return reply.send({ ok: true, user: result.user });
  });

  // Registro con email/contrasena (reemplaza supabase.auth.signUp en el navegador).
  fastify.post(
    '/api/register',
    { preHandler: [requireCsrf, checkBruteForce, validateBody(signUpSchema)] },
    async (request, reply) => {
      const { email, password, username, name, ip, location, device } = request.body;
      const result = await authService.signUp({
        email,
        password,
        metadata: { username, name, ip, location, device },
        emailRedirectTo: `${getFrontendOrigin(request)}/verify.html`,
      });

      if (!result.ok) {
        await registerFailedAttempt(request);
        return reply.code(400).send({ error: result.error });
      }
      await registerSuccess(request);

      // Si Supabase exige confirmar el email, no hay sesion todavia.
      if (result.session) setSessionCookies(reply, result.session);

      return reply.code(201).send({ ok: true, user: result.user, needsEmailConfirmation: !result.session });
    }
  );

  // Confirmacion de email (llamado desde verify.html con los tokens que
  // Supabase puso en el fragmento #hash del link de confirmacion).
  fastify.post(
    '/api/auth/confirm',
    {
      preHandler: [
        requireCsrf,
        validateBody(
          z.object({
            accessToken: z.string().min(10),
            refreshToken: z.string().min(10),
            expiresIn: z.coerce.number().int().positive().optional(),
          })
        ),
      ],
    },
    async (request, reply) => {
      const { accessToken, refreshToken, expiresIn } = request.body;
      const result = await authService.confirmFromTokens({ accessToken, refreshToken, expiresIn });
      if (!result.ok) return reply.code(401).send({ error: result.error });
      setSessionCookies(reply, result.session);
      return reply.send({ ok: true, user: result.user });
    }
  );

  // Sesion actual (reemplaza supabase.auth.getSession()/getUser() en el navegador).
  fastify.get('/api/session', async (request, reply) => {
    const token = request.cookies?.['sb-access-token'];
    if (!token) return reply.send({ user: null });
    const user = await authService.getUserFromToken(token);
    return reply.send({ user });
  });

  // --- OAuth (Google / GitHub) ---
  fastify.get('/api/auth/oauth/:provider', async (request, reply) => {
    const provider = request.params.provider;
    const state = generateState();
    const callbackUrl = `${getFrontendOrigin(request)}/api/auth/callback`;

    let authorizeUrl;
    try {
      authorizeUrl = await authService.startOAuth(provider, state, callbackUrl);
    } catch (err) {
      return reply.code(err.statusCode || 502).send({ error: 'No se pudo iniciar sesion OAuth' });
    }

    reply.setCookie('oauth-state', state, {
      httpOnly: true,
      secure: request.protocol === 'https',
      sameSite: 'lax', // 'lax' porque volvemos de un dominio externo (Google/GitHub/Supabase)
      path: '/api/auth',
      maxAge: 10 * 60,
      signed: true,
    });
    return reply.redirect(authorizeUrl);
  });

  fastify.get('/api/auth/callback', async (request, reply) => {
    const { code } = request.query;
    const stateCookie = request.cookies?.['oauth-state'];
    const origin = getFrontendOrigin(request);
    const failRedirect = (desc) =>
      reply.redirect(`${origin}/?error=oauth_failed&error_description=${encodeURIComponent(desc)}`);

    if (!code || !stateCookie) {
      return failRedirect('No se recibió el código de autorización');
    }
    const unsigned = request.unsignCookie(stateCookie);
    const state = unsigned.valid ? unsigned.value : null;
    reply.clearCookie('oauth-state', { path: '/api/auth' });
    if (!state) {
      return failRedirect('La sesión de inicio de sesión expiró, intenta de nuevo');
    }

    const result = await authService.completeOAuth(code, state);
    if (!result.ok) {
      return failRedirect(result.error || 'No se pudo completar el inicio de sesión');
    }

    setSessionCookies(reply, result.session);
    // ?authed=1 le indica al shim del frontend (api-client.js) que dispare
    // el evento SIGNED_IN una vez, igual que hacia onAuthStateChange antes.
    return reply.redirect(`${origin}/?authed=1`);
  });
}

module.exports = authRoutes;
