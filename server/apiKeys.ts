import crypto from "node:crypto";
import { TRPCError } from "@trpc/server";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { adminUsers, apiKeys, type ApiKey, type User } from "../drizzle/schema";
import type { AdminSessionPayload } from "./_core/adminAuth";
import { ADMIN_SECTIONS } from "./_core/adminAuth";
import { ownerProcedure, router } from "./_core/trpc";
import { getDb } from "./db";

export type ApiScope = "read" | "write" | "admin";

export const SCOPE_LABELS: Record<ApiScope, string> = {
  read: "Leitura",
  write: "Leitura e escrita",
  admin: "Administrador",
};

const KEY_PREFIX = "pdb_";

export function generateApiKey() {
  return `${KEY_PREFIX}${crypto.randomBytes(24).toString("base64url")}`;
}

export function hashApiKey(raw: string) {
  return crypto.createHash("sha256").update(raw.trim()).digest("hex");
}

export function looksLikeApiKey(raw: string | null | undefined): raw is string {
  return typeof raw === "string" && raw.startsWith(KEY_PREFIX) && raw.length >= 20 && raw.length <= 100;
}

/** Le a chave do header Authorization: Bearer, do header x-api-key ou do caminho /mcp/<chave>. */
export function readApiKeyFromRequest(req: { headers: Record<string, string | string[] | undefined>; params?: Record<string, string> }) {
  const auth = req.headers["authorization"];
  const authValue = Array.isArray(auth) ? auth[0] : auth;
  if (authValue && /^bearer\s+/i.test(authValue)) return authValue.replace(/^bearer\s+/i, "").trim();
  const header = req.headers["x-api-key"];
  const headerValue = Array.isArray(header) ? header[0] : header;
  if (headerValue) return headerValue.trim();
  if (req.params?.key) return req.params.key.trim();
  return null;
}

export async function findActiveApiKey(raw: string | null): Promise<ApiKey | null> {
  if (!looksLikeApiKey(raw)) return null;
  const db = await getDb();
  if (!db) return null;
  const [row] = await db.select().from(apiKeys).where(eq(apiKeys.keyHash, hashApiKey(raw))).limit(1);
  if (!row || row.revokedAt) return null;

  // Marca o uso no maximo uma vez por minuto, para nao escrever no banco a cada chamada.
  const now = Date.now();
  if (!row.lastUsedAt || now - new Date(row.lastUsedAt).getTime() > 60_000) {
    db.update(apiKeys).set({ lastUsedAt: new Date(now) }).where(eq(apiKeys.id, row.id)).catch(() => undefined);
  }
  return row;
}

/**
 * Sessao de administrador "de mentira" que representa a chave. Leitura e escrita entram como
 * administrador de acesso total (escrita e bloqueada depois, no gateway, para chaves de leitura);
 * a chave de administrador entra como administrador geral.
 */
export function apiKeySession(key: ApiKey): { adminSession: AdminSessionPayload; user: User } {
  const label = `API: ${key.name}`;
  const adminSession: AdminSessionPayload = {
    id: key.createdByAdminId,
    email: `api-key-${key.id}@parceriadobem.local`,
    name: label,
    role: key.scope === "admin" ? "owner" : "full",
    allowedSections: [...ADMIN_SECTIONS],
  };
  const user: User = {
    id: key.createdByAdminId,
    openId: `api-key:${key.id}`,
    name: label,
    email: adminSession.email,
    loginMethod: "api-key",
    role: "admin",
    createdAt: key.createdAt,
    updatedAt: key.createdAt,
    lastSignedIn: new Date(),
  };
  return { adminSession, user };
}

async function dbOuErro() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Banco de dados indisponível." });
  return db;
}

export const apiKeysRouter = router({
  list: ownerProcedure.query(async () => {
    const db = await dbOuErro();
    const rows = await db
      .select({
        id: apiKeys.id,
        name: apiKeys.name,
        keyPrefix: apiKeys.keyPrefix,
        scope: apiKeys.scope,
        createdByAdminId: apiKeys.createdByAdminId,
        createdByName: adminUsers.name,
        createdByEmail: adminUsers.email,
        lastUsedAt: apiKeys.lastUsedAt,
        revokedAt: apiKeys.revokedAt,
        createdAt: apiKeys.createdAt,
      })
      .from(apiKeys)
      .leftJoin(adminUsers, eq(adminUsers.id, apiKeys.createdByAdminId))
      .orderBy(desc(apiKeys.createdAt));
    return rows;
  }),

  /** Cria a chave e devolve o valor completo UMA vez — depois so fica o hash. */
  create: ownerProcedure
    .input(z.object({ name: z.string().trim().min(2).max(120), scope: z.enum(["read", "write", "admin"]) }))
    .mutation(async ({ ctx, input }) => {
      const db = await dbOuErro();
      const raw = generateApiKey();
      await db.insert(apiKeys).values({
        name: input.name,
        scope: input.scope,
        keyPrefix: raw.slice(0, 12),
        keyHash: hashApiKey(raw),
        createdByAdminId: ctx.adminSession!.id,
      });
      return { key: raw, name: input.name, scope: input.scope };
    }),

  revoke: ownerProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ input }) => {
    const db = await dbOuErro();
    await db.update(apiKeys).set({ revokedAt: new Date() }).where(eq(apiKeys.id, input.id));
    return { success: true } as const;
  }),
});
