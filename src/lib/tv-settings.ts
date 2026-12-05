// Preferências do Modo TV, guardadas no próprio computador da TV.

export type TvBoard = "alternar" | "troca" | "aluguel";

export type TvSettings = {
  /** Quadro exibido: alterna entre trocas e aluguéis, ou fixa um deles. */
  board: TvBoard;
  intervalSeconds: 15 | 30 | 60;
  showClientNames: boolean;
  sound: boolean;
  /** Abre o Modo TV ao iniciar o app, uma vez por sessão. */
  autoOpen: boolean;
  /** No app desktop, entra em tela cheia ao abrir o Modo TV. */
  fullscreen: boolean;
};

export const defaultTvSettings: TvSettings = {
  board: "alternar",
  intervalSeconds: 30,
  showClientNames: true,
  sound: true,
  autoOpen: false,
  fullscreen: true,
};

const STORAGE_KEY = "swap-display-dash:tv-settings";
const AUTO_OPENED_KEY = "swap-display-dash:tv-auto-opened";

function sanitize(value: unknown): Partial<TvSettings> {
  if (!value || typeof value !== "object") return {};
  const raw = value as Record<string, unknown>;
  const result: Partial<TvSettings> = {};
  if (raw.board === "alternar" || raw.board === "troca" || raw.board === "aluguel") {
    result.board = raw.board;
  }
  if (raw.intervalSeconds === 15 || raw.intervalSeconds === 30 || raw.intervalSeconds === 60) {
    result.intervalSeconds = raw.intervalSeconds;
  }
  for (const key of ["showClientNames", "sound", "autoOpen", "fullscreen"] as const) {
    if (typeof raw[key] === "boolean") result[key] = raw[key];
  }
  return result;
}

export function loadTvSettings(): TvSettings {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored ? { ...defaultTvSettings, ...sanitize(JSON.parse(stored)) } : defaultTvSettings;
  } catch {
    return defaultTvSettings;
  }
}

export function saveTvSettings(settings: TvSettings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Sem armazenamento disponível: a preferência vale só até fechar o app.
  }
}

/**
 * Diz se o app deve abrir direto no Modo TV. Só responde sim uma vez por sessão,
 * para que "Sair do Modo TV" leve ao monitor comum sem voltar para a TV.
 */
export function shouldAutoOpenTv(): boolean {
  try {
    if (!loadTvSettings().autoOpen || sessionStorage.getItem(AUTO_OPENED_KEY)) return false;
    sessionStorage.setItem(AUTO_OPENED_KEY, "1");
    return true;
  } catch {
    return false;
  }
}
