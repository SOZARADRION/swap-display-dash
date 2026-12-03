import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState, type ComponentType } from "react";
import { AlertTriangle, Building2, User, Volume2, VolumeX } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SignOutButton } from "@/components/sign-out-button";
import { useAppAccess } from "@/hooks/use-app-access";
import { supabase } from "@/integrations/supabase/client";
import type { Enums, Tables } from "@/integrations/supabase/types";

type MonitorRequest = Pick<
  Tables<"equipment_requests">,
  | "id"
  | "client_name"
  | "client_type"
  | "contract_manager"
  | "contract_number"
  | "equipment"
  | "status"
  | "created_at"
>;

export type MonitorColumn = {
  key: Enums<"request_status">;
  label: string;
  icon: ComponentType<{ className?: string }>;
  color: string;
};

type RequestMonitorProps = {
  requestType: Enums<"request_kind">;
  title: string;
  channelName: string;
  columns: readonly MonitorColumn[];
  beepNotes: readonly number[];
  otherMonitor: { to: "/" | "/alugueis"; label: string };
};

// Atualização periódica como reserva, caso algum evento do tempo real se perca.
const REFRESH_INTERVAL_MS = 60_000;
const RETRY_DELAY_MS = 15_000;

function playBeep(notes: readonly number[]) {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    notes.forEach((freq, i) => {
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      oscillator.type = "sine";
      oscillator.frequency.value = freq;
      const start = now + i * 0.12;
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(0.25, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.35);
      oscillator.connect(gain).connect(ctx.destination);
      oscillator.start(start);
      oscillator.stop(start + 0.4);
    });
    setTimeout(() => void ctx.close(), 900);
  } catch (error) {
    console.warn("Audio failed", error);
  }
}

