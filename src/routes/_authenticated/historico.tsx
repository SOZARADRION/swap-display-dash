import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { AccessRestricted } from "@/components/access-restricted";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

type FieldChange = { de: unknown; para: unknown };

type AuditRow = {
  id: string;
  request_id: string;
  action: "create" | "status_change" | "edit" | "delete" | "assign" | "unassign";
  old_status: string | null;
  new_status: string | null;
  request_type: "troca" | "aluguel" | null;
  snapshot: { client_name?: string; equipment?: string; contract_number?: string } | null;
  changes: Record<string, FieldChange> | null;
  actor_id: string | null;
  actor_email: string | null;
  created_at: string;
};

const STATUS_LABEL: Record<string, string> = {
  pendente: "Pendente",
  em_andamento: "Em andamento",
  concluido: "Concluído",
};

const REQUEST_TYPE_LABEL: Record<string, string> = { troca: "Troca", aluguel: "Aluguel" };

const ACTION_BADGE: Record<
  AuditRow["action"],
  { label: string; variant: "default" | "secondary" | "outline" | "destructive" }
> = {
  create: { label: "Criação", variant: "default" },
  status_change: { label: "Status", variant: "secondary" },
  edit: { label: "Edição", variant: "outline" },
  delete: { label: "Exclusão", variant: "destructive" },
  assign: { label: "Assumiu", variant: "secondary" },
  unassign: { label: "Saiu", variant: "outline" },
};

const FIELD_LABEL: Record<string, string> = {
  client_name: "Cliente",
  client_type: "Tipo de cliente",
  contract_manager: "Gerente",
  contract_number: "Contrato",
  equipment: "Equipamento",
  request_type: "Tipo de pedido",
  tecnico: "Técnico",
};

const HISTORY_LIMIT = 500;
// Atualização periódica como reserva, caso o tempo real caia ou perca eventos.
const REFRESH_INTERVAL_MS = 60_000;

