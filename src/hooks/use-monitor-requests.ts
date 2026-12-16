import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { Enums, Tables } from "@/integrations/supabase/types";
import { playBeep } from "@/lib/beep";
import { afterRowFilter, fetchAllPages, PAGE_SIZE } from "@/lib/fetch-all-pages";

/** Quem assumiu o pedido, com o nome cadastrado em Minha conta. */
export type Assignee = { userId: string; name: string; assignedAt: string };

type RequestColumns = Pick<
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

type RawRequest = RequestColumns & {
  request_assignments: {
    user_id: string;
    assigned_at: string;
    user_profiles: { display_name: string } | null;
  }[];
};

export type MonitorRequest = RequestColumns & {
  /** Em ordem de chegada: o primeiro é quem assumiu primeiro. */
  assignees: Assignee[];
};

function toMonitorRequest({ request_assignments, ...request }: RawRequest): MonitorRequest {
  const assignees = request_assignments
    .map((assignment) => ({
      userId: assignment.user_id,
      name: assignment.user_profiles?.display_name ?? "Sem nome",
      assignedAt: assignment.assigned_at,
    }))
    .sort((a, b) => a.assignedAt.localeCompare(b.assignedAt));
  return { ...request, assignees };
}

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
  "id, client_name, client_type, contract_manager, contract_number, equipment, status, created_at, updated_at, request_assignments(user_id, assigned_at, user_profiles(display_name))";
// Atualização periódica como reserva, caso algum evento do tempo real se perca.
const REFRESH_INTERVAL_MS = 60_000;
const RETRY_DELAY_MS = 15_000;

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
  const reloadRef = useRef<() => void>(() => undefined);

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
      fetchAllPages<RawRequest>((after) => {
        let query = supabase
          .from("equipment_requests")
          .select(COLUMNS, { count: "exact" })
          .eq("request_type", requestType)
          .in("status", ["pendente", "em_andamento"]);
        if (after) query = query.or(afterRowFilter("created_at", "asc", after));
        return query
          .order("created_at", { ascending: true })
          .order("id", { ascending: true })
          .limit(PAGE_SIZE);
      });

    const loadConcluded = () => {
      if (concluded === "hoje") {
        const since = startOfToday();
        return fetchAllPages<RawRequest>((after) => {
          let query = supabase
            .from("equipment_requests")
            .select(COLUMNS, { count: "exact" })
            .eq("request_type", requestType)
            .eq("status", "concluido")
            .gte("updated_at", since);
          if (after) query = query.or(afterRowFilter("updated_at", "desc", after));
          return query
            .order("updated_at", { ascending: false })
            .order("id", { ascending: true })
            .limit(PAGE_SIZE);
        });
      }
      return supabase
        .from("equipment_requests")
        .select(COLUMNS)
        .eq("request_type", requestType)
        .eq("status", "concluido")
        .order("updated_at", { ascending: false })
        .order("id", { ascending: true })
        .limit(RECENT_CONCLUDED_LIMIT)
        .overrideTypes<RawRequest[], { merge: false }>();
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

      const rows = [...open.data, ...done.data]
        .map(toMonitorRequest)
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
      setRequests(rows);
      setLoadError(null);
      setLastUpdated(new Date());
    };

    void load();
    reloadRef.current = () => void load();

    const channel = supabase
      .channel(channelName)
      .on("postgres_changes", { event: "*", schema: "public", table: "equipment_requests" }, () => {
        void load();
      })
      // Alguém assumiu ou desistiu: os nomes nos cards mudam.
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "request_assignments" },
        () => {
          void load();
        },
      )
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
      reloadRef.current = () => undefined;
      window.clearTimeout(retryTimer);
      window.clearInterval(refreshTimer);
      window.removeEventListener("online", reloadWhenOnline);
      document.removeEventListener("visibilitychange", reloadWhenVisible);
      void supabase.removeChannel(channel);
    };
  }, [enabled, userId, requestType, channelName, concluded]);

  /** Lê de novo na hora, por exemplo logo depois de assumir um pedido. */
  const reload = useCallback(() => reloadRef.current(), []);

  return { requests, loadError, lastUpdated, realtimeConnected, reload };
}
