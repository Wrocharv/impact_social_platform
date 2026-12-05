import { createHash, randomBytes } from "node:crypto";

const parseAdminEmails = (value: string | undefined) =>
  (value ?? "gospeltv@gmail.com")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);

const parseBooleanFlag = (value: string | undefined) => {
  const normalized = (value ?? "").trim().toLowerCase();
  return normalized === "1" || normalized === "true" || normalized === "yes" || normalized === "on";
};

const DEV_COOKIE_SECRET = "dev-local-cookie-secret";

// Segredo que assina as sessões (admin e usuário). Em produção NUNCA usa o
// valor padrão do código: sem um JWT_SECRET forte, deriva um segredo do
// DATABASE_URL (que só o servidor conhece) ou, sem ele, gera um aleatório.
export function resolveCookieSecret(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.JWT_SECRET?.trim() ?? "";
  const isProduction = env.NODE_ENV === "production";
  if (!isProduction) return configured || DEV_COOKIE_SECRET;
  if (configured.length >= 16 && configured !== DEV_COOKIE_SECRET) return configured;
  const seed = env.DATABASE_URL?.trim();
  if (seed) return createHash("sha256").update("pdb-session-v1:" + seed).digest("hex");
  return randomBytes(32).toString("hex");
}

export function cookieSecretMode(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.JWT_SECRET?.trim() ?? "";
  if (env.NODE_ENV !== "production") return configured ? "configurado" : "padrao-dev";
  if (configured.length >= 16 && configured !== DEV_COOKIE_SECRET) return "configurado";
  return env.DATABASE_URL?.trim() ? "derivado" : "aleatorio";
}

export const ENV = {
  appId: process.env.VITE_APP_ID ?? "",
  cookieSecret: resolveCookieSecret(),
  databaseUrl: process.env.DATABASE_URL ?? "",
  oAuthServerUrl: process.env.OAUTH_SERVER_URL ?? "",
  ownerOpenId: process.env.OWNER_OPEN_ID ?? "",
  adminEmails: parseAdminEmails(process.env.ADMIN_EMAILS),
  isProduction: process.env.NODE_ENV === "production",
  forgeApiUrl: process.env.BUILT_IN_FORGE_API_URL ?? "",
  forgeApiKey: process.env.BUILT_IN_FORGE_API_KEY ?? "",
  mercadoPagoAccessToken: process.env.MERCADO_PAGO_ACCESS_TOKEN ?? process.env.MERCADOPAGO_ACCESS_TOKEN ?? "",
  mercadoPagoWebhookSecret: process.env.MERCADO_PAGO_WEBHOOK_SECRET ?? process.env.MERCADOPAGO_WEBHOOK_SECRET ?? "",
  resendApiKey: process.env.RESEND_API_KEY ?? "",
  emailFrom: process.env.EMAIL_FROM ?? "",
  emailReplyTo: process.env.EMAIL_REPLY_TO ?? "",
  adminChangeLockEnabled: parseBooleanFlag(process.env.ADMIN_CHANGE_LOCK_ENABLED),
  adminChangeDirection: (process.env.ADMIN_CHANGE_DIRECTION ?? "").trim(),
};
