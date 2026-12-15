import { useEffect, useRef, useState } from "react";
import type { PostgrestError } from "@supabase/supabase-js";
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

/**
 * Concluídos lidos pelo monitor comum: só os mais recentes. A lista cresce para
 * sempre, e os pedidos em aberto não podem disputar espaço com ela.
 */
export const RECENT_CONCLUDED_LIMIT = 200;

type MonitorRequestsOptions = {
  requestType: Enums<"request_kind">;
  channelName: string;
  /** Só lê quando o usuário está aprovado; senão a RLS devolveria uma lista vazia enganosa. */
  enabled: boolean;
  /** Recarrega e assina de novo quando o usuário muda. */
  userId: string | null;
  soundOn: boolean;
  beepNotes: readonly number[];
  /**
   * "recentes": os últimos concluídos (monitor comum).
   * "hoje": todos os concluídos desde a meia-noite (Modo TV).
   */
  concluded?: "recentes" | "hoje";
};

const COLUMNS =
  "id, client_name, client_type, contract_manager, contract_number, equipment, status, created_at, updated_at";
const PAGE_SIZE = 500;
// Atualização periódica como reserva, caso algum evento do tempo real se perca.
const REFRESH_INTERVAL_MS = 60_000;
const RETRY_DELAY_MS = 15_000;

type PageResult = {
  data: MonitorRequest[] | null;
  error: PostgrestError | null;
  count: number | null;
};

/**
 * Lê todas as páginas de uma consulta. Usa a contagem total, e não o tamanho da
 * página, para saber quando parar: o servidor pode limitar cada página a menos
 * linhas do que o pedido.
 */
async function fetchAllPages(
  fetchPage: (from: number, to: number) => PromiseLike<PageResult>,
): Promise<{ data: MonitorRequest[] | null; error: PostgrestError | null }> {
  const rows: MonitorRequest[] = [];
  for (;;) {
    const { data, error, count } = await fetchPage(rows.length, rows.length + PAGE_SIZE - 1);
    if (error) return { data: null, error };
    const page = data ?? [];
    rows.push(...page);
    if (page.length === 0 || count === null || rows.length >= count)
      return { data: rows, error: null };
  }
}

function startOfToday() {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return today.toISOString();
}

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
  concluded = "recentes",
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
    let knownOpenIds: Set<string> | null = null;
    let retryTimer: number | undefined;

    const loadOpen = () =>
      fetchAllPages((from, to) =>
        supabase
          .from("equipment_requests")
          .select(COLUMNS, { count: "exact" })
          .eq("request_type", requestType)
          .in("status", ["pendente", "em_andamento"])
          .order("created_at", { ascending: true })
          .order("id", { ascending: true })
          .range(from, to),
      );

    const loadConcluded = () => {
      if (concluded === "hoje") {
        return fetchAllPages((from, to) =>
          supabase
            .from("equipment_requests")
            .select(COLUMNS, { count: "exact" })
            .eq("request_type", requestType)
            .eq("status", "concluido")
            .gte("updated_at", startOfToday())
            .order("updated_at", { ascending: false })
            .order("id", { ascending: true })
            .range(from, to),
        );
      }
      return supabase
        .from("equipment_requests")
        .select(COLUMNS)
        .eq("request_type", requestType)
        .eq("status", "concluido")
        .order("updated_at", { ascending: false })
        .order("id", { ascending: true })
        .limit(RECENT_CONCLUDED_LIMIT);
    };

    const load = async () => {
      const loadId = ++latestLoad;
      const [open, done] = await Promise.all([loadOpen(), loadConcluded()]);

      // Ignora respostas antigas que chegam depois de uma leitura mais nova.
      if (!active || loadId !== latestLoad) return;
      window.clearTimeout(retryTimer);

      const error = open.error ?? done.error;
      if (error || !open.data || !done.data) {
        setLoadError(error?.message ?? "Falha ao carregar os pedidos");
        retryTimer = window.setTimeout(() => void load(), RETRY_DELAY_MS);
        return;
      }

      // Pedido novo sempre nasce em aberto: comparar só os abertos evita tocar
      // o som quando um concluído antigo entra na janela dos mais recentes.
      if (
        knownOpenIds &&
        soundOnRef.current &&
        open.data.some((row) => row.status === "pendente" && !knownOpenIds?.has(row.id))
      ) {
        playBeep(beepNotesRef.current);
      }
      knownOpenIds = new Set(open.data.map((row) => row.id));

      const rows = [...open.data, ...done.data].sort((a, b) =>
        b.created_at.localeCompare(a.created_at),
      );
      setRequests(rows);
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
  }, [enabled, userId, requestType, channelName, concluded]);

  return { requests, loadError, lastUpdated, realtimeConnected };
}
