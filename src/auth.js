const crypto = require('crypto');
const { promisify } = require('util');
const config = require('./config');
const { query } = require('./db');

const scrypt = promisify(crypto.scrypt);
const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
const sign = (data) => crypto.createHmac('sha256', config.jwtSecret).update(data).digest('base64url');

async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  return `${salt}:${(await scrypt(password, salt, 64)).toString('hex')}`;
}
async function checkPassword(password, stored) {
  const [salt, hash] = stored.split(':');
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), await scrypt(password, salt, 64));
}

/** Standard HS256 JWT, valid for 7 days. */
function makeToken(userId) {
  const head = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: userId, exp: Math.floor(Date.now() / 1000) + 7 * 86400 })}`;
  return `${head}.${sign(head)}`;
}
function readToken(token) {
  const [h, p, s] = String(token).split('.');
  if (!s) return null;
  const expected = Buffer.from(sign(`${h}.${p}`));
  const given = Buffer.from(s);
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  const payload = JSON.parse(Buffer.from(p, 'base64url'));
  return payload.exp > Date.now() / 1000 ? payload : null;
}

/** Middleware. The role is read from the database on every request, never trusted from the client. */
const requireRole = (...roles) => async (req, res, next) => {
  const payload = readToken((req.headers.authorization || '').replace(/^Bearer /, ''));
  const [user] = payload ? await query('SELECT id, email, name, role FROM users WHERE id=$1', [payload.sub]) : [];
  if (!user) return res.status(401).json({ error: 'Log in to continue' });
  if (roles.length && !roles.includes(user.role)) return res.status(403).json({ error: 'Not allowed for your role' });
  req.user = user;
  next();
};

async function seedAdmin() {
  if (!config.adminEmail || !config.adminPassword) return;
  await query(
    `INSERT INTO users (email, name, password, role) VALUES ($1, 'Admin', $2, 'admin')
     ON CONFLICT (email) DO UPDATE SET role='admin', password=excluded.password`,
    [config.adminEmail, await hashPassword(config.adminPassword)],
  );
}

module.exports = { hashPassword, checkPassword, makeToken, readToken, requireRole, seedAdmin };
