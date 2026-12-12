/**
 * Regra única de senha do Bladiq. Roda no servidor (obrigatória) e no navegador
 * (só para orientar a pessoa antes de enviar). Sem dependências de Node: usa a
 * Web Crypto, presente nos dois lados.
 *
 * Segue a linha do NIST SP 800-63B: o que mais protege é o tamanho e não ser uma
 * senha conhecida; por isso não exigimos "uma maiúscula e um símbolo" à força.
 */
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

export type PasswordProblem = "tooShort" | "tooLong" | "tooCommon" | "containsEmail";
export type PasswordCheck = { ok: true } | { ok: false; reason: PasswordProblem };

/** Bases de senhas muito usadas (pt e en). Comparadas sem os números/símbolos do final. */
const COMMON_STEMS = new Set([
  "password", "passw0rd", "pass", "senha", "senhas", "minhasenha", "mudar", "mudar123", "admin", "administrator",
  "root", "user", "login", "welcome", "bemvindo", "letmein", "master", "secret", "segredo", "abc", "abcdef",
  "qwerty", "qwertyuiop", "qwertyuiopasdfghjkl", "asdfgh", "asdfghjkl", "zxcvbn", "zxcvbnm", "azerty", "iloveyou",
  "teamo", "tequiero", "amor", "meuamor", "princesa", "princess", "dragon", "monkey", "football", "futebol",
  "flamengo", "corinthians", "palmeiras", "santos", "gremio", "vasco", "brasil", "brazil", "saopaulo", "bladiq",
  "barbearia", "barbershop", "salao", "aparatus", "baseball", "superman", "batman", "sunshine", "shadow",
  "trustno", "freedom", "whatever", "hello", "ola", "teste", "test", "testing", "demo", "changeme", "default",
  "guest", "convidado", "usuario", "dono", "cliente", "gmail", "hotmail", "google", "facebook", "instagram",
  "whatsapp", "mercurio", "felipe", "gabriel", "lucas", "pedro", "maria", "joao", "ana", "jesus", "deus",
]);

const ALPHABET = "abcdefghijklmnopqrstuvwxyz";

/** Letras minúsculas do começo, sem a cauda de números e símbolos ("Senha@1234" -> "senha"). */
function stemOf(password: string): string {
  return password.toLowerCase().replace(/[^a-z]+$/, "");
}

function isRepetitionOrSequence(password: string): boolean {
  if (/^(.)\1+$/.test(password)) return true;
  const letters = password.toLowerCase().replace(/[^a-z]/g, "");
  return letters.length >= 8 && letters.length === password.length && ALPHABET.includes(letters);
}

function isCommon(password: string): boolean {
  const stem = stemOf(password);
  // Sem nenhuma letra no começo (só números/símbolos): previsível demais.
  if (stem === "" && !/[a-z]/i.test(password)) return true;
  if (COMMON_STEMS.has(stem)) return true;
  return isRepetitionOrSequence(password);
}

function squash(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function containsEmailName(password: string, email?: string): boolean {
  const local = email?.split("@")[0] ?? "";
  const name = squash(local);
  return name.length >= 4 && squash(password).includes(name);
}

export function checkPassword(password: string, context: { email?: string } = {}): PasswordCheck {
  if (password.length < PASSWORD_MIN_LENGTH) return { ok: false, reason: "tooShort" };
  if (password.length > PASSWORD_MAX_LENGTH) return { ok: false, reason: "tooLong" };
  if (isCommon(password)) return { ok: false, reason: "tooCommon" };
  if (containsEmailName(password, context.email)) return { ok: false, reason: "containsEmail" };
  return { ok: true };
}

/** Nota de 0 (fraca) a 4 (forte), só para o indicador da tela. Estimativa por bits. */
export function scorePassword(password: string): 0 | 1 | 2 | 3 | 4 {
  if (password.length === 0 || isCommon(password)) return 0;
  const pool =
    (/[a-z]/.test(password) ? 26 : 0) +
    (/[A-Z]/.test(password) ? 26 : 0) +
    (/\d/.test(password) ? 10 : 0) +
    (/[^A-Za-z0-9]/.test(password) ? 33 : 0);
  const bits = password.length * Math.log2(Math.max(pool, 2));
  const score = bits < 28 ? 0 : bits < 36 ? 1 : bits < 60 ? 2 : bits < 80 ? 3 : 4;
  // Abaixo do mínimo a senha é recusada: o indicador nunca passa de "fraca/razoável".
  return password.length < PASSWORD_MIN_LENGTH ? (Math.min(score, 1) as 0 | 1) : score;
}

const LOWER = "abcdefghijkmnopqrstuvwxyz"; // sem "l"
const UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ"; // sem "I" e "O"
const DIGITS = "23456789"; // sem 0 e 1
const SYMBOLS = "!@#$%&*-_=+?";

/** Inteiro uniforme em [0, max) sem viés de módulo. */
function randomBelow(max: number): number {
  const limit = Math.floor(0x1_0000_0000 / max) * max;
  const buffer = new Uint32Array(1);
  do {
    globalThis.crypto.getRandomValues(buffer);
  } while (buffer[0]! >= limit);
  return buffer[0]! % max;
}

/** Senha aleatória segura, com ao menos um caractere de cada tipo. Evita letras que se confundem. */
export function generateStrongPassword(length = 20): string {
  const groups = [LOWER, UPPER, DIGITS, SYMBOLS];
  const all = groups.join("");
  const chars = groups.map((group) => group[randomBelow(group.length)]!);
  while (chars.length < length) chars.push(all[randomBelow(all.length)]!);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomBelow(i + 1);
    [chars[i], chars[j]] = [chars[j]!, chars[i]!];
  }
  return chars.join("");
}