function formatTime(date: Date) {
  return date.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

function formatValue(field: string, value: unknown) {
  if (value === null || value === undefined || value === "") return "—";
  const text = String(value);
  if (field === "status") return STATUS_LABEL[text] ?? text;
  if (field === "request_type") return REQUEST_TYPE_LABEL[text] ?? text;
  return text;
}

export const Route = createFileRoute("/_authenticated/historico")({
  head: () => ({ meta: [{ title: "Histórico de Alterações" }] }),
  beforeLoad: ({ context }) => ({ isAdmin: context.role === "admin" }),
  component: HistoricoRoute,
});

function HistoricoRoute() {
  const { isAdmin } = Route.useRouteContext();
  return isAdmin ? (
    <Historico />
  ) : (
    <AccessRestricted message="Acesso restrito a administradores e gerentes." />
  );
}

function Historico() {
  const navigate = useNavigate();
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  // Começa como conectando: só passa a "em tempo real" quando o canal confirma.
  const [realtime, setRealtime] = useState<"conectando" | "conectado" | "indisponivel">(
    "conectando",
  );
  const latestLoad = useRef(0);

  const load = async () => {
    const loadId = ++latestLoad.current;
    const { data, error } = await supabase
      .from("equipment_request_audit")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(HISTORY_LIMIT);
    if (loadId !== latestLoad.current) return;
    setLoading(false);
    // Uma falha não apaga o histórico já exibido.
    if (error) {
      setLoadError(true);
      return;
    }
    setRows((data ?? []) as unknown as AuditRow[]);
    setLoadError(false);
    setLastUpdated(new Date());
  };

  useEffect(() => {
    let active = true;
    void load();
    const channel = supabase
      .channel("equipment_request_audit_feed")
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "equipment_request_audit" },
        () => void load(),
      )
      .subscribe((status) => {
        if (!active) return;
        if (status === "SUBSCRIBED") {
          setRealtime("conectado");
          // Também ao reconectar: recupera o que foi registrado durante a queda.
          void load();
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          setRealtime("indisponivel");
        }
      });

    // Reserva: sem tempo real, a tela ainda se atualiza sozinha.
    const refreshTimer = window.setInterval(() => void load(), REFRESH_INTERVAL_MS);
    const reloadWhenVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    const reloadWhenOnline = () => void load();
    document.addEventListener("visibilitychange", reloadWhenVisible);
    window.addEventListener("online", reloadWhenOnline);

    return () => {
      active = false;
      window.clearInterval(refreshTimer);
      document.removeEventListener("visibilitychange", reloadWhenVisible);
      window.removeEventListener("online", reloadWhenOnline);
      void supabase.removeChannel(channel);
    };
  }, []);

  const handleSignOut = async () => {
    await supabase.auth.signOut({ scope: "local" });
    navigate({ to: "/" });
  };

  const renderChanges = (r: AuditRow) => {
    if (r.action === "create") {
      return (
        <span className="text-muted-foreground">
          Pedido criado como {STATUS_LABEL[r.new_status ?? ""] ?? r.new_status ?? "—"}
        </span>
      );
    }
    if (r.action === "assign" || r.action === "unassign") {
      const change = r.changes?.tecnico;
      const name = formatValue("tecnico", r.action === "assign" ? change?.para : change?.de);
      return (
        <span>
          {r.action === "assign" ? "Assumido por " : "Saiu do pedido: "}
          <span className="font-medium">{name}</span>
        </span>
      );
    }
    if (r.action === "delete") {
      return <span className="text-muted-foreground">Pedido removido</span>;
    }
    const otherChanges = Object.entries(r.changes ?? {}).filter(([field]) => field !== "status");
    return (
      <div className="space-y-1">
        {r.action === "status_change" && (
          <span>
            <Badge variant="outline">{STATUS_LABEL[r.old_status ?? ""] ?? r.old_status}</Badge>
            <span className="mx-2">→</span>
            <Badge>{STATUS_LABEL[r.new_status ?? ""] ?? r.new_status}</Badge>
          </span>
        )}
        {otherChanges.map(([field, change]) => (
          <div key={field} className="text-xs">
            <span className="text-muted-foreground">{FIELD_LABEL[field] ?? field}: </span>
            <span className="line-through text-muted-foreground">
              {formatValue(field, change.de)}
            </span>
            <span className="mx-1">→</span>
            <span>{formatValue(field, change.para)}</span>
          </div>
        ))}
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-muted/30 p-4">
      <div className="mx-auto max-w-6xl">
        <div className="flex justify-between items-center mb-4">
          <div className="flex gap-2 flex-wrap">
            <Button asChild variant="ghost">
              <Link to="/">← Monitor</Link>
            </Button>
            <Button asChild variant="ghost">
              <Link to="/gerenciar">Gerenciar</Link>
            </Button>
            <Button asChild>
              <Link to="/novo">+ Novo</Link>
            </Button>
          </div>
          <Button variant="ghost" onClick={handleSignOut}>
            Sair
          </Button>
        </div>
        <h1 className="text-2xl font-bold mb-1">Histórico de alterações</h1>
        <p className="text-sm text-muted-foreground mb-1">
          Criações, mudanças de status, edições e exclusões de pedidos. Mostra os {HISTORY_LIMIT}{" "}
          registros mais recentes.
        </p>
        <p className="text-sm text-muted-foreground mb-4">
          {realtime === "conectado"
            ? "Atualizado em tempo real"
            : realtime === "conectando"
              ? "Conectando ao tempo real..."
              : "Tempo real indisponível: atualizando a cada minuto"}
          {lastUpdated && ` · última leitura às ${formatTime(lastUpdated)}`}
        </p>
        {realtime === "indisponivel" && !loadError && (
          <div
            role="status"
            className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm"
          >
            <span>
              Sem conexão em tempo real. Novos registros aparecem na próxima atualização automática,
              em até 1 minuto.
            </span>
            <Button size="sm" variant="outline" onClick={() => void load()}>
              Atualizar agora
            </Button>
          </div>
        )}
        {loadError && (
          <div
            role="alert"
            className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm"
          >
            <span>
              Não foi possível carregar o histórico. Os registros abaixo podem estar desatualizados.
            </span>
            <Button size="sm" variant="outline" onClick={() => void load()}>
              Tentar de novo
            </Button>
          </div>
        )}

        <Card className="p-0 overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Data/hora</TableHead>
                <TableHead>Ação</TableHead>
                <TableHead>Pedido</TableHead>
                <TableHead>Alteração</TableHead>
                <TableHead>Usuário</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading && (
                <TableRow>
                  <TableCell colSpan={5} className="text-center py-8 text-muted-foreground">
                    Carregando…
                  </TableCell>
                </TableRow>
              )}
              {!loading && !loadError && rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} className="text-center py-8 text-muted-foreground">
                    Nenhum registro ainda.
                  </TableCell>
                </TableRow>
              )}
              {rows.map((r) => {
                const action = ACTION_BADGE[r.action] ?? {
                  label: r.action,
                  variant: "outline" as const,
                };
                return (
                  <TableRow key={r.id}>
                    <TableCell className="whitespace-nowrap text-sm">
                      {new Date(r.created_at).toLocaleString("pt-BR")}
                    </TableCell>
                    <TableCell>
                      <Badge variant={action.variant}>{action.label}</Badge>
                    </TableCell>
                    <TableCell className="text-sm">
                      <div className="flex items-center gap-2 font-medium">
                        {r.snapshot?.client_name ?? "—"}
                        {r.request_type && (
                          <Badge variant="outline" className="font-normal">
                            {REQUEST_TYPE_LABEL[r.request_type]}
                          </Badge>
                        )}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {r.snapshot?.equipment}{" "}
                        {r.snapshot?.contract_number && `• #${r.snapshot.contract_number}`}
                      </div>
                    </TableCell>
                    <TableCell className="text-sm">{renderChanges(r)}</TableCell>
                    <TableCell className="text-sm">
                      {r.actor_email ?? <span className="text-muted-foreground">—</span>}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Card>
      </div>
    </div>
  );
}
