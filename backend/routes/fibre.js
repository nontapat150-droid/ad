const jwt = require('jsonwebtoken');
const pool = require('../config/db');
const { auth, requireRole } = require('../middleware/auth');
const fibreBundle = require('../fibre/dist/index.cjs');

/**
 * Optional Bearer JWT decoder for /api/fibre/media/* so admins can fetch images
 * with either the HttpOnly fibre_media cookie or Authorization: Bearer <token>.
 */
function verifyJwtUser(req) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  try {
    const token = header.split(' ')[1];
    const secretKey = process.env.JWT_SECRET || 'BOU_SECRET_KEY_12345!@#';
    return jwt.verify(token, secretKey);
  } catch {
    return null;
  }
}

const fibreWebhook = fibreBundle.createFibreWebhookHandler({ pool });

const fibreRouter = fibreBundle.createFibreRouter({
  pool,
  boAuth: auth,
  requireRole,
  verifyJwtUser,
});

const ensureFibreSchema = () => fibreBundle.ensureFibreSchema(pool);

module.exports = {
  fibreRouter,
  fibreWebhook,
  ensureFibreSchema,
};
