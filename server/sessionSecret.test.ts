import { describe, expect, it } from "vitest";
import { cookieSecretMode, resolveCookieSecret } from "./_core/env";

const DEFAULT = "dev-local-cookie-secret";

describe("segredo de sessão", () => {
  it("em produção sem JWT_SECRET não usa o padrão do código", () => {
    const env = { NODE_ENV: "production", DATABASE_URL: "mysql://u:p@h/db" } as NodeJS.ProcessEnv;
    const s = resolveCookieSecret(env);
    expect(s).not.toBe(DEFAULT);
    expect(s).toBe(resolveCookieSecret(env)); // estável entre reinícios
    expect(cookieSecretMode(env)).toBe("derivado");
  });
  it("em produção recusa JWT_SECRET igual ao padrão ou curto", () => {
    expect(resolveCookieSecret({ NODE_ENV: "production", JWT_SECRET: DEFAULT, DATABASE_URL: "x" } as NodeJS.ProcessEnv)).not.toBe(DEFAULT);
    expect(resolveCookieSecret({ NODE_ENV: "production", JWT_SECRET: "abc", DATABASE_URL: "x" } as NodeJS.ProcessEnv)).not.toBe("abc");
  });
  it("em produção usa o JWT_SECRET forte configurado", () => {
    const forte = "a".repeat(40);
    expect(resolveCookieSecret({ NODE_ENV: "production", JWT_SECRET: forte } as NodeJS.ProcessEnv)).toBe(forte);
  });
  it("sem banco nem segredo gera aleatório", () => {
    const env = { NODE_ENV: "production" } as NodeJS.ProcessEnv;
    expect(resolveCookieSecret(env)).not.toBe(DEFAULT);
    expect(resolveCookieSecret(env)).not.toBe(resolveCookieSecret(env));
  });
  it("em desenvolvimento continua igual", () => {
    expect(resolveCookieSecret({ NODE_ENV: "development" } as NodeJS.ProcessEnv)).toBe(DEFAULT);
  });
});
