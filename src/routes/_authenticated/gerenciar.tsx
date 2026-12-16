import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { afterRowFilter, fetchAllPages, PAGE_SIZE } from "@/lib/fetch-all-pages";
import { AccessRestricted } from "@/components/access-restricted";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { Trash2 } from "lucide-react";

type Request = {
  id: string;
  client_name: string;
  client_type: "PF" | "PJ";
  contract_manager: string;
  contract_number: string;
  equipment: string;
  status: "pendente" | "em_andamento" | "concluido";
  request_type: "troca" | "aluguel";
  created_at: string;
  request_assignments: { assigned_at: string; user_profiles: { display_name: string } | null }[];
};

export const Route = createFileRoute("/_authenticated/gerenciar")({
  head: () => ({ meta: [{ title: "Gerenciar Pedidos" }] }),
  beforeLoad: ({ context }) => ({ isAdmin: context.role === "admin" }),
  component: GerenciarRoute,
});

function GerenciarRoute() {
  const { isAdmin } = Route.useRouteContext();
  return isAdmin ? <Gerenciar /> : <AccessRestricted message="Acesso restrito a administradores e gerentes." />;
}

function Gerenciar() {
  const navigate = useNavigate();
  // null: lista ainda não carregada. Uma falha não apaga a lista já exibida.
  const [items, setItems] = useState<Request[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const latestLoad = useRef(0);

  // Lê em páginas: em uma consulta só, o limite de linhas da API esconderia os
  // pedidos mais antigos sem aviso.
  const load = async () => {
    const loadId = ++latestLoad.current;
    const { data, error } = await fetchAllPages<Request>((after) => {
      let query = supabase.from("equipment_requests").select("*, request_assignments(assigned_at, user_profiles(display_name))", { count: "exact" });
      if (after) query = query.or(afterRowFilter("created_at", "desc", after));
      return query
        .order("created_at", { ascending: false })
        .order("id", { ascending: true })
        .limit(PAGE_SIZE)
        .returns<Request[]>();
    });
    // Várias leituras podem estar em andamento: só a mais recente vale.
    if (loadId !== latestLoad.current) return;
    if (error || !data) {
      setLoadError(true);
      return;
    }
    setItems(data as Request[]);
    setLoadError(false);
  };

  useEffect(() => {
    load();
    const channel = supabase
      .channel("equipment_requests_manage")
      .on("postgres_changes", { event: "*", schema: "public", table: "equipment_requests" }, () => load())
      .on("postgres_changes", { event: "*", schema: "public", table: "request_assignments" }, () => load())
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, []);

  // Sem erro não significa que algo mudou: se outra pessoa excluiu o pedido, ou
  // se a permissão foi retirada, a operação afeta zero linhas. Por isso cada
  // operação pede de volta as linhas afetadas e a lista é sempre recarregada.
  const updateStatus = async (id: string, status: Request["status"]) => {
    const { data, error } = await supabase
      .from("equipment_requests")
      .update({ status })
      .eq("id", id)
      .select("id");
    if (error) toast.error(`Não foi possível atualizar o status: ${error.message}`);
    else if (data.length === 0)
      toast.error("O pedido não foi alterado: ele não existe mais ou você não tem permissão.");
    else toast.success("Status atualizado");
    void load();
  };

  const remove = async (id: string) => {
    if (!confirm("Excluir este pedido?")) return;
    const { data, error } = await supabase
      .from("equipment_requests")
      .delete()
      .eq("id", id)
      .select("id");
    if (error) toast.error(`Não foi possível excluir o pedido: ${error.message}`);
    else if (data.length === 0)
      toast.error("O pedido não foi excluído: ele já não existe ou você não tem permissão.");
    else toast.success("Pedido excluído");
    void load();
  };

  const handleSignOut = async () => {
    await supabase.auth.signOut({ scope: "local" });
    navigate({ to: "/" });
  };

  return (
    <div className="min-h-screen bg-muted/30 p-4">
      <div className="mx-auto max-w-5xl">
        <div className="flex justify-between items-center mb-4">
          <div className="flex gap-2 flex-wrap">
            <Button asChild variant="ghost"><Link to="/">← Monitor</Link></Button>
            <Button asChild variant="ghost"><Link to="/historico">Histórico</Link></Button>
            <Button asChild><Link to="/novo">+ Novo</Link></Button>
          </div>
          <Button variant="ghost" onClick={handleSignOut}>Sair</Button>
        </div>
        <h1 className="text-2xl font-bold mb-4">Gerenciar pedidos</h1>
        <div className="space-y-3">
          {loadError && (
            <div
              role="alert"
              className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm"
            >
              <span>
                {items === null
                  ? "Não foi possível carregar os pedidos."
                  : "Não foi possível atualizar a lista. Ela pode estar desatualizada."}
              </span>
              <Button size="sm" variant="outline" onClick={() => void load()}>
                Tentar de novo
              </Button>
            </div>
          )}
          {items === null && !loadError && <p className="text-muted-foreground">Carregando...</p>}
          {items?.length === 0 && <p className="text-muted-foreground">Nenhum pedido registrado.</p>}
          {items?.map((r) => (
            <Card key={r.id} className="p-4 flex flex-col md:flex-row md:items-center gap-4">
              <div className="flex-1">
                <div className="flex items-center gap-2 font-semibold flex-wrap">
                  {r.client_name}
                  <Badge variant="outline">{r.client_type}</Badge>
                  <Badge variant={r.request_type === "aluguel" ? "default" : "secondary"}>
                    {r.request_type === "aluguel" ? "Aluguel" : "Troca"}
                  </Badge>
                </div>
                <div className="text-sm text-muted-foreground">
                  {r.equipment} • Contrato #{r.contract_number} • {r.contract_manager}
                </div>
                {r.request_assignments.length > 0 && (
                  <div className="text-sm mt-1">
                    <span className="text-muted-foreground">Com: </span>
                    {[...r.request_assignments]
                      .sort((a, b) => a.assigned_at.localeCompare(b.assigned_at))
                      .map((a) => a.user_profiles?.display_name ?? "Sem nome")
                      .join(", ")}
                  </div>
                )}
                <div className="text-xs text-muted-foreground mt-1">
                  {new Date(r.created_at).toLocaleString("pt-BR")}
                </div>
              </div>
              <Select value={r.status} onValueChange={(v) => updateStatus(r.id, v as Request["status"])}>
                <SelectTrigger className="w-[180px]"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="pendente">Pendente</SelectItem>
                  <SelectItem value="em_andamento">Em andamento</SelectItem>
                  <SelectItem value="concluido">Concluído</SelectItem>
                </SelectContent>
              </Select>
              <Button variant="ghost" size="icon" onClick={() => remove(r.id)}>
                <Trash2 className="h-4 w-4" />
              </Button>
            </Card>
          ))}
        </div>
      </div>
    </div>
  );
}
