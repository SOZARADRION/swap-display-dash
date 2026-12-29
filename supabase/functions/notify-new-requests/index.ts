// Envia pelo Firebase os pedidos novos que estão na fila push_queue.
// Pública de propósito (verify_jwt = false): não recebe dados, e cada pedido sai
// da fila uma vez só, então uma chamada de fora não cria nem repete avisos.
import { createClient } from "npm:@supabase/supabase-js@2";
import { JWT } from "npm:google-auth-library@10";

// Igual ao CHANNEL_ID de src/lib/notify.ts.
const CHANNEL_ID = "pedidos-som-alto";

type Pending = { requests: { kind: string; equipment: string }[]; devices: string[] };

const secretKeys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  secretKeys.default ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } },
);

Deno.serve(async () => {
  // Antes de esvaziar a fila: sem a chave, os pedidos continuam nela.
  const account = JSON.parse(Deno.env.get("FIREBASE_SERVICE_ACCOUNT")!);
  const google = new JWT({
    email: account.client_email,
    key: account.private_key,
    scopes: ["https://www.googleapis.com/auth/firebase.messaging"],
  });
  const { access_token } = await google.authorize();

  const { data, error } = await supabase.rpc("take_pending_pushes");
  if (error) throw error;
  const { requests, devices } = data as Pending;

  const notifications = ["troca", "aluguel"].flatMap((kind) => {
    const items = requests.filter((request) => request.kind === kind);
    if (items.length === 0) return [];
    const title =
      items.length === 1 ? `Novo pedido de ${kind}` : `${items.length} novos pedidos de ${kind}`;
    return [{ title, body: items.map((item) => item.equipment).join(", ") }];
  });

  const send = async (fid: string, notification: { title: string; body: string }) => {
    const response = await fetch(
      `https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${access_token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          message: {
            fid,
            notification,
            android: {
              priority: "HIGH",
              ttl: "43200s",
              notification: { channel_id: CHANNEL_ID },
            },
          },
        }),
      },
    );
    if (response.ok) return;
    const detail = await response.text();
    // App desinstalado ou conta que saiu: o registro não vale mais.
    if (response.status === 404 && detail.includes("UNREGISTERED")) {
      await supabase.from("push_devices").delete().eq("id", fid);
    } else {
      console.error("FCM", response.status, detail);
    }
  };

  await Promise.allSettled(
    devices.flatMap((fid) => notifications.map((notification) => send(fid, notification))),
  );
  return new Response(null, { status: 204 });
});
