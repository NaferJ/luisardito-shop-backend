import dotenv from "dotenv";
import fs from "node:fs";

// Real environment variables (docker-compose `environment:`, CI, shell exports)
// must always win over .env files. Capture them before dotenv mutates
// process.env, then layer files underneath: .env.development > .env.
const realEnvKeys = new Set(Object.keys(process.env));

dotenv.config();

if (fs.existsSync(".env.development")) {
  const devVars = dotenv.parse(fs.readFileSync(".env.development"));
  for (const [key, value] of Object.entries(devVars)) {
    if (!realEnvKeys.has(key)) {
      process.env[key] = value;
    }
  }
}

const toBool = (val: string | undefined, def = false): boolean => {
  if (val === undefined) return def;
  return /^(1|true|yes|on)$/i.test(String(val).trim());
};

const toPositiveInt = (val: string | undefined, def: number): number => {
  if (val === undefined) return def;
  const parsed = Number.parseInt(val, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : def;
};

interface DbConfig {
  host: string | undefined;
  port: number;
  user: string | undefined;
  password: string | undefined;
  database: string | undefined;
  ssl: boolean;
  sslRejectUnauthorized: boolean;
}

interface KickConfig {
  clientId: string | undefined;
  clientSecret: string | undefined;
  redirectUri: string | undefined;
  broadcasterId: string | undefined;
  apiBaseUrl: string;
  oauthAuthorize: string;
  oauthToken: string;
  oauthRevoke: string;
}

interface KickBotConfig {
  clientId: string | undefined;
  clientSecret: string | undefined;
  redirectUri: string | undefined;
  accessToken: string | undefined;
  username: string | undefined;
}

interface CloudinaryConfig {
  cloudName: string | undefined;
  apiKey: string | undefined;
  apiSecret: string | undefined;
}

interface CookiesConfig {
  domain: string | undefined;
  secure: boolean;
  sameSite: "lax" | "strict" | "none";
}

interface BackupR2Config {
  endpoint: string | undefined;
  accessKeyId: string | undefined;
  secretAccessKey: string | undefined;
  bucketName: string | undefined;
}

interface BackupConfig {
  enabled: boolean;
  time: string;
  retentionDays: number;
  remoteRetentionDays: number;
  r2: BackupR2Config;
}

interface HealthchecksConfig {
  backupUrl: string | undefined;
  heartbeatUrl: string | undefined;
}

interface MonitoringConfig {
  healthchecks: HealthchecksConfig;
}

interface DiscordConfig {
  botToken: string | undefined;
  clientId: string | undefined;
  clientSecret: string | undefined;
  guildId: string | undefined;
  oauthAuthorize: string;
  oauthToken: string;
  oauthRevoke: string;
  apiBaseUrl: string;
  redirectUri: string;
}

interface OpenAIConfig {
  apiKey: string | undefined;
  moderationModel: string;
}

interface CommunityModerationConfig {
  reportThreshold: number;
}

interface AppConfig {
  db: DbConfig;
  jwtSecret: string | undefined;
  kick: KickConfig;
  kickBot: KickBotConfig;
  cloudinary: CloudinaryConfig;
  cookies: CookiesConfig;
  frontendUrl: string | undefined;
  port: number;
  discord: DiscordConfig;
  backup: BackupConfig;
  monitoring: MonitoringConfig;
  openai: OpenAIConfig;
  communityModeration: CommunityModerationConfig;
}

const config: AppConfig = {
  db: {
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    ssl: toBool(process.env.DB_SSL, false),
    sslRejectUnauthorized: toBool(
      process.env.DB_SSL_REJECT_UNAUTHORIZED,
      false
    ),
  },
  jwtSecret: process.env.JWT_SECRET,
  kick: {
    clientId: process.env.KICK_CLIENT_ID,
    clientSecret: process.env.KICK_CLIENT_SECRET,
    redirectUri: process.env.KICK_REDIRECT_URI,
    broadcasterId: process.env.KICK_BROADCASTER_ID, // Luisardito's broadcaster ID
    // API base (different host from OAuth). Adjust per the public API docs.
    apiBaseUrl: process.env.KICK_API_BASE_URL || "https://api.kick.com",
    // Allow environment override if needed
    oauthAuthorize:
      process.env.KICK_OAUTH_AUTHORIZE_URL ||
      "https://id.kick.com/oauth/authorize",
    oauthToken:
      process.env.KICK_OAUTH_TOKEN_URL || "https://id.kick.com/oauth/token",
    oauthRevoke:
      process.env.KICK_OAUTH_REVOKE_URL || "https://id.kick.com/oauth/revoke",
  },
  // Chat bot configuration (separate application)
  kickBot: {
    clientId: process.env.KICK_BOT_CLIENT_ID,
    clientSecret: process.env.KICK_BOT_CLIENT_SECRET,
    redirectUri: process.env.KICK_BOT_REDIRECT_URI,
    // To simplify sending messages, a bot access token (user token) is used
    accessToken: process.env.KICK_BOT_ACCESS_TOKEN,
    // Optional: bot username for logs/diagnostics
    username: process.env.KICK_BOT_USERNAME,
  },
  cloudinary: {
    cloudName: process.env.CLOUDINARY_CLOUD_NAME,
    apiKey: process.env.CLOUDINARY_API_KEY,
    apiSecret: process.env.CLOUDINARY_API_SECRET,
  },
  cookies: {
    domain:
      process.env.COOKIE_DOMAIN ||
      (process.env.NODE_ENV === "production" ? ".luisardito.com" : undefined),
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
  },
  frontendUrl: process.env.FRONTEND_URL,
  port: Number(process.env.PORT || 3000),
  discord: {
    botToken: process.env.DISCORD_BOT_TOKEN,
    clientId: process.env.DISCORD_CLIENT_ID,
    clientSecret: process.env.DISCORD_CLIENT_SECRET,
    guildId: process.env.DISCORD_GUILD_ID,
    // Discord OAuth URLs
    oauthAuthorize: "https://discord.com/api/oauth2/authorize",
    oauthToken: "https://discord.com/api/oauth2/token",
    oauthRevoke: "https://discord.com/api/oauth2/token/revoke",
    apiBaseUrl: "https://discord.com/api",
    redirectUri:
      process.env.DISCORD_REDIRECT_URI ||
      "https://api.luisardito.com/api/auth/discord/callback",
  },
  backup: {
    enabled: toBool(process.env.BACKUP_ENABLED),
    time: process.env.BACKUP_TIME || "03:00",
    retentionDays: Number(process.env.BACKUP_RETENTION_DAYS || 3),
    remoteRetentionDays: Number(process.env.BACKUP_REMOTE_RETENTION_DAYS || 30),
    r2: {
      endpoint: process.env.R2_ENDPOINT,
      accessKeyId: process.env.R2_ACCESS_KEY_ID,
      secretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
      bucketName: process.env.R2_BUCKET_NAME,
    },
  },
  monitoring: {
    healthchecks: {
      backupUrl: process.env.HEALTHCHECKS_BACKUP_URL,
      heartbeatUrl: process.env.HEALTHCHECKS_HEARTBEAT_URL,
    },
  },
  openai: {
    apiKey: process.env.OPENAI_API_KEY || undefined,
    moderationModel:
      process.env.OPENAI_MODERATION_MODEL || "omni-moderation-latest",
  },
  communityModeration: {
    reportThreshold: toPositiveInt(
      process.env.COMMUNITY_MODERATION_REPORT_THRESHOLD,
      3
    ),
  },
};

export = config;
