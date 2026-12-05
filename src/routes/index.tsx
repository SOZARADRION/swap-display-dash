import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { CheckCircle2, Clock, Wrench } from "lucide-react";
import { RequestMonitor, type MonitorColumn } from "@/components/request-monitor";
import { shouldAutoOpenTv } from "@/lib/tv-settings";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Monitor de Pedidos de Troca de Equipamentos" },
      {
        name: "description",
        content: "Acompanhe em tempo real os pedidos de troca de equipamentos da empresa.",
      },
      { property: "og:title", content: "Monitor de Pedidos de Troca" },
      {
        property: "og:description",
        content: "Kanban em tempo real dos pedidos de troca de equipamentos.",
      },
    ],
  }),
  component: MonitorTrocas,
});

const COLUMNS: readonly MonitorColumn[] = [
  { key: "pendente", label: "Pendente", icon: Clock, color: "text-amber-500" },
  { key: "em_andamento", label: "Em andamento", icon: Wrench, color: "text-blue-500" },
  { key: "concluido", label: "Concluído", icon: CheckCircle2, color: "text-emerald-500" },
];

// A5 e D6: "ding" dos pedidos de troca.
const BEEP_NOTES = [880, 1175] as const;

function MonitorTrocas() {
  const navigate = useNavigate();

  // O PC da TV pode abrir direto no Modo TV ao ligar (ajuste do próprio Modo TV).
  useEffect(() => {
    if (shouldAutoOpenTv()) void navigate({ to: "/tv", replace: true });
  }, [navigate]);

  return (
    <RequestMonitor
      requestType="troca"
      title="Pedidos de Troca de Equipamentos"
      channelName="equipment_requests_monitor"
      columns={COLUMNS}
      beepNotes={BEEP_NOTES}
      otherMonitor={{ to: "/alugueis", label: "Aluguéis" }}
    />
  );
}
