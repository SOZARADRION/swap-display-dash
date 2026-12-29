import { supabase } from "@/integrations/supabase/client";

declare global {
  interface Window {
    /** Só existe no app Android (PushBridge.kt). */
    AndroidPush?: { register(): void; unregister(): void };
  }
}

/** Liga os avisos com o app fechado neste celular. Devolve false se não foi possível. */
export async function registerPush(): Promise<boolean> {
  const bridge = window.AndroidPush;
  if (!bridge) return false;
  const deviceId = await new Promise<string | null>((resolve) => {
    window.addEventListener(
      "push-id",
      (event) => resolve((event as CustomEvent<string | null>).detail),
      { once: true },
    );
    bridge.register();
  });
  if (!deviceId) return false;
  const { error } = await supabase.rpc("register_push_device", { device_id: deviceId });
  if (error) console.warn("Push registration failed", error);
  return !error;
}

/** Desliga os avisos neste celular; o servidor descarta o registro no próximo envio. */
export function unregisterPush() {
  window.AndroidPush?.unregister();
}
