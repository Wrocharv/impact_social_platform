/**
 * Privacidade do doador nas rotas públicas (sem login).
 *
 * Regra: rota pública devolve no máximo o primeiro nome e a inicial do
 * sobrenome ("Maria S."). Nunca CPF, e-mail, WhatsApp, cidade ou igreja.
 * Quem precisa ver os próprios dados completos usa a área do doador, que
 * exige o código enviado por e-mail (requestDonorAccessCode/getMyDonations).
 */

export function firstNameWithInitial(fullName: string | null | undefined): string | null {
  const parts = (fullName ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return null;
  const first = parts[0];
  const last = parts.length > 1 ? parts[parts.length - 1] : "";
  const initial = last ? ` ${last.charAt(0).toLocaleUpperCase("pt-BR")}.` : "";
  return `${first}${initial}`;
}

/** Resposta pública da busca de doador: só confirma que achou e como cumprimentar. */
export type PublicDonorGreeting = { found: true; greetingName: string | null };

export function toPublicDonorGreeting(
  match: { donorName?: string | null } | null | undefined,
): PublicDonorGreeting | null {
  if (!match) return null;
  return { found: true, greetingName: firstNameWithInitial(match.donorName) };
}
