import type { Express, NextFunction, Request, Response } from "express";

/**
 * Proteções básicas do navegador e limite de tentativas nas rotas públicas
 * sensíveis. Sem biblioteca nova: tudo em memória, por instância.
 */

export function registerSecurityHeaders(app: Express) {
  app.disable("x-powered-by");
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    res.setHeader("Content-Security-Policy", "frame-ancestors 'self'");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    if (process.env.NODE_ENV === "production") {
      // Sem includeSubDomains/preload de propósito: não afeta outros subdomínios.
      res.setHeader("Strict-Transport-Security", "max-age=15552000");
    }
    next();
  });
}

/** IP real do visitante (o site fica atrás do Cloudflare e do proxy do Render). */
export function clientIp(req: Request): string {
  const cf = req.get("cf-connecting-ip")?.trim();
  if (cf) return cf;
  const forwarded = req.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (forwarded) return forwarded;
  return req.socket.remoteAddress ?? "unknown";
}

type Rule = { name: string; procedures: string[]; max: number; windowMs: number };

// Limites folgados de propósito: muita gente da mesma igreja pode doar pelo
// mesmo Wi-Fi. Pagamento e criação da doação NÃO entram aqui.
export const PUBLIC_RATE_RULES: Rule[] = [
  {
    name: "busca-doador",
    procedures: ["contributions.getDonorProfileLookup", "contributions.getDonorProfileByWhatsapp"],
    max: 30,
    windowMs: 60_000,
  },
  { name: "codigo-doador", procedures: ["contributions.requestDonorAccessCode"], max: 10, windowMs: 15 * 60_000 },
  { name: "historico-doador", procedures: ["contributions.getMyDonations"], max: 20, windowMs: 15 * 60_000 },
  {
    name: "formularios",
    procedures: ["campaigns.createComment", "partnerApplications.submit"],
    max: 20,
    windowMs: 15 * 60_000,
  },
  { name: "login-admin", procedures: ["adminAuth.login"], max: 20, windowMs: 15 * 60_000 },
];

const hits = new Map<string, number[]>();
let lastSweep = Date.now();

function sweep(now: number) {
  if (now - lastSweep < 60_000) return;
  lastSweep = now;
  const maxWindow = Math.max(...PUBLIC_RATE_RULES.map((rule) => rule.windowMs));
  hits.forEach((stamps, key) => {
    const fresh = stamps.filter((t) => now - t < maxWindow);
    if (fresh.length) hits.set(key, fresh);
    else hits.delete(key);
  });
}

/** Registra uma tentativa; devolve segundos de espera se passou do limite. */
export function takeHit(key: string, rule: Rule, now = Date.now()): number {
  sweep(now);
  const stamps = (hits.get(key) ?? []).filter((t) => now - t < rule.windowMs);
  if (stamps.length >= rule.max) {
    hits.set(key, stamps);
    return Math.max(1, Math.ceil((rule.windowMs - (now - stamps[0])) / 1000));
  }
  stamps.push(now);
  hits.set(key, stamps);
  return 0;
}

export function resetRateLimits() {
  hits.clear();
}

/** Nomes de procedimento de uma chamada tRPC (aceita lote: "a,b?batch=1"). */
function trpcProcedures(req: Request): string[] {
  return decodeURIComponent(req.path.replace(/^\/+/, ""))
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
}

export function publicRateLimit() {
  return (req: Request, res: Response, next: NextFunction) => {
    const procedures = trpcProcedures(req);
    const ip = clientIp(req);
    for (const rule of PUBLIC_RATE_RULES) {
      if (!procedures.some((name) => rule.procedures.includes(name))) continue;
      const retryAfter = takeHit(`${rule.name}:${ip}`, rule);
      if (retryAfter > 0) {
        res.setHeader("Retry-After", String(retryAfter));
        res.status(429).json({
          error: {
            message: "Muitas tentativas em pouco tempo. Aguarde alguns minutos e tente de novo.",
            code: "TOO_MANY_REQUESTS",
          },
        });
        return;
      }
    }
    next();
  };
}
