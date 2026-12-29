import {
  createChannel,
  Importance,
  isPermissionGranted,
  removeChannel,
  requestPermission,
  sendNotification,
} from "@tauri-apps/plugin-notification";
import { isMobileApp } from "@/lib/platform";

// O Android não deixa mudar som e vibração de um canal já criado: para mudar, troque o id.
const CHANNEL_ID = "pedidos-som-alto";
const OLD_CHANNEL_ID = "pedidos";

let setup: Promise<boolean> | null = null;

async function setupNotifications() {
  try {
    if (!(await isPermissionGranted()) && (await requestPermission()) !== "granted") return false;
    await createChannel({
      id: CHANNEL_ID,
      name: "Pedidos novos",
      importance: Importance.High,
      vibration: true,
      // Arquivo em src-tauri/gen/android/app/src/main/res/raw.
      sound: "pedido_novo",
    });
    await removeChannel(OLD_CHANNEL_ID);
    return true;
  } catch (error) {
    console.warn("Notifications unavailable", error);
    return false;
  }
}

/** Pede a permissão uma vez por abertura do app. Devolve false fora do celular ou se for negada. */
export function prepareNotifications(): Promise<boolean> {
  if (!isMobileApp()) return Promise.resolve(false);
  setup ??= setupNotifications();
  return setup;
}

/** Notificação do celular, com o som próprio do app e vibração. Devolve false se não foi possível. */
export async function notifyPhone(title: string, body: string): Promise<boolean> {
  if (!(await prepareNotifications())) return false;
  try {
    sendNotification({ channelId: CHANNEL_ID, title, body });
    return true;
  } catch (error) {
    console.warn("Notification failed", error);
    return false;
  }
}
