import express from "express";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { firstNameWithInitial, toPublicDonorGreeting } from "./donorPrivacy";
import { computeTwilioSignature, isValidTwilioSignature } from "./twilioSignature";
import { publicRateLimit, registerSecurityHeaders, resetRateLimits } from "./_core/security";
import { whatsappWebhook } from "./whatsapp.webhook";

describe("donorPrivacy", () => {
  it("devolve só o primeiro nome e a inicial do último sobrenome", () => {
    expect(firstNameWithInitial("Maria da Silva Souza")).toBe("Maria S.");
    expect(firstNameWithInitial("  joão  ")).toBe("joão");
    expect(firstNameWithInitial("")).toBeNull();
    expect(firstNameWithInitial(null)).toBeNull();
  });

  it("a resposta pública nunca leva CPF, e-mail, WhatsApp ou cidade", () => {
    const greeting = toPublicDonorGreeting({
      donorName: "Ana Paula Lima",
      donorCpf: "12345678901",
      donorEmail: "ana@example.com",
      donorWhatsapp: "64999990000",
      donorCity: "Rio Verde",
    } as { donorName: string });
    expect(greeting).toEqual({ found: true, greetingName: "Ana L." });
    expect(toPublicDonorGreeting(null)).toBeNull();
  });
});

describe("twilioSignature", () => {
  const token = "token-de-teste";
  const url = "https://www.parceriadobem.com.br/api/whatsapp/webhook";
  const params = { From: "whatsapp:+5564999990000", Body: "/menu" };

  it("aceita a assinatura correta e recusa a errada ou ausente", () => {
    const signature = computeTwilioSignature(token, url, params);
    expect(isValidTwilioSignature({ authToken: token, signature, urls: [url], params })).toBe(true);
    expect(isValidTwilioSignature({ authToken: token, signature: "x" + signature, urls: [url], params })).toBe(false);
    expect(isValidTwilioSignature({ authToken: token, signature: undefined, urls: [url], params })).toBe(false);
    expect(isValidTwilioSignature({ authToken: "", signature, urls: [url], params })).toBe(false);
    // Trocar o número de destino invalida a assinatura.
    expect(isValidTwilioSignature({
      authToken: token,
      signature,
      urls: [url],
      params: { ...params, From: "whatsapp:+5511888880000" },
    })).toBe(false);
  });
});

describe("rotas HTTP protegidas", () => {
  let baseUrl = "";
  let server: ReturnType<express.Express["listen"]>;
  const fetchSpy = vi.fn();

  beforeAll(async () => {
    const app = express();
    registerSecurityHeaders(app);
    app.use(express.json());
    app.use(express.urlencoded({ extended: true }));
    app.use("/api/whatsapp", whatsappWebhook);
    app.use("/api/trpc", publicRateLimit());
    app.use("/api/trpc", (_req, res) => res.json({ ok: true }));
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => resolve());
    });
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(() => {
    server?.close();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    resetRateLimits();
    fetchSpy.mockReset();
  });

  it("envia os cabeçalhos de segurança e esconde o x-powered-by", async () => {
    const res = await fetch(`${baseUrl}/api/trpc/campaigns.listPublished`);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("x-frame-options")).toBe("SAMEORIGIN");
    expect(res.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
    expect(res.headers.get("x-powered-by")).toBeNull();
  });

  it("recusa webhook do WhatsApp sem assinatura e não manda mensagem", async () => {
    vi.stubEnv("TWILIO_AUTH_TOKEN", "token-de-teste");
    const realFetch = globalThis.fetch;
    const res = await realFetch(`${baseUrl}/api/whatsapp/webhook`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ From: "whatsapp:+5564999990000", Body: "/menu" }).toString(),
    });
    expect(res.status).toBe(403);
  });

  it("recusa o webhook quando o Auth Token não está configurado", async () => {
    vi.stubEnv("TWILIO_AUTH_TOKEN", "");
    const res = await fetch(`${baseUrl}/api/whatsapp/webhook`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ From: "whatsapp:+5564999990000", Body: "/menu" }),
    });
    expect(res.status).toBe(503);
  });

  it("aceita webhook com assinatura válida do Twilio", async () => {
    vi.stubEnv("TWILIO_AUTH_TOKEN", "token-de-teste");
    vi.stubEnv("TWILIO_ACCOUNT_SID", "");
    const params = { From: "whatsapp:+5564999990000", Body: "/menu" };
    const host = new URL(baseUrl).host;
    const signature = computeTwilioSignature("token-de-teste", `https://${host}/api/whatsapp/webhook`, params);
    const res = await fetch(`${baseUrl}/api/whatsapp/webhook`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": signature },
      body: new URLSearchParams(params).toString(),
    });
    expect(res.status).toBe(200);
  });

  it("rota de teste do WhatsApp não existe fora do desenvolvimento", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const res = await fetch(`${baseUrl}/api/whatsapp/test`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ phoneNumber: "1", message: "x" }),
    });
    expect(res.status).toBe(404);
  });

  it("limita a busca pública de doador por IP", async () => {
    const path = `${baseUrl}/api/trpc/contributions.getDonorProfileLookup`;
    const headers = { "cf-connecting-ip": "203.0.113.7" };
    for (let i = 0; i < 30; i++) {
      expect((await fetch(path, { headers })).status).toBe(200);
    }
    const blocked = await fetch(path, { headers });
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("retry-after")).toBeTruthy();
    // Outro IP segue livre; e rotas fora da lista não são limitadas.
    expect((await fetch(path, { headers: { "cf-connecting-ip": "203.0.113.8" } })).status).toBe(200);
    expect((await fetch(`${baseUrl}/api/trpc/payments.syncPaymentStatus`, { headers })).status).toBe(200);
  });
});
