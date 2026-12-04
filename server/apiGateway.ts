/**
 * API externa (/api/v1) e servidor MCP (/mcp) do Parceria do Bem.
 *
 * Nao ha regras de negocio aqui: as duas portas chamam as MESMAS acoes do painel (os
 * procedimentos tRPC), entao validacoes, recalculos de parcelas e permissoes continuam
 * num lugar so. O que este arquivo decide e QUEM pode chamar O QUE:
 *   read  -> so consultas (query)
 *   write -> consultas e alteracoes (mutation), menos administradores e chaves
 *   admin -> tudo, mais consulta SQL somente-leitura
 */
import type { Express, Request, Response } from "express";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import type { ApiKey } from "../drizzle/schema";
import { apiKeySession, findActiveApiKey, readApiKeyFromRequest, SCOPE_LABELS, type ApiScope } from "./apiKeys";
import { appRouter } from "./routers";
import type { TrpcContext } from "./_core/context";

type ProcType = "query" | "mutation";
type ProcInfo = { path: string; type: ProcType; inputSchema: unknown };

/** Acoes que mexem em cookie/login do navegador — nao fazem sentido por chave. */
const BLOCKED = new Set(["auth.logout", "adminAuth.login", "adminAuth.logout"]);
/** So a chave de administrador alcanca. */
const ADMIN_ONLY_PREFIXES = ["adminAuth.", "apiKeys."];

const SENSITIVE_COLUMNS = new Set(["passwordHash", "keyHash"]);

function isAdminOnly(path: string) {
  return ADMIN_ONLY_PREFIXES.some(p => path.startsWith(p));
}

function inputSchemaOf(proc: any): unknown {
  const input = proc?._def?.inputs?.[0];
  if (!input) return { type: "object", properties: {} };
  try {
    const schema = z.toJSONSchema(input, { unrepresentable: "any", io: "input" }) as Record<string, unknown>;
    delete schema.$schema;
    return schema;
  } catch {
    return { description: "Entrada sem esquema legível" };
  }
}

let cachedProcedures: ProcInfo[] | null = null;
export function allProcedures(): ProcInfo[] {
  if (cachedProcedures) return cachedProcedures;
  const procs = (appRouter as any)._def.procedures as Record<string, any>;
  cachedProcedures = Object.entries(procs)
    .filter(([path, proc]) => !BLOCKED.has(path) && (proc._def.type === "query" || proc._def.type === "mutation"))
    .map(([path, proc]) => ({ path, type: proc._def.type as ProcType, inputSchema: inputSchemaOf(proc) }))
    .sort((a, b) => a.path.localeCompare(b.path));
  return cachedProcedures;
}

export function canCall(scope: ApiScope, proc: { path: string; type: ProcType }) {
  if (BLOCKED.has(proc.path)) return false;
  if (isAdminOnly(proc.path)) return scope === "admin";
  if (proc.type === "query") return true;
  return scope === "write" || scope === "admin";
}

export function proceduresFor(scope: ApiScope) {
  return allProcedures().filter(p => canCall(scope, p));
}

export class GatewayError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const TRPC_STATUS: Record<string, number> = {
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  PRECONDITION_FAILED: 412,
  TOO_MANY_REQUESTS: 429,
  SERVICE_UNAVAILABLE: 503,
};

export async function callProcedure(key: ApiKey, req: Request, res: Response, path: string, input: unknown) {
  const proc = allProcedures().find(p => p.path === path);
  if (!proc) throw new GatewayError(404, `Ação "${path}" não existe. Use listar_acoes para ver as disponíveis.`);
  if (!canCall(key.scope as ApiScope, proc)) {
    throw new GatewayError(
      403,
      `A chave "${key.name}" é de ${SCOPE_LABELS[key.scope as ApiScope]} e não pode usar "${path}" (${proc.type === "mutation" ? "alteração" : "consulta"}).`,
    );
  }

  const { adminSession, user } = apiKeySession(key);
  const ctx: TrpcContext = { req, res, user, adminSession };
  const caller: any = appRouter.createCaller(ctx);
  let fn: any = caller;
  for (const part of path.split(".")) fn = fn[part];

  try {
    return await fn(input === null ? undefined : input);
  } catch (error) {
    if (error instanceof TRPCError) {
      const zodIssues = (error.cause as any)?.issues;
      const detail = Array.isArray(zodIssues)
        ? " " + zodIssues.map((i: any) => `${(i.path ?? []).join(".") || "entrada"}: ${i.message}`).join("; ")
        : "";
      throw new GatewayError(TRPC_STATUS[error.code] ?? 500, `${error.message}${detail}`);
    }
    throw error;
  }
}

