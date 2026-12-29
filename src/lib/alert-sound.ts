import { useSyncExternalStore } from "react";
import type { Enums } from "@/integrations/supabase/types";
import { loadTvSettings } from "@/lib/tv-settings";

/** Sons do PC: o de aluguel é mais grave, para diferenciar os avisos. */
export const BEEP_NOTES: Record<Enums<"request_kind">, readonly number[]> = {
  troca: [880, 1175],
  aluguel: [740, 988],
};

// Vale para todas as telas até fechar o app; ao abrir de novo, o som volta ligado.
let soundOn = true;
const listeners = new Set<() => void>();

export function setSoundOn(next: boolean) {
  soundOn = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function useSoundOn() {
  return useSyncExternalStore(
    subscribe,
    () => soundOn,
    () => true,
  );
}

export const isTvScreen = () => window.location.pathname === "/tv";

/** O Modo TV tem o próprio ajuste de som; as outras telas usam o botão do monitor. */
export const isAlertSoundOn = () => (isTvScreen() ? loadTvSettings().sound : soundOn);
