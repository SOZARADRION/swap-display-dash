import { createFileRoute, Link } from "@tanstack/react-router";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useCallback, useEffect, useRef, useState, type ComponentType } from "react";
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Clock,
  LogOut,
  Maximize,
  Settings,
  Truck,
  User,
  Wrench,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useAppAccess } from "@/hooks/use-app-access";
import { useMonitorRequests, type MonitorRequest } from "@/hooks/use-monitor-requests";
import type { Enums } from "@/integrations/supabase/types";
import {
  defaultTvSettings,
  loadTvSettings,
  saveTvSettings,
  type TvBoard,
  type TvSettings,
} from "@/lib/tv-settings";

export const Route = createFileRoute("/tv")({
  head: () => ({ meta: [{ title: "Modo TV — Pedidos de Equipamentos" }] }),
  component: ModoTv,
});

type RequestKind = Enums<"request_kind">;
type Status = Enums<"request_status">;

const BOARDS: Record<
  RequestKind,
  {
    title: string;
    beepNotes: readonly number[];
    channelName: string;
    columns: Record<Status, { label: string; icon: ComponentType<{ className?: string }> }>;
  }
> = {
  troca: {
    title: "Trocas",
    beepNotes: [880, 1175],
    channelName: "equipment_requests_tv_trocas",
    columns: {
      pendente: { label: "Pendente", icon: Clock },
      em_andamento: { label: "Em andamento", icon: Wrench },
      concluido: { label: "Concluído hoje", icon: CheckCircle2 },
    },
  },
  aluguel: {
    title: "Aluguéis",
    beepNotes: [740, 988],
    channelName: "equipment_requests_tv_alugueis",
    columns: {
      pendente: { label: "Pendente", icon: Clock },
      em_andamento: { label: "Em separação", icon: Truck },
      concluido: { label: "Entregue hoje", icon: CheckCircle2 },
    },
  },
};

const COLUMN_STYLE: Record<Status, string> = {
  pendente: "text-amber-500",
  em_andamento: "text-blue-500",
  concluido: "text-emerald-500",
};

// Altura fixa dos cards: permite calcular quantos cabem na tela sem rolagem.
const CARD_HEIGHT = 128;
const CARD_GAP = 12;
const IDLE_MS = 3_000;

function formatTime(date: Date) {
  return date.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

function formatElapsed(fromIso: string, now: number) {
  const minutes = Math.max(0, Math.floor((now - new Date(fromIso).getTime()) / 60_000));
  if (minutes < 1) return "agora";
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `há ${hours} h ${String(minutes % 60).padStart(2, "0")} min`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "há 1 dia" : `há ${days} dias`;
}

/** Nomes de quem assumiu, abreviados para caber no card: "Ana, Bruno +1". */
function formatAssignees(request: MonitorRequest) {
  const names = request.assignees.map((assignee) => assignee.name.split(" ")[0]);
  return names.length > 2
    ? `${names.slice(0, 2).join(", ")} +${names.length - 2}`
    : names.join(", ");
}

function isSameLocalDay(iso: string, now: number) {
  return new Date(iso).toDateString() === new Date(now).toDateString();
}

/** Separa os pedidos nas três colunas da TV, já na ordem de prioridade. */
function splitColumns(requests: MonitorRequest[], now: number) {
  const byCreatedAsc = (a: MonitorRequest, b: MonitorRequest) =>
    a.created_at.localeCompare(b.created_at);
  return {
    // O mais antigo primeiro: é o que está esperando há mais tempo.
    pendente: requests.filter((r) => r.status === "pendente").sort(byCreatedAsc),
    em_andamento: requests.filter((r) => r.status === "em_andamento").sort(byCreatedAsc),
    // Só os do dia, mais recentes primeiro. updated_at registra a última alteração.
    concluido: requests
      .filter((r) => r.status === "concluido" && isSameLocalDay(r.updated_at, now))
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at)),
  };
}

function useNow(intervalMs: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs]);
  return now;
}

/** Mantém a tela ligada enquanto o Modo TV está aberto, quando o sistema permite. */
function useWakeLock() {
  useEffect(() => {
    if (!("wakeLock" in navigator)) return;
    let sentinel: WakeLockSentinel | null = null;
    let active = true;
    const request = async () => {
      try {
        sentinel = await navigator.wakeLock.request("screen");
      } catch {
        // Sem permissão ou sem suporte: as configurações de energia do PC valem.
      }
    };
    const onVisible = () => {
      if (active && document.visibilityState === "visible") void request();
    };
    void request();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", onVisible);
      void sentinel?.release().catch(() => undefined);
    };
  }, []);
}

