/**
 * Validação e normalização de e-mail (sintaxe + domínio).
 * Não consulta DNS/MX: a checagem é estrutural, adequada ao cadastro pelo admin.
 */

export const MENSAGEM_EMAIL_OBRIGATORIO = 'E-mail é obrigatório';
export const MENSAGEM_EMAIL_FORMATO =
  'Informe um e-mail válido no formato nome@dominio.com';
export const MENSAGEM_EMAIL_DOMINIO =
  'O domínio do e-mail é inválido. Use um endereço com domínio completo (ex.: nome@empresa.com.br)';

export type ResultadoValidacaoEmail =
  | { ok: true; email: string }
  | { ok: false; erro: string };

/** Trim + minúsculas — mesmo valor gravado no banco. */
export function normalizarEmail(email: string): string {
  return email.trim().toLowerCase();
}

function dominioValido(dominio: string): boolean {
  if (
    !dominio ||
    dominio.length > 253 ||
    dominio.startsWith('.') ||
    dominio.endsWith('.') ||
    dominio.startsWith('-') ||
    dominio.endsWith('-') ||
    dominio.includes('..') ||
    !dominio.includes('.')
  ) {
    return false;
  }

  const labels = dominio.split('.');
  const tld = labels[labels.length - 1];
  // TLD com pelo menos 2 letras (rejeita "a@b.c" e TLDs numéricos).
  if (tld.length < 2 || !/^[a-z]+$/i.test(tld)) {
    return false;
  }

  return labels.every(
    (label) =>
      label.length > 0 &&
      label.length <= 63 &&
      /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(label),
  );
}

/**
 * Valida sintaxe e domínio do e-mail.
 * Retorna o e-mail já normalizado quando válido.
 */
export function validarEmail(valor: unknown): ResultadoValidacaoEmail {
  if (typeof valor !== 'string' || !valor.trim()) {
    return { ok: false, erro: MENSAGEM_EMAIL_OBRIGATORIO };
  }

  const email = normalizarEmail(valor);
  const separador = email.indexOf('@');
  if (separador <= 0 || separador !== email.lastIndexOf('@')) {
    return { ok: false, erro: MENSAGEM_EMAIL_FORMATO };
  }

  const local = email.slice(0, separador);
  const dominio = email.slice(separador + 1);

  if (
    !local ||
    local.length > 64 ||
    local.startsWith('.') ||
    local.endsWith('.') ||
    local.includes('..') ||
    !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/i.test(local)
  ) {
    return { ok: false, erro: MENSAGEM_EMAIL_FORMATO };
  }

  if (!dominioValido(dominio)) {
    return { ok: false, erro: MENSAGEM_EMAIL_DOMINIO };
  }

  return { ok: true, email };
}
