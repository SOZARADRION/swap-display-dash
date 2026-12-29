import { Link } from "@tanstack/react-router";
import type { ComponentType } from "react";
import { AlertTriangle, Building2, Menu, Monitor, User, Volume2, VolumeX } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { RequestActions } from "@/components/request-actions";
import { SignOutButton } from "@/components/sign-out-button";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { useAppAccess } from "@/hooks/use-app-access";
import { RECENT_CONCLUDED_LIMIT, useMonitorRequests } from "@/hooks/use-monitor-requests";
import type { Enums } from "@/integrations/supabase/types";
import { BEEP_NOTES, setSoundOn, useSoundOn } from "@/lib/alert-sound";
import { playBeep } from "@/lib/beep";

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
  otherMonitor: { to: "/" | "/alugueis"; label: string };
};

function formatTime(date: Date) {
  return date.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

export function RequestMonitor({
  requestType,
  title,
  channelName,
  columns,
  otherMonitor,
}: RequestMonitorProps) {
  const access = useAppAccess();
  const soundOn = useSoundOn();

  const canRead =
    access.isAuthenticated &&
    !access.isLoading &&
    access.role !== null &&
    !access.isPendingApproval;

  const { requests, loadError, lastUpdated, realtimeConnected, reload } = useMonitorRequests({
    requestType,
    channelName,
    enabled: canRead,
    userId: access.userId,
  });

  const doneLabel = columns.find((column) => column.key === "concluido")?.label ?? "Concluído";

  const toggleSound = () => {
    const next = !soundOn;
    setSoundOn(next);
    if (next) playBeep(BEEP_NOTES[requestType]);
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
          <p className="text-sm text-muted-foreground">
            Esta tela confere sozinha a cada 30 segundos.
          </p>
          <Button variant="outline" onClick={access.recheck}>
            Verificar agora
          </Button>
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
                {column.key === "concluido" && items.length >= RECENT_CONCLUDED_LIMIT && (
                  <p className="-mt-2 mb-3 text-xs text-muted-foreground">
                    Mostrando os {RECENT_CONCLUDED_LIMIT} mais recentes.
                  </p>
                )}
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
                      {request.assignees.length > 0 && (
                        <div className="mt-2 text-sm">
                          <span className="text-muted-foreground">Com: </span>
                          {request.assignees.map((assignee) => assignee.name).join(", ")}
                        </div>
                      )}
                      <div className="mt-3 text-xs text-muted-foreground">
                        {new Date(request.created_at).toLocaleString("pt-BR")}
                      </div>
                      {access.userId && access.role && (
                        <RequestActions
                          request={request}
                          userId={access.userId}
                          role={access.role}
                          doneLabel={doneLabel}
                          onChanged={reload}
                        />
                      )}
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

  const menuItems = (
    <>
      <Button asChild variant="ghost">
        <Link to={otherMonitor.to}>{otherMonitor.label}</Link>
      </Button>
      {canRead && (
        <Button asChild variant="ghost">
          <Link to="/tv">
            <Monitor className="mr-2 h-4 w-4" />
            Modo TV
          </Link>
        </Button>
      )}
      {access.isAuthenticated && access.role === "admin" && (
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
      )}
      {access.isAuthenticated && (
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
    </>
  );

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b bg-card">
        <div className="mx-auto flex max-w-[1800px] items-center justify-between gap-4 px-6 py-4 md:flex-wrap">
          <div>
            <h1 className="text-xl font-bold tracking-tight md:text-2xl">{title}</h1>
            <p className="text-sm text-muted-foreground">
              Monitor em tempo real
              {canRead && !realtimeConnected && !loadError && " · reconectando..."}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2 md:shrink md:flex-wrap">
            <Button
              variant="ghost"
              size="icon"
              onClick={toggleSound}
              title={soundOn ? "Som ligado" : "Som desligado"}
            >
              {soundOn ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
            </Button>
            {!access.isAuthenticated && !access.isLoading && (
              <Button asChild className="hidden md:inline-flex">
                <Link to="/auth">Entrar</Link>
              </Button>
            )}
            <div className="hidden flex-wrap items-center gap-2 md:flex">{menuItems}</div>
            <Sheet>
              <SheetTrigger asChild>
                <Button variant="ghost" size="icon" className="md:hidden" aria-label="Abrir menu">
                  <Menu className="h-5 w-5" />
                </Button>
              </SheetTrigger>
              <SheetContent aria-describedby={undefined} className="overflow-y-auto">
                <SheetTitle>Menu</SheetTitle>
                <nav className="mt-4 flex flex-col gap-2 [&>*]:h-11 [&>*]:justify-start">
                  {menuItems}
                </nav>
              </SheetContent>
            </Sheet>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1800px] px-6 py-6">{renderBody()}</main>
    </div>
  );
}