/** SQL de leitura (so chave admin). Uma instrucao, dentro de uma transacao READ ONLY. */
export async function runReadOnlySql(sql: string, maxRows = 500) {
  const text = sql.trim().replace(/;\s*$/, "");
  if (!text) throw new GatewayError(400, "Envie a consulta SQL.");
  if (text.includes(";")) throw new GatewayError(400, "Só uma instrução por vez.");
  if (!/^(select|show|describe|desc|explain|with)\b/i.test(text)) {
    throw new GatewayError(400, "Só consultas de leitura (SELECT, SHOW, DESCRIBE, EXPLAIN). Para alterar dados use as ações (alterar).");
  }
  if (/\binto\s+(outfile|dumpfile)\b|\bfor\s+update\b|\block\s+in\s+share\s+mode\b/i.test(text)) {
    throw new GatewayError(400, "Essa forma de consulta não é permitida.");
  }
  if (!process.env.DATABASE_URL) throw new GatewayError(503, "Banco de dados indisponível.");

  const mysql = await import("mysql2/promise");
  const conn = await mysql.createConnection(process.env.DATABASE_URL);
  try {
    await conn.query("SET SESSION MAX_EXECUTION_TIME = 15000").catch(() => undefined);
    await conn.query("START TRANSACTION READ ONLY");
    const [rows] = await conn.query(text);
    await conn.query("ROLLBACK");
    const list = Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [rows as unknown as Record<string, unknown>];
    const masked = list.slice(0, maxRows).map(row => {
      if (!row || typeof row !== "object") return row;
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(row)) out[k] = SENSITIVE_COLUMNS.has(k) ? "***" : v;
      return out;
    });
    return { rows: masked, total: list.length, truncated: list.length > maxRows };
  } catch (error) {
    if (error instanceof GatewayError) throw error;
    throw new GatewayError(400, `Erro na consulta: ${(error as Error).message}`);
  } finally {
    await conn.end().catch(() => undefined);
  }
}

async function authenticate(req: Request, res: Response): Promise<ApiKey | null> {
  const key = await findActiveApiKey(readApiKeyFromRequest(req as any));
  if (!key) {
    res.status(401).json({
      error: "Chave de API ausente, inválida ou revogada. Envie Authorization: Bearer <chave>.",
    });
    return null;
  }
  return key;
}

function sendError(res: Response, error: unknown) {
  if (error instanceof GatewayError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  console.error("[API] Erro inesperado:", error);
  res.status(500).json({ error: "Erro interno." });
}

function parseQueryInput(raw: unknown) {
  if (typeof raw !== "string" || raw === "") return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    throw new GatewayError(400, 'O parâmetro "input" precisa ser JSON.');
  }
}

/* ------------------------------------------------------------------------------------------ */
/* MCP                                                                                          */
/* ------------------------------------------------------------------------------------------ */

const MCP_INSTRUCTIONS = `Conector do Parceria do Bem (parceriadobem.com.br), plataforma de doações para campanhas de construção e campanhas rápidas (carnês) de congregações.
- Comece por listar_acoes para ver o que esta chave pode fazer e o formato de entrada de cada ação.
- consultar executa ações de leitura; alterar executa ações que mudam dados (só chaves de escrita ou administrador). Antes de alterar, confirme com a pessoa.
- Valores em dinheiro são em centavos (R$ 10,00 = 1000).
- Ações úteis: campaigns.getAll, campaigns.getPublicStats, monthlyPledges.painel (sócios doadores e situação), monthlyPledges.registrarPagamento, quickCampaigns.list (carnês), contributions.*, partnerApplications.*.
- sql_leitura (só administrador) aceita uma consulta SELECT/SHOW/DESCRIBE por vez.`;

type McpTool = { name: string; description: string; inputSchema: Record<string, unknown>; minScope: ApiScope };

