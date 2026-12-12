// src/main/media-token.js
// Per-session secret for the internal /api/stream and /api/thumb routes.
//
// Those routes have to accept requests from the file:// renderer, which browsers
// tag as Origin "null" / Sec-Fetch-Site "cross-site" — exactly like a sandboxed
// iframe on an arbitrary website. Header checks alone therefore cannot tell the
// renderer apart from a hostile page. A random token that only the renderer
// receives (via IPC) closes that gap.

const crypto = require('crypto');

const MEDIA_TOKEN = crypto.randomBytes(24).toString('hex');

function getMediaToken() {
  return MEDIA_TOKEN;
}

function isValidMediaToken(candidate) {
  if (typeof candidate !== 'string' || candidate.length !== MEDIA_TOKEN.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(candidate), Buffer.from(MEDIA_TOKEN));
  } catch {
    return false;
  }
}

module.exports = {
  getMediaToken,
  isValidMediaToken
};
