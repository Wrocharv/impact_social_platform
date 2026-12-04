import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Confere o cabeçalho X-Twilio-Signature.
 * Algoritmo oficial do Twilio: HMAC-SHA1 (chave = Auth Token) sobre a URL
 * completa do webhook seguida de cada parâmetro do POST (chave + valor),
 * com as chaves em ordem alfabética; resultado em base64.
 */
export function computeTwilioSignature(authToken: string, url: string, params: Record<string, unknown>): string {
  const data = Object.keys(params)
    .sort()
    .reduce((acc, key) => {
      const value = params[key];
      const values = Array.isArray(value) ? value : [value];
      return acc + values.map((item) => `${key}${item ?? ""}`).join("");
    }, url);
  return createHmac("sha1", authToken).update(Buffer.from(data, "utf-8")).digest("base64");
}

export function isValidTwilioSignature(input: {
  authToken: string;
  signature: string | undefined | null;
  urls: string[];
  params: Record<string, unknown>;
}): boolean {
  const { authToken, signature, urls, params } = input;
  if (!authToken || !signature) return false;
  const received = Buffer.from(signature);
  return urls.some((url) => {
    const expected = Buffer.from(computeTwilioSignature(authToken, url, params));
    return expected.length === received.length && timingSafeEqual(expected, received);
  });
}
