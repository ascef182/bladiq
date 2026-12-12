/** Utilitários de CEP (Brasil) e leitura segura da resposta do ViaCEP. */

/** Só os 8 dígitos, ou `null` se o texto não tiver exatamente 8. */
export function normalizeCep(raw: string | null | undefined): string | null {
  const digits = (raw ?? "").replace(/\D/g, "");
  return digits.length === 8 ? digits : null;
}

/** Máscara de digitação: `01310100` vira `01310-100`; entrada parcial é preservada. */
export function formatCepInput(raw: string): string {
  const digits = raw.replace(/\D/g, "").slice(0, 8);
  return digits.length > 5
    ? `${digits.slice(0, 5)}-${digits.slice(5)}`
    : digits;
}

export interface CepAddress {
  street: string;
  district: string;
  city: string;
  state: string;
}

const MAX_FIELD_LENGTH = 120;

function cleanField(value: unknown): string {
  return typeof value === "string"
    ? value.trim().slice(0, MAX_FIELD_LENGTH)
    : "";
}

/**
 * Lê o JSON do ViaCEP sem confiar no formato: aceita só o que é texto, corta
 * o tamanho e devolve `null` quando o CEP não existe (`{ "erro": true }`) ou
 * quando falta a cidade, que é o mínimo para preencher o formulário.
 */
export function parseViaCepResponse(payload: unknown): CepAddress | null {
  if (typeof payload !== "object" || payload === null) return null;
  const data = payload as Record<string, unknown>;
  if (data.erro === true || data.erro === "true") return null;
  const city = cleanField(data.localidade);
  if (!city) return null;
  return {
    street: cleanField(data.logradouro),
    district: cleanField(data.bairro),
    city,
    state: cleanField(data.uf).toUpperCase().slice(0, 2),
  };
}