function formatTime(date: Date) {
  return date.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

export function RequestMonitor({
  requestType,
  title,
  channelName,
  columns,
  beepNotes,
  otherMonitor,
}: RequestMonitorProps) {
  const access = useAppAccess();
  // null: nenhuma leitura concluída ainda. Assim uma falha não vira "Sem pedidos".
  const [requests, setRequests] = useState<MonitorRequest[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [realtimeConnected, setRealtimeConnected] = useState(true);
  const [soundOn, setSoundOn] = useState(true);
  const soundOnRef = useRef(soundOn);
  const beepNotesRef = useRef(beepNotes);

  useEffect(() => {
    soundOnRef.current = soundOn;
  }, [soundOn]);

  const canRead =
    access.isAuthenticated &&
    !access.isLoading &&
    access.role !== null &&
    !access.isPendingApproval;

  useEffect(() => {
    if (!canRead) {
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
          "id, client_name, client_type, contract_manager, contract_number, equipment, status, created_at",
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
  }, [canRead, access.userId, requestType, channelName]);

  const toggleSound = () => {
    const next = !soundOn;
    setSoundOn(next);
    if (next) playBeep(beepNotes);
  };

  const renderBody = () => {
    if (access.isLoading) {
      return (
        <p className="py-10 text-center text-sm text-muted-foreground">Verificando sessão...</p>
      );
    }
    if (!access.isAuthenticated) {
      return (
        <section className="flex min-h-[50vh] flex-col items-center justify-center gap-4 text-center">
          <p className="text-muted-foreground">Entre para ver os pedidos</p>
          <Button asChild>
            <Link to="/auth">Entrar</Link>
          </Button>
        </section>
      );
    }
    if (access.accessError && access.role === null) {
      return (
        <section className="flex min-h-[50vh] flex-col items-center justify-center gap-2 text-center">
          <AlertTriangle className="h-8 w-8 text-amber-500" />
          <p className="font-medium">Não foi possível verificar seu acesso.</p>
          <p className="text-sm text-muted-foreground">Tentando novamente automaticamente...</p>
        </section>
      );
    }
    if (access.isPendingApproval) {
      return (
        <section className="flex min-h-[50vh] flex-col items-center justify-center gap-4 text-center">
          <p className="text-muted-foreground">Sua conta está aguardando aprovação.</p>
        </section>
      );
    }
    if (requests === null) {
      return loadError ? (
        <section className="flex min-h-[50vh] flex-col items-center justify-center gap-2 text-center">
          <AlertTriangle className="h-8 w-8 text-destructive" />
          <p className="font-medium">Não foi possível carregar os pedidos.</p>
          <p className="text-sm text-muted-foreground">Tentando novamente automaticamente...</p>
        </section>
      ) : (
        <p className="py-10 text-center text-sm text-muted-foreground">Carregando pedidos...</p>
      );
    }

    return (
      <>
        {loadError && (
          <div
            role="alert"
            className="mb-4 flex items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm"
          >
            <AlertTriangle className="h-4 w-4 shrink-0 text-destructive" />
            <span>
              Sem conexão com o servidor. Os pedidos abaixo podem estar desatualizados
              {lastUpdated ? ` (última atualização às ${formatTime(lastUpdated)})` : ""}. Tentando
              novamente...
            </span>
          </div>
        )}
        <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
          {columns.map((column) => {
            const items = requests.filter((request) => request.status === column.key);
            const Icon = column.icon;
            return (
              <section
                key={column.key}
                className="flex min-h-[70vh] flex-col rounded-xl bg-muted/40 p-4"
              >
                <div className="mb-4 flex items-center gap-2">
                  <Icon className={`h-5 w-5 ${column.color}`} />
                  <h2 className="text-lg font-semibold">{column.label}</h2>
                  <Badge variant="secondary" className="ml-auto">
                    {items.length}
                  </Badge>
                </div>
                <div className="flex flex-col gap-3 overflow-y-auto">
                  {items.length === 0 && (
                    <div className="py-10 text-center text-sm text-muted-foreground">
                      Sem pedidos
                    </div>
                  )}
                  {items.map((request) => (
                    <article key={request.id} className="rounded-lg border bg-card p-4 shadow-sm">
                      <div className="mb-2 flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2 font-semibold">
                          {request.client_type === "PJ" ? (
                            <Building2 className="h-4 w-4" />
                          ) : (
                            <User className="h-4 w-4" />
                          )}
                          {request.client_name}
                        </div>
                        <Badge variant="outline">{request.client_type}</Badge>
                      </div>
                      <div className="space-y-1 text-sm">
                        <div>
                          <span className="text-muted-foreground">Equipamento: </span>
                          {request.equipment}
                        </div>
                        <div>
                          <span className="text-muted-foreground">Contrato: </span>#
                          {request.contract_number}
                        </div>
                        <div>
                          <span className="text-muted-foreground">Gerente: </span>
                          {request.contract_manager}
                        </div>
                      </div>
                      <div className="mt-3 text-xs text-muted-foreground">
                        {new Date(request.created_at).toLocaleString("pt-BR")}
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      </>
    );
  };

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b bg-card">
        <div className="mx-auto flex max-w-[1800px] flex-wrap items-center justify-between gap-4 px-6 py-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
            <p className="text-sm text-muted-foreground">
              Monitor em tempo real
              {canRead && !realtimeConnected && !loadError && " · reconectando..."}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="ghost"
              size="icon"
              onClick={toggleSound}
              title={soundOn ? "Som ligado" : "Som desligado"}
            >
              {soundOn ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
            </Button>
            <Button asChild variant="ghost">
              <Link to={otherMonitor.to}>{otherMonitor.label}</Link>
            </Button>
            {access.isAuthenticated && access.role === "admin" ? (
              <>
                <Button asChild variant="outline">
                  <Link to="/novo">Novo pedido</Link>
                </Button>
                <Button asChild variant="ghost">
                  <Link to="/gerenciar">Gerenciar</Link>
                </Button>
                <Button asChild variant="ghost">
                  <Link to="/historico">Histórico</Link>
                </Button>
              </>
            ) : !access.isAuthenticated && !access.isLoading ? (
              <Button asChild>
                <Link to="/auth">Entrar</Link>
              </Button>
            ) : null}
            {access.isAuthenticated && access.hasEmailProvider && (
              <Button asChild variant="ghost">
                <Link to="/minha-conta">Minha conta</Link>
              </Button>
            )}
            {access.isAuthenticated && <SignOutButton />}
            {access.isOwner && (
              <Button asChild variant="ghost">
                <Link to="/usuarios">Usuários</Link>
              </Button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1800px] px-6 py-6">{renderBody()}</main>
    </div>
  );
}