const MCP_TOOLS: McpTool[] = [
  {
    name: "quem_sou_eu",
    description: "Mostra o nome desta chave e o nível de acesso (leitura, escrita ou administrador).",
    inputSchema: { type: "object", properties: {} },
    minScope: "read",
  },
  {
    name: "listar_acoes",
    description:
      "Lista as ações do Parceria do Bem que esta chave pode usar, com o tipo (consulta/alteração) e o formato de entrada. Use 'filtro' para ver só um grupo (ex.: 'monthlyPledges', 'campaigns').",
    inputSchema: {
      type: "object",
      properties: {
        filtro: { type: "string", description: "Parte do nome da ação, ex.: 'quickCampaigns'" },
        com_esquema: { type: "boolean", description: "Incluir o formato de entrada de cada ação (padrão: true quando há filtro)" },
      },
    },
    minScope: "read",
  },
  {
    name: "consultar",
    description: "Executa uma ação de CONSULTA (leitura) do Parceria do Bem, ex.: campaigns.getAll, monthlyPledges.painel.",
    inputSchema: {
      type: "object",
      properties: {
        acao: { type: "string", description: "Nome da ação, ex.: 'campaigns.getAll'" },
        entrada: { description: "Entrada da ação, no formato mostrado por listar_acoes (omita se não houver)" },
      },
      required: ["acao"],
    },
    minScope: "read",
  },
  {
    name: "alterar",
    description:
      "Executa uma ação de ALTERAÇÃO (cria, edita, registra pagamento, remove). Só para chaves de escrita ou administrador. Confirme com a pessoa antes.",
    inputSchema: {
      type: "object",
      properties: {
        acao: { type: "string", description: "Nome da ação, ex.: 'monthlyPledges.registrarPagamento'" },
        entrada: { description: "Entrada da ação, no formato mostrado por listar_acoes" },
      },
      required: ["acao"],
    },
    minScope: "write",
  },
  {
    name: "sql_leitura",
    description:
      "Consulta SQL somente-leitura no banco MySQL (SELECT, SHOW TABLES, DESCRIBE). Uma instrução por vez, até 500 linhas. Só chave de administrador.",
    inputSchema: {
      type: "object",
      properties: { sql: { type: "string", description: "Ex.: SELECT id, title, raised FROM campaigns" } },
      required: ["sql"],
    },
    minScope: "admin",
  },
];

const SCOPE_RANK: Record<ApiScope, number> = { read: 0, write: 1, admin: 2 };
function toolsFor(scope: ApiScope) {
  return MCP_TOOLS.filter(t => SCOPE_RANK[scope] >= SCOPE_RANK[t.minScope]);
}

function textResult(value: unknown, isError = false) {
  const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  // Respostas gigantes travam a conversa; corta com aviso.
  const max = 120_000;
  const body = text.length > max ? `${text.slice(0, max)}\n\n[... resposta cortada: ${text.length} caracteres. Use filtros ou sql_leitura.]` : text;
  return { content: [{ type: "text", text: body }], ...(isError ? { isError: true } : {}) };
}

export async function runMcpTool(key: ApiKey, req: Request, res: Response, name: string, args: Record<string, unknown>) {
  const scope = key.scope as ApiScope;
  const tool = toolsFor(scope).find(t => t.name === name);
  if (!tool) {
    const exists = MCP_TOOLS.some(t => t.name === name);
    return textResult(
      exists ? `A chave "${key.name}" (${SCOPE_LABELS[scope]}) não tem acesso à ferramenta ${name}.` : `Ferramenta ${name} não existe.`,
      true,
    );
  }

  try {
    switch (name) {
      case "quem_sou_eu":
        return textResult({ chave: key.name, nivel: SCOPE_LABELS[scope], scope, ferramentas: toolsFor(scope).map(t => t.name) });
      case "listar_acoes": {
        const filtro = typeof args.filtro === "string" ? args.filtro.trim().toLowerCase() : "";
        const comEsquema = typeof args.com_esquema === "boolean" ? args.com_esquema : Boolean(filtro);
        const list = proceduresFor(scope)
          .filter(p => !filtro || p.path.toLowerCase().includes(filtro))
          .map(p => ({ acao: p.path, tipo: p.type === "query" ? "consulta" : "alteração", ...(comEsquema ? { entrada: p.inputSchema } : {}) }));
        return textResult({ nivel: SCOPE_LABELS[scope], total: list.length, acoes: list });
      }
      case "consultar":
      case "alterar": {
        const acao = String(args.acao ?? "").trim();
        const proc = allProcedures().find(p => p.path === acao);
        if (proc && name === "consultar" && proc.type === "mutation") {
          return textResult(`"${acao}" é uma alteração — use a ferramenta alterar.`, true);
        }
        if (proc && name === "alterar" && proc.type === "query") {
          return textResult(`"${acao}" é uma consulta — use a ferramenta consultar.`, true);
        }
        const result = await callProcedure(key, req, res, acao, args.entrada);
        return textResult(result === undefined ? { ok: true } : result);
      }
      case "sql_leitura":
        return textResult(await runReadOnlySql(String(args.sql ?? "")));
    }
  } catch (error) {
    if (error instanceof GatewayError) return textResult(error.message, true);
    console.error("[MCP] Erro inesperado:", error);
    return textResult("Erro interno ao executar a ferramenta.", true);
  }
  return textResult("Ferramenta não implementada.", true);
}

type JsonRpcMessage = { jsonrpc?: string; id?: string | number | null; method?: string; params?: any };

const SUPPORTED_PROTOCOLS = ["2025-06-18", "2025-03-26", "2024-11-05"];

