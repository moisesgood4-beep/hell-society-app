'use strict';

const crypto = require('crypto');

/** Genera un code_verifier aleatorio (43-128 chars, RFC 7636). */
function generateVerifier() {
  return crypto.randomBytes(48).toString('base64url');
}

/** code_challenge = BASE64URL(SHA256(code_verifier)) */
function challengeFromVerifier(verifier) {
  return crypto.createHash('sha256').update(verifier).digest('base64url');
}

function generateState() {
  return crypto.randomBytes(24).toString('base64url');
}

module.exports = { generateVerifier, challengeFromVerifier, generateState };