/** Esconde os controles e o cursor depois de alguns segundos sem mexer o mouse. */
function useIdle(timeoutMs: number) {
  const [idle, setIdle] = useState(true);
  useEffect(() => {
    let timer: number | undefined;
    const wake = () => {
      setIdle(false);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setIdle(true), timeoutMs);
    };
    window.addEventListener("mousemove", wake);
    window.addEventListener("keydown", wake);
    window.addEventListener("touchstart", wake);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("mousemove", wake);
      window.removeEventListener("keydown", wake);
      window.removeEventListener("touchstart", wake);
    };
  }, [timeoutMs]);
  return idle;
}

async function toggleFullscreen() {
  if (isTauri()) {
    const appWindow = getCurrentWindow();
    await appWindow.setFullscreen(!(await appWindow.isFullscreen()));
    return;
  }
  if (document.fullscreenElement) await document.exitFullscreen();
  else await document.documentElement.requestFullscreen();
}

function ModoTv() {
  const access = useAppAccess();
  const [settings, setSettings] = useState<TvSettings>(defaultTvSettings);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [rotation, setRotation] = useState(0);
  const now = useNow(30_000);
  const idle = useIdle(IDLE_MS);
  useWakeLock();

  useEffect(() => {
    setSettings(loadTvSettings());
  }, []);

  const updateSettings = useCallback((patch: Partial<TvSettings>) => {
    setSettings((previous) => {
      const next = { ...previous, ...patch };
      saveTvSettings(next);
      return next;
    });
  }, []);

  const canRead =
    access.isAuthenticated &&
    !access.isLoading &&
    access.role !== null &&
    !access.isPendingApproval;

  const trocas = useMonitorRequests({
    requestType: "troca",
    channelName: BOARDS.troca.channelName,
    enabled: canRead,
    userId: access.userId,
    soundOn: settings.sound,
    beepNotes: BOARDS.troca.beepNotes,
    concluded: "hoje",
  });
  const alugueis = useMonitorRequests({
    requestType: "aluguel",
    channelName: BOARDS.aluguel.channelName,
    enabled: canRead,
    userId: access.userId,
    soundOn: settings.sound,
    beepNotes: BOARDS.aluguel.beepNotes,
    concluded: "hoje",
  });

  useEffect(() => {
    if (settings.board !== "alternar") return;
    const timer = window.setInterval(
      () => setRotation((value) => value + 1),
      settings.intervalSeconds * 1000,
    );
    return () => window.clearInterval(timer);
  }, [settings.board, settings.intervalSeconds]);

  // Tela cheia no app desktop; ao sair do Modo TV, a janela volta ao normal.
  useEffect(() => {
    if (!settings.fullscreen || !isTauri()) return;
    const appWindow = getCurrentWindow();
    void appWindow.setFullscreen(true).catch(() => undefined);
    return () => {
      void appWindow.setFullscreen(false).catch(() => undefined);
    };
  }, [settings.fullscreen]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "F11") {
        event.preventDefault();
        void toggleFullscreen().catch(() => undefined);
      } else if (event.key === "Escape" && isTauri()) {
        void getCurrentWindow()
          .setFullscreen(false)
          .catch(() => undefined);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const boardKey: RequestKind =
    settings.board === "alternar" ? (rotation % 2 === 0 ? "troca" : "aluguel") : settings.board;
  const board = BOARDS[boardKey];
  const data = boardKey === "troca" ? trocas : alugueis;
  const anyError = trocas.loadError ?? alugueis.loadError;
  const lastUpdated = data.lastUpdated;

  const renderBody = () => {
    if (access.isLoading) return <TvMessage>Verificando sessão...</TvMessage>;
    if (!access.isAuthenticated) {
      return (
        <TvMessage>
          Entre com a conta da TV para ver os pedidos.
          <Button asChild size="lg" className="mt-6 text-lg">
            <Link to="/auth">Entrar</Link>
          </Button>
        </TvMessage>
      );
    }
    if (access.accessError && access.role === null) {
      return (
        <TvMessage icon={<AlertTriangle className="h-12 w-12 text-amber-500" />}>
          Não foi possível verificar o acesso. Tentando novamente...
        </TvMessage>
      );
    }
    if (access.isPendingApproval) {
      // A tela confere sozinha a cada 30 s: na TV ninguém clica em nada.
      return <TvMessage>Esta conta está aguardando aprovação.</TvMessage>;
    }
    if (data.requests === null) {
      return data.loadError ? (
        <TvMessage icon={<AlertTriangle className="h-12 w-12 text-destructive" />}>
          Não foi possível carregar os pedidos. Tentando novamente...
        </TvMessage>
      ) : (
        <TvMessage>Carregando pedidos...</TvMessage>
      );
    }

    const columns = splitColumns(data.requests, now);
    return (
      <div className="grid min-h-0 flex-1 grid-cols-3 gap-6">
        {(["pendente", "em_andamento", "concluido"] as const).map((status) => (
          <TvColumn
            key={status}
            label={board.columns[status].label}
            icon={board.columns[status].icon}
            colorClass={COLUMN_STYLE[status]}
            items={columns[status]}
            renderMeta={(request) =>
              status === "concluido"
                ? `às ${formatTime(new Date(request.updated_at))}${request.assignees.length > 0 ? ` · ${formatAssignees(request)}` : ""}`
                : status === "pendente"
                  ? `aguardando ${formatElapsed(request.created_at, now)}`
                  : request.assignees.length > 0
                    ? // Conta do primeiro técnico que assumiu.
                      `${formatAssignees(request)} · ${formatElapsed(request.assignees[0].assignedAt, now)}`
                    : `iniciado ${formatElapsed(request.updated_at, now)}`
            }
            showClientNames={settings.showClientNames}
          />
        ))}
      </div>
    );
  };

  return (
    <div
      className={`flex h-screen flex-col gap-5 overflow-hidden bg-background p-6 ${idle ? "cursor-none" : ""}`}
    >
      <header className="flex items-center justify-between gap-6">
        <div className="flex items-center gap-4">
          <h1 className="text-4xl font-bold tracking-tight">{board.title}</h1>
          {settings.board === "alternar" && (
            <div className="flex gap-2" aria-label="Quadros em alternância">
              {(["troca", "aluguel"] as const).map((key) => (
                <span
                  key={key}
                  className={`h-3 w-3 rounded-full ${key === boardKey ? "bg-foreground" : "bg-muted-foreground/30"}`}
                />
              ))}
            </div>
          )}
        </div>
        <div className="text-right">
          <div className="text-4xl font-semibold tabular-nums">{formatTime(new Date(now))}</div>
          <div className="text-lg text-muted-foreground">
            {lastUpdated ? `Atualizado às ${formatTime(lastUpdated)}` : " "}
          </div>
        </div>
      </header>

      {anyError && data.requests !== null && (
        <div
          role="alert"
          className="flex items-center gap-3 rounded-xl border-2 border-destructive bg-destructive/10 px-5 py-3 text-xl"
        >
          <AlertTriangle className="h-7 w-7 shrink-0 text-destructive" />
          Sem conexão com o servidor. Os pedidos podem estar desatualizados. Tentando novamente...
        </div>
      )}

      {renderBody()}

      <div
        className={`fixed bottom-4 right-4 flex gap-2 transition-opacity ${idle && !settingsOpen ? "pointer-events-none opacity-0" : "opacity-100"}`}
      >
        <Button variant="secondary" onClick={() => void toggleFullscreen().catch(() => undefined)}>
          <Maximize className="mr-2 h-4 w-4" />
          Tela cheia
        </Button>
        <Button variant="secondary" onClick={() => setSettingsOpen(true)}>
          <Settings className="mr-2 h-4 w-4" />
          Ajustes
        </Button>
        <Button asChild variant="secondary">
          <Link to="/">
            <LogOut className="mr-2 h-4 w-4" />
            Sair do Modo TV
          </Link>
        </Button>
      </div>

      <TvSettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        settings={settings}
        onChange={updateSettings}
      />
    </div>
  );
}

function TvMessage({ children, icon }: { children: React.ReactNode; icon?: React.ReactNode }) {
  return (
    <section className="flex flex-1 flex-col items-center justify-center gap-4 text-center text-3xl text-muted-foreground">
      {icon}
      {children}
    </section>
  );
}

function TvColumn({
  label,
  icon: Icon,
  colorClass,
  items,
  renderMeta,
  showClientNames,
}: {
  label: string;
  icon: ComponentType<{ className?: string }>;
  colorClass: string;
  items: MonitorRequest[];
  renderMeta: (request: MonitorRequest) => string;
  showClientNames: boolean;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const [capacity, setCapacity] = useState(4);

  useEffect(() => {
    const element = listRef.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      const fits = Math.floor((element.clientHeight + CARD_GAP) / (CARD_HEIGHT + CARD_GAP));
      setCapacity(Math.max(1, fits));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Sem rolagem na TV: o que não cabe vira um resumo "+N pedidos".
  const overflow = items.length > capacity;
  const visible = overflow ? items.slice(0, capacity - 1) : items;

  return (
    <section className="flex min-h-0 flex-col rounded-2xl bg-muted/40 p-4">
      <div className="mb-4 flex items-center gap-3">
        <Icon className={`h-8 w-8 ${colorClass}`} />
        <h2 className="text-2xl font-semibold">{label}</h2>
        <span className="ml-auto rounded-full bg-background px-4 py-1 text-2xl font-bold tabular-nums">
          {items.length}
        </span>
      </div>
      <div
        ref={listRef}
        className="flex min-h-0 flex-1 flex-col overflow-hidden"
        style={{ gap: CARD_GAP }}
      >
        {items.length === 0 && (
          <div className="py-10 text-center text-2xl text-muted-foreground">Nenhum</div>
        )}
        {visible.map((request) => (
          <article
            key={request.id}
            className="flex shrink-0 flex-col justify-between overflow-hidden rounded-xl border bg-card px-5 py-3 shadow-sm"
            style={{ height: CARD_HEIGHT }}
          >
            <div className="truncate text-2xl font-semibold">{request.equipment}</div>
            <div className="flex items-center gap-2 truncate text-xl text-muted-foreground">
              {request.client_type === "PJ" ? (
                <Building2 className="h-5 w-5 shrink-0" />
              ) : (
                <User className="h-5 w-5 shrink-0" />
              )}
              <span className="truncate">
                {showClientNames ? request.client_name : request.client_type}
              </span>
              <span className="shrink-0">· #{request.contract_number}</span>
            </div>
            <div className="truncate text-lg text-muted-foreground">{renderMeta(request)}</div>
          </article>
        ))}
        {overflow && (
          <div
            className="flex shrink-0 items-center justify-center rounded-xl border-2 border-dashed text-2xl font-semibold text-muted-foreground"
            style={{ height: CARD_HEIGHT }}
          >
            +{items.length - visible.length} pedidos
          </div>
        )}
      </div>
    </section>
  );
}

function TvSettingsDialog({
  open,
  onOpenChange,
  settings,
  onChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  settings: TvSettings;
  onChange: (patch: Partial<TvSettings>) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Ajustes do Modo TV</DialogTitle>
          <DialogDescription>Valem só para este computador.</DialogDescription>
        </DialogHeader>
        <div className="space-y-5">
          <div className="flex items-center justify-between gap-4">
            <Label htmlFor="tv-board">Quadro exibido</Label>
            <Select
              value={settings.board}
              onValueChange={(value) => onChange({ board: value as TvBoard })}
            >
              <SelectTrigger id="tv-board" className="w-[200px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="alternar">Alternar trocas e aluguéis</SelectItem>
                <SelectItem value="troca">Só trocas</SelectItem>
                <SelectItem value="aluguel">Só aluguéis</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {settings.board === "alternar" && (
            <div className="flex items-center justify-between gap-4">
              <Label htmlFor="tv-interval">Trocar de quadro a cada</Label>
              <Select
                value={String(settings.intervalSeconds)}
                onValueChange={(value) =>
                  onChange({ intervalSeconds: Number(value) as TvSettings["intervalSeconds"] })
                }
              >
                <SelectTrigger id="tv-interval" className="w-[200px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="15">15 segundos</SelectItem>
                  <SelectItem value="30">30 segundos</SelectItem>
                  <SelectItem value="60">1 minuto</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
          <SettingSwitch
            id="tv-names"
            label="Mostrar o nome do cliente"
            hint="Desligado, a TV mostra só PF ou PJ e o contrato."
            checked={settings.showClientNames}
            onCheckedChange={(checked) => onChange({ showClientNames: checked })}
          />
          <SettingSwitch
            id="tv-sound"
            label="Som a cada pedido novo"
            checked={settings.sound}
            onCheckedChange={(checked) => onChange({ sound: checked })}
          />
          <SettingSwitch
            id="tv-autoopen"
            label="Abrir no Modo TV ao iniciar o app"
            checked={settings.autoOpen}
            onCheckedChange={(checked) => onChange({ autoOpen: checked })}
          />
          <SettingSwitch
            id="tv-fullscreen"
            label="Tela cheia ao abrir o Modo TV"
            hint="No app instalado. Use F11 ou Esc para alternar."
            checked={settings.fullscreen}
            onCheckedChange={(checked) => onChange({ fullscreen: checked })}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}

function SettingSwitch({
  id,
  label,
  hint,
  checked,
  onCheckedChange,
}: {
  id: string;
  label: string;
  hint?: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div>
        <Label htmlFor={id}>{label}</Label>
        {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onCheckedChange} />
    </div>
  );
}