async function handleMcpMessage(key: ApiKey, req: Request, res: Response, msg: JsonRpcMessage) {
  const isNotification = msg.id === undefined || msg.id === null;
  const reply = (result: unknown) => ({ jsonrpc: "2.0", id: msg.id, result });
  const fail = (code: number, message: string) => ({ jsonrpc: "2.0", id: msg.id ?? null, error: { code, message } });

  if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
    return isNotification ? null : fail(-32600, "Requisição JSON-RPC inválida");
  }
  if (msg.method.startsWith("notifications/")) return null;

  switch (msg.method) {
    case "initialize": {
      const requested = msg.params?.protocolVersion;
      return reply({
        protocolVersion: SUPPORTED_PROTOCOLS.includes(requested) ? requested : SUPPORTED_PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "parceria-do-bem", title: "Parceria do Bem", version: "1.0.0" },
        instructions: MCP_INSTRUCTIONS,
      });
    }
    case "ping":
      return reply({});
    case "tools/list":
      return reply({
        tools: toolsFor(key.scope as ApiScope).map(({ minScope, ...t }) => ({
          ...t,
          annotations: {
            readOnlyHint: minScope !== "write",
            destructiveHint: minScope === "write",
          },
        })),
      });
    case "tools/call": {
      const name = String(msg.params?.name ?? "");
      const args = (msg.params?.arguments ?? {}) as Record<string, unknown>;
      return reply(await runMcpTool(key, req, res, name, args));
    }
    case "resources/list":
      return reply({ resources: [] });
    case "prompts/list":
      return reply({ prompts: [] });
    default:
      return isNotification ? null : fail(-32601, `Método não suportado: ${msg.method}`);
  }
}

async function mcpPost(req: Request, res: Response) {
  const key = await findActiveApiKey(readApiKeyFromRequest(req as any));
  if (!key) {
    res.status(401).json({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "Chave de acesso inválida ou revogada." } });
    return;
  }
  const body = req.body;
  try {
    if (Array.isArray(body)) {
      const out = (await Promise.all(body.map(m => handleMcpMessage(key, req, res, m)))).filter(Boolean);
      if (out.length === 0) res.status(202).end();
      else res.json(out);
      return;
    }
    const out = await handleMcpMessage(key, req, res, body);
    if (!out) res.status(202).end();
    else res.json(out);
  } catch (error) {
    console.error("[MCP] Erro inesperado:", error);
    res.status(500).json({ jsonrpc: "2.0", id: body?.id ?? null, error: { code: -32603, message: "Erro interno" } });
  }
}

function mcpNotAllowed(_req: Request, res: Response) {
  res.status(405).set("Allow", "POST").json({ error: "Use POST (MCP Streamable HTTP, sem streaming)." });
}

/* ------------------------------------------------------------------------------------------ */

export function registerApiGateway(app: Express) {
  // ---- MCP ----
  app.post("/mcp", mcpPost);
  app.post("/mcp/:key", mcpPost);
  app.get(["/mcp", "/mcp/:key"], mcpNotAllowed);
  app.delete(["/mcp", "/mcp/:key"], (_req, res) => res.status(200).end());

  // ---- REST ----
  app.get("/api/v1/me", async (req, res) => {
    const key = await authenticate(req, res);
    if (!key) return;
    res.json({ chave: key.name, scope: key.scope, nivel: SCOPE_LABELS[key.scope as ApiScope] });
  });

  app.get("/api/v1/acoes", async (req, res) => {
    const key = await authenticate(req, res);
    if (!key) return;
    const withSchema = req.query.esquema === "1" || req.query.esquema === "true";
    res.json(
      proceduresFor(key.scope as ApiScope).map(p => ({ acao: p.path, tipo: p.type, ...(withSchema ? { entrada: p.inputSchema } : {}) })),
    );
  });

  app.get("/api/v1/acoes/:acao", async (req, res) => {
    const key = await authenticate(req, res);
    if (!key) return;
    try {
      const proc = allProcedures().find(p => p.path === req.params.acao);
      if (proc?.type === "mutation") throw new GatewayError(405, "Alterações usam POST.");
      res.json({ data: await callProcedure(key, req, res, req.params.acao, parseQueryInput(req.query.input)) ?? null });
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post("/api/v1/acoes/:acao", async (req, res) => {
    const key = await authenticate(req, res);
    if (!key) return;
    try {
      const body = req.body && typeof req.body === "object" && "input" in req.body ? req.body.input : req.body;
      const input = body && typeof body === "object" && Object.keys(body).length === 0 ? undefined : body;
      res.json({ data: await callProcedure(key, req, res, req.params.acao, input) ?? null });
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post("/api/v1/sql", async (req, res) => {
    const key = await authenticate(req, res);
    if (!key) return;
    if (key.scope !== "admin") {
      res.status(403).json({ error: "Só chave de administrador pode usar SQL." });
      return;
    }
    try {
      res.json(await runReadOnlySql(String(req.body?.sql ?? "")));
    } catch (error) {
      sendError(res, error);
    }
  });
}
