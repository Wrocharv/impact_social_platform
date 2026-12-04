import express from "express";
import { describe, expect, it, vi } from "vitest";
import type { ApiKey } from "../drizzle/schema";
import { allProcedures, canCall, proceduresFor, registerApiGateway, runMcpTool, runReadOnlySql } from "./apiGateway";

vi.mock("./apiKeys", async orig => {
  const actual: any = await orig();
  return {
    ...actual,
    findActiveApiKey: async (raw: string | null) =>
      raw === "pdb_chave_de_leitura_123" ? fakeKey("read") : raw === "pdb_chave_de_admin_1234" ? fakeKey("admin") : null,
  };
});
import { generateApiKey, hashApiKey, looksLikeApiKey, readApiKeyFromRequest } from "./apiKeys";

function fakeKey(scope: "read" | "write" | "admin"): ApiKey {
  return {
    id: 1,
    name: `teste-${scope}`,
    keyPrefix: "pdb_xxxxxxxx",
    keyHash: "x".repeat(64),
    scope,
    createdByAdminId: 1,
    lastUsedAt: null,
    revokedAt: null,
    createdAt: new Date(),
  };
}

const req: any = { headers: {} };
const res: any = {};
const text = (r: any) => r.content[0].text as string;

describe("chaves de API", () => {
  it("gera chave reconhecivel e hash estavel", () => {
    const k = generateApiKey();
    expect(looksLikeApiKey(k)).toBe(true);
    expect(hashApiKey(k)).toHaveLength(64);
    expect(hashApiKey(` ${k} `)).toBe(hashApiKey(k));
  });

  it("le a chave do Bearer, do x-api-key e do caminho", () => {
    expect(readApiKeyFromRequest({ headers: { authorization: "Bearer pdb_abc" } })).toBe("pdb_abc");
    expect(readApiKeyFromRequest({ headers: { "x-api-key": "pdb_def" } })).toBe("pdb_def");
    expect(readApiKeyFromRequest({ headers: {}, params: { key: "pdb_ghi" } })).toBe("pdb_ghi");
  });
});

describe("permissoes por nivel", () => {
  it("leitura so ve consultas e nenhuma acao de administrador", () => {
    const list = proceduresFor("read");
    expect(list.length).toBeGreaterThan(5);
    expect(list.every(p => p.type === "query")).toBe(true);
    expect(list.some(p => p.path.startsWith("adminAuth.") || p.path.startsWith("apiKeys."))).toBe(false);
  });

  it("escrita altera dados mas nao mexe em administradores nem chaves", () => {
    expect(canCall("write", { path: "monthlyPledges.registrarPagamento", type: "mutation" })).toBe(true);
    expect(canCall("write", { path: "adminAuth.create", type: "mutation" })).toBe(false);
    expect(canCall("write", { path: "apiKeys.create", type: "mutation" })).toBe(false);
    expect(canCall("read", { path: "monthlyPledges.registrarPagamento", type: "mutation" })).toBe(false);
  });

  it("administrador alcanca tudo, menos login/logout do navegador", () => {
    expect(canCall("admin", { path: "apiKeys.create", type: "mutation" })).toBe(true);
    expect(proceduresFor("admin").length).toBe(allProcedures().length);
    expect(allProcedures().some(p => p.path === "adminAuth.login")).toBe(false);
  });
});

