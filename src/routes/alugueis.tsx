import { createFileRoute } from "@tanstack/react-router";
import { CheckCircle2, Clock, Truck } from "lucide-react";
import { RequestMonitor, type MonitorColumn } from "@/components/request-monitor";

export const Route = createFileRoute("/alugueis")({
  head: () => ({
    meta: [
      { title: "Monitor de Envio de Equipamentos para Aluguel" },
      {
        name: "description",
        content: "Acompanhe em tempo real os pedidos de envio de equipamentos para aluguel.",
      },
      { property: "og:title", content: "Monitor de Aluguéis" },
      {
        property: "og:description",
        content: "Kanban em tempo real dos envios de equipamentos para aluguel.",
      },
    ],
  }),
  component: MonitorAlugueis,
});

const COLUMNS: readonly MonitorColumn[] = [
  { key: "pendente", label: "Pendente", icon: Clock, color: "text-amber-500" },
  { key: "em_andamento", label: "Em separação", icon: Truck, color: "text-blue-500" },
  { key: "concluido", label: "Entregue", icon: CheckCircle2, color: "text-emerald-500" },
];

// Tom mais grave que o das trocas, para diferenciar os avisos.
const BEEP_NOTES = [740, 988] as const;

function MonitorAlugueis() {
  return (
    <RequestMonitor
      requestType="aluguel"
      title="Envio de Equipamentos para Aluguel"
      channelName="equipment_requests_alugueis_monitor"
      columns={COLUMNS}
      beepNotes={BEEP_NOTES}
      otherMonitor={{ to: "/", label: "Trocas" }}
    />
  );
}
