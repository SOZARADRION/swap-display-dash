import { useEffect } from "react";
import { toast } from "sonner";
import { useAppAccess } from "@/hooks/use-app-access";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { BEEP_NOTES, isAlertSoundOn, isTvScreen } from "@/lib/alert-sound";
import { playBeep } from "@/lib/beep";
import { afterRowFilter, fetchAllPages, PAGE_SIZE } from "@/lib/fetch-all-pages";
import { notifyPhone, prepareNotifications } from "@/lib/notify";
import { registerPush, unregisterPush } from "@/lib/push";

type OpenRequest = Pick<
  Tables<"equipment_requests">,
  "id" | "created_at" | "status" | "request_type" | "equipment" | "client_name"
>;

// Reserva, caso algum evento do tempo real se perca.
const REFRESH_INTERVAL_MS = 60_000;

async function announce(rows: OpenRequest[]) {
  const soundOn = isAlertSoundOn();
  const notes: number[] = [];
  for (const kind of ["troca", "aluguel"] as const) {
    const items = rows.filter((row) => row.request_type === kind);
    if (items.length === 0) continue;
    const title =
      items.length === 1 ? `Novo pedido de ${kind}` : `${items.length} novos pedidos de ${kind}`;
    const body = items.map((row) => `${row.equipment} — ${row.client_name}`).join(", ");
    if (soundOn && (await notifyPhone(title, body))) continue;
    // A TV fica à vista de todos e pode estar configurada para esconder os clientes.
    toast.info(title, { description: isTvScreen() ? undefined : body });
    notes.push(...BEEP_NOTES[kind]);
  }
  if (soundOn && notes.length > 0) playBeep(notes);
}

/** Avisa de pedidos novos em qualquer tela com o app aberto e liga o Firebase para o resto. */
export function NewRequestAlerts() {
  const { isLoading, isAuthenticated, userId, role } = useAppAccess();
  const canRead = role !== null;

  // Vale para qualquer saída da conta: sem login, este celular deixa de receber avisos.
  useEffect(() => {
    if (!isLoading && !isAuthenticated) unregisterPush();
  }, [isLoading, isAuthenticated]);

  useEffect(() => {
    if (!canRead || !userId) return;

    let active = true;
    let latestLoad = 0;
    let knownIds: Set<string> | null = null;
    let pushOn = false;
    // Com o app escondido, quem avisa é o Firebase; a primeira leitura da volta não repete.
    let coveredByPush = document.hidden;

    const setUpPush = async () => {
      if (!pushOn && (await prepareNotifications())) pushOn = await registerPush();
    };

    const load = async () => {
      const loadId = ++latestLoad;
      const { data, error } = await fetchAllPages<OpenRequest>((after) => {
        let query = supabase
          .from("equipment_requests")
          .select("id, created_at, status, request_type, equipment, client_name", {
            count: "exact",
          })
          .in("status", ["pendente", "em_andamento"]);
        if (after) query = query.or(afterRowFilter("created_at", "asc", after));
        return query
          .order("created_at", { ascending: true })
          .order("id", { ascending: true })
          .limit(PAGE_SIZE);
      });
      // Falhou ou chegou atrasada: a próxima leitura compara com a última que deu certo.
      if (!active || loadId !== latestLoad || error || !data) return;

      // Quem desiste devolve o pedido para pendente; como já era conhecido, não avisa.
      const known = knownIds;
      knownIds = new Set(data.map((row) => row.id));
      const alreadyNotified = pushOn && coveredByPush;
      if (!document.hidden) coveredByPush = false;
      if (!known || alreadyNotified) return;
      const newRows = data.filter((row) => row.status === "pendente" && !known.has(row.id));
      if (newRows.length > 0) void announce(newRows);
    };

    void setUpPush();
    void load();

    const channel = supabase
      .channel("new_request_alerts")
      .on("postgres_changes", { event: "*", schema: "public", table: "equipment_requests" }, () => {
        void load();
      })
      .subscribe((status) => {
        // Também dispara ao reconectar: recupera o que chegou durante a queda.
        if (active && status === "SUBSCRIBED") void load();
      });

    const refreshTimer = window.setInterval(() => void load(), REFRESH_INTERVAL_MS);
    const handleOnline = () => {
      void setUpPush();
      void load();
    };
    const handleVisibility = () => {
      if (document.hidden) coveredByPush = true;
      void load();
    };
    window.addEventListener("online", handleOnline);
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      active = false;
      window.clearInterval(refreshTimer);
      window.removeEventListener("online", handleOnline);
      document.removeEventListener("visibilitychange", handleVisibility);
      void supabase.removeChannel(channel);
    };
  }, [canRead, userId]);

  return null;
}
