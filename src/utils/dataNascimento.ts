const FORMATO_DATA = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Converte "YYYY-MM-DD" em Date UTC à meia-noite, validando que é uma data real
 * (não aceita "2024-02-31") e que não está no futuro.
 *
 * - `undefined` → valor ausente / não-string
 * - `null` → formato inválido ou data impossível/futura
 * - `Date` → data válida
 */
export function parseDataNascimento(valor: unknown): Date | null | undefined {
  if (typeof valor !== 'string' || !valor.trim()) {
    return undefined;
  }

  if (!FORMATO_DATA.test(valor.trim())) {
    return null;
  }

  const [ano, mes, dia] = valor.trim().split('-').map(Number);
  const data = new Date(Date.UTC(ano, mes - 1, dia));
  const dataValida =
    data.getUTCFullYear() === ano && data.getUTCMonth() === mes - 1 && data.getUTCDate() === dia;

  if (!dataValida || data.getTime() > Date.now()) {
    return null;
  }

  return data;
}

export function formatarDataNascimento(valor: Date | null): string | null {
  if (!valor) {
    return null;
  }
  return valor.toISOString().slice(0, 10);
}

/** Compara duas datas só pelo dia civil (YYYY-MM-DD), ignorando fuso/hora. */
export function mesmasDatasCivis(a: Date, b: Date): boolean {
  return formatarDataNascimento(a) === formatarDataNascimento(b);
}