describe("ferramentas MCP", () => {
  it("leitura nao recebe ferramenta de alterar", async () => {
    const r = await runMcpTool(fakeKey("read"), req, res, "alterar", { acao: "quickCampaigns.create", entrada: {} });
    expect((r as any).isError).toBe(true);
    expect(text(r)).toContain("não tem acesso");
  });

  it("consultar recusa alteracao disfarçada", async () => {
    const r = await runMcpTool(fakeKey("write"), req, res, "consultar", { acao: "quickCampaigns.create" });
    expect(text(r)).toContain("use a ferramenta alterar");
  });

  it("escrita nao lista administradores", async () => {
    const r = await runMcpTool(fakeKey("write"), req, res, "consultar", { acao: "adminAuth.list" });
    expect((r as any).isError).toBe(true);
    expect(text(r)).toContain("não pode usar");
  });

  it("administrador chama acao de dono com a sessao da chave", async () => {
    const r = await runMcpTool(fakeKey("admin"), req, res, "consultar", { acao: "adminAuth.me" });
    expect(JSON.parse(text(r))).toMatchObject({ role: "owner", name: "API: teste-admin" });
  });

  it("listar_acoes mostra o nivel", async () => {
    const r = await runMcpTool(fakeKey("read"), req, res, "listar_acoes", { filtro: "campaigns" });
    const out = JSON.parse(text(r));
    expect(out.nivel).toBe("Leitura");
    expect(out.acoes.every((a: any) => a.tipo === "consulta")).toBe(true);
  });
});

describe("SQL de leitura", () => {
  it("recusa qualquer coisa que nao seja leitura", async () => {
    await expect(runReadOnlySql("UPDATE campaigns SET raised = 0")).rejects.toThrow(/leitura/);
    await expect(runReadOnlySql("SELECT 1; DROP TABLE campaigns")).rejects.toThrow(/Só uma instrução/);
    await expect(runReadOnlySql("SELECT * FROM campaigns INTO OUTFILE '/tmp/x'")).rejects.toThrow(/não é permitida/);
  });
});

describe("HTTP: /mcp e /api/v1", () => {
  async function withServer(fn: (base: string) => Promise<void>) {
    const app = express();
    app.use(express.json());
    registerApiGateway(app);
    const server = app.listen(0);
    const port = (server.address() as any).port;
    try {
      await fn(`http://127.0.0.1:${port}`);
    } finally {
      server.close();
    }
  }
  const rpc = (base: string, path: string, body: unknown, key?: string) =>
    fetch(`${base}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(key ? { authorization: `Bearer ${key}` } : {}) },
      body: JSON.stringify(body),
    });

  it("faz o aperto de mao MCP e lista ferramentas pelo nivel", async () => {
    await withServer(async base => {
      expect((await rpc(base, "/mcp", { jsonrpc: "2.0", id: 1, method: "initialize", params: {} })).status).toBe(401);

      const init = await (await rpc(base, "/mcp/pdb_chave_de_leitura_123", { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } })).json();
      expect(init.result.serverInfo.name).toBe("parceria-do-bem");
      expect(init.result.protocolVersion).toBe("2025-06-18");

      const note = await rpc(base, "/mcp/pdb_chave_de_leitura_123", { jsonrpc: "2.0", method: "notifications/initialized" });
      expect(note.status).toBe(202);

      const readTools = await (await rpc(base, "/mcp", { jsonrpc: "2.0", id: 2, method: "tools/list" }, "pdb_chave_de_leitura_123")).json();
      expect(readTools.result.tools.map((t: any) => t.name)).toEqual(["quem_sou_eu", "listar_acoes", "consultar"]);

      const adminTools = await (await rpc(base, "/mcp", { jsonrpc: "2.0", id: 3, method: "tools/list" }, "pdb_chave_de_admin_1234")).json();
      expect(adminTools.result.tools.map((t: any) => t.name)).toContain("sql_leitura");
      expect(adminTools.result.tools.map((t: any) => t.name)).toContain("alterar");
    });
  });

  it("REST respeita o nivel da chave", async () => {
    await withServer(async base => {
      const me = await (await fetch(`${base}/api/v1/me`, { headers: { "x-api-key": "pdb_chave_de_leitura_123" } })).json();
      expect(me.scope).toBe("read");
      const denied = await rpc(base, "/api/v1/acoes/quickCampaigns.create", { title: "Teste" }, "pdb_chave_de_leitura_123");
      expect(denied.status).toBe(403);
      const sql = await rpc(base, "/api/v1/sql", { sql: "SELECT 1" }, "pdb_chave_de_leitura_123");
      expect(sql.status).toBe(403);
    });
  });
});
