/**
 * Introdução do app (app.bladiq.com): quando mostrar e como lembrar que a
 * pessoa já viu. Só guarda "concluiu" ou "pulou" no navegador; nada vai ao
 * servidor e não há tabela. Autenticação continua sendo outro assunto: quem
 * está conectado nunca vê a introdução, com ou sem o sinalizador local.
 */
export const APP_INTRO_STORAGE_KEY = "bladiq:app-intro:v1";
const CHANGE_EVENT = "bladiq:app-intro-change";

export type AppIntroFlag = "done" | "skipped";

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** Em alguns navegadores só tocar em `localStorage` já lança erro (modo restrito, cookies bloqueados). */
function browserStorage(): StorageLike | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Plano B para quando o armazenamento está bloqueado: vale até recarregar a página. */
let memoryFlag: AppIntroFlag | null = null;

export function parseAppIntroFlag(value: unknown): AppIntroFlag | null {
  return value === "done" || value === "skipped" ? value : null;
}

export function readAppIntroFlag(
  storage: StorageLike | null = browserStorage(),
): AppIntroFlag | null {
  try {
    const stored = parseAppIntroFlag(storage?.getItem(APP_INTRO_STORAGE_KEY));
    if (stored) return stored;
  } catch {
    // Leitura bloqueada: cai no plano B em memória.
  }
  return memoryFlag;
}

/** Devolve `true` só se o navegador realmente guardou o sinalizador. */
export function writeAppIntroFlag(
  flag: AppIntroFlag,
  storage: StorageLike | null = browserStorage(),
): boolean {
  memoryFlag = flag;
  let persisted = false;
  try {
    if (storage) {
      storage.setItem(APP_INTRO_STORAGE_KEY, flag);
      persisted = true;
    }
  } catch {
    persisted = false;
  }
  if (typeof window !== "undefined")
    window.dispatchEvent(new Event(CHANGE_EVENT));
  return persisted;
}

export function resetAppIntroMemoryForTests(): void {
  memoryFlag = null;
}

export function subscribeAppIntroFlag(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

/**
 * Regras da introdução, na ordem de importância:
 * 1. quem está conectado entra direto, mesmo sem o sinalizador neste navegador;
 * 2. quem já concluiu ou pulou não vê de novo;
 * 3. busca e filtros na URL são intenção explícita: não interrompe;
 * 4. nos demais casos (primeira visita à raiz do app) mostra.
 */
export function shouldShowAppIntro(input: {
  authenticated: boolean;
  flag: AppIntroFlag | null;
  hasFilter: boolean;
}): boolean {
  if (input.authenticated) return false;
  if (input.flag) return false;
  if (input.hasFilter) return false;
  return true;
}
