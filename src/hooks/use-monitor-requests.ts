import { useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { Enums, Tables } from "@/integrations/supabase/types";
import { playBeep } from "@/lib/beep";

export type MonitorRequest = Pick<
  Tables<"equipment_requests">,
  | "id"
  | "client_name"
  | "client_type"
  | "contract_manager"
  | "contract_number"
  | "equipment"
  | "status"
  | "created_at"
  | "updated_at"
>;

type MonitorRequestsOptions = {
  requestType: Enums<"request_kind">;
  channelName: string;
  /** Só lê quando o usuário está aprovado; senão a RLS devolveria uma lista vazia enganosa. */
  enabled: boolean;
  /** Recarrega e assina de novo quando o usuário muda. */
  userId: string | null;
  soundOn: boolean;
  beepNotes: readonly number[];
};

// Atualização periódica como reserva, caso algum evento do tempo real se perca.
const REFRESH_INTERVAL_MS = 60_000;
const RETRY_DELAY_MS = 15_000;

/**
 * Lê os pedidos de um tipo e os mantém atualizados: tempo real, nova leitura ao
 * reconectar, ao voltar a conexão ou o foco, a cada minuto e após falhas.
 */
export function useMonitorRequests({
  requestType,
  channelName,
  enabled,
  userId,
  soundOn,
  beepNotes,
}: MonitorRequestsOptions) {
  // null: nenhuma leitura concluída ainda. Assim uma falha não vira "Sem pedidos".
  const [requests, setRequests] = useState<MonitorRequest[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [realtimeConnected, setRealtimeConnected] = useState(true);
  const soundOnRef = useRef(soundOn);
  const beepNotesRef = useRef(beepNotes);

  useEffect(() => {
    soundOnRef.current = soundOn;
    beepNotesRef.current = beepNotes;
  }, [soundOn, beepNotes]);

  useEffect(() => {
    if (!enabled) {
      setRequests(null);
      setLoadError(null);
      setLastUpdated(null);
      return;
    }

    let active = true;
    let latestLoad = 0;
    let knownIds: Set<string> | null = null;
    let retryTimer: number | undefined;

    const load = async () => {
      const loadId = ++latestLoad;
      const { data, error } = await supabase
        .from("equipment_requests")
        .select(
          "id, client_name, client_type, contract_manager, contract_number, equipment, status, created_at, updated_at",
        )
        .eq("request_type", requestType)
        .order("created_at", { ascending: false });

      // Ignora respostas antigas que chegam depois de uma leitura mais nova.
      if (!active || loadId !== latestLoad) return;
      window.clearTimeout(retryTimer);

      if (error) {
        setLoadError(error.message);
        retryTimer = window.setTimeout(() => void load(), RETRY_DELAY_MS);
        return;
      }

      if (knownIds && soundOnRef.current && data.some((row) => !knownIds?.has(row.id))) {
        playBeep(beepNotesRef.current);
      }
      knownIds = new Set(data.map((row) => row.id));
      setRequests(data);
      setLoadError(null);
      setLastUpdated(new Date());
    };

    void load();

    const channel = supabase
      .channel(channelName)
      .on("postgres_changes", { event: "*", schema: "public", table: "equipment_requests" }, () => {
        void load();
      })
      .subscribe((status) => {
        if (!active) return;
        if (status === "SUBSCRIBED") {
          setRealtimeConnected(true);
          // Também dispara ao reconectar: recupera o que mudou durante a queda.
          void load();
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          setRealtimeConnected(false);
        }
      });

    const refreshTimer = window.setInterval(() => void load(), REFRESH_INTERVAL_MS);
    const reloadWhenOnline = () => void load();
    const reloadWhenVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    window.addEventListener("online", reloadWhenOnline);
    document.addEventListener("visibilitychange", reloadWhenVisible);

    return () => {
      active = false;
      window.clearTimeout(retryTimer);
      window.clearInterval(refreshTimer);
      window.removeEventListener("online", reloadWhenOnline);
      document.removeEventListener("visibilitychange", reloadWhenVisible);
      void supabase.removeChannel(channel);
    };
  }, [enabled, userId, requestType, channelName]);

  return { requests, loadError, lastUpdated, realtimeConnected };
}
