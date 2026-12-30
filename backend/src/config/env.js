const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');

const backendEnvPath = path.resolve(__dirname, '../../.env');
const rootEnvPath = path.resolve(__dirname, '../../../.env');

if (fs.existsSync(backendEnvPath)) {
  dotenv.config({ path: backendEnvPath });
}
if (fs.existsSync(rootEnvPath)) {
  dotenv.config({ path: rootEnvPath, override: false });
}

// Never sign sessions with the shared values from a sample configuration.
function signingSecret(name) {
  const value = (process.env[name] || '').trim();
  if (value && !value.endsWith('_change_in_prod')) return value;
  if (process.env.NODE_ENV === 'production') throw new Error('Cần đặt khóa riêng cho ' + name);
  return require('node:crypto').randomBytes(48).toString('hex');
}

const env = {
  port: Number(process.env.PORT) || 5000,
  nodeEnv: process.env.NODE_ENV || 'development',
  clientOrigin: process.env.CLIENT_ORIGIN || 'http://localhost:5173',
  mongoUri: process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/smartlib_ck',
  jwtSecret: signingSecret('JWT_SECRET'),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  googleClientId: (process.env.GOOGLE_CLIENT_ID || '').trim(),
  googleHostedDomain: (process.env.GOOGLE_HOSTED_DOMAIN || 'student.hcmute.edu.vn').trim().toLowerCase(),
  localDemo: process.env.SMARTLIB_LOCAL_DEMO === 'true' && (process.env.NODE_ENV || 'development') === 'development',
  qrHmacSecret: signingSecret('QR_HMAC_SECRET'),
  qrTokenTtlSeconds: Number(process.env.QR_TOKEN_TTL_SECONDS) || 60,
  geminiApiKey: (process.env.GEMINI_API_KEY || '').trim(),
  geminiChatModel: process.env.GEMINI_CHAT_MODEL || 'gemini-3.5-flash-lite',
  geminiEmbedModel: process.env.GEMINI_EMBED_MODEL || 'gemini-embedding-001',
  resendApiKey: (process.env.RESEND_API_KEY || '').trim(),
  emailFrom: (process.env.EMAIL_FROM || 'SmartLib AI <onboarding@resend.dev>').trim(),
  aiFallbackMode: (process.env.AI_FALLBACK_MODE || 'auto').trim().toLowerCase(),
  aiEmbedMode: (process.env.AI_EMBED_MODE || 'auto').trim().toLowerCase(),
  aiTimeoutMs: Math.min(26000, Math.max(2000, Number(process.env.AI_TIMEOUT_MS) || 22000)),
  aiCircuitCooldownMs: Number(process.env.AI_CIRCUIT_COOLDOWN_MS) || 60000,
  demoFastTimers: String(process.env.DEMO_FAST_TIMERS || '').toLowerCase() === 'true',
  imagekit: {
    urlEndpoint: (process.env.IMAGEKIT_URL_ENDPOINT || '').trim(),
    publicKey: (process.env.IMAGEKIT_PUBLIC_KEY || '').trim(),
    privateKey: (process.env.IMAGEKIT_PRIVATE_KEY || '').trim(),
    folder: (process.env.IMAGEKIT_FOLDER || '/CuoiKyCongNgheMoi').trim(),
  },
  storagePdfsDir: path.resolve(__dirname, '../../storage/pdfs'),
  storagePagesDir: path.resolve(__dirname, '../../storage/pages'),
  uploadsDir: path.resolve(__dirname, '../../uploads'),
};

module.exports = env;
