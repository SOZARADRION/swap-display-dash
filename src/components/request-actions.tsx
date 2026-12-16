import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import type { MonitorRequest } from "@/hooks/use-monitor-requests";
import type { Enums } from "@/integrations/supabase/types";
import { supabase } from "@/integrations/supabase/client";

type Action = "assume_request" | "leave_request" | "complete_request";

type RequestActionsProps = {
  request: MonitorRequest;
  userId: string;
  role: Enums<"app_role">;
  /** Nome da coluna de concluídos: "Concluído" nas trocas, "Entregue" nos aluguéis. */
  doneLabel: string;
  onChanged: () => void;
};

// Códigos definidos na migration dos técnicos.
function errorMessage(code: string | undefined) {
  switch (code) {
    case "TN002":
      return "Este pedido já foi concluído.";
    case "TN003":
      return "Você não está mais neste pedido.";
    case "P0002":
      return "Este pedido não existe mais.";
    case "42501":
      return "Você não tem permissão para fazer isso neste pedido.";
    default:
      return "Não foi possível atualizar o pedido. Tente de novo.";
  }
}

/** Assumir, desistir e concluir: aparecem no monitor comum, nunca no Modo TV. */
export function RequestActions({
  request,
  userId,
  role,
  doneLabel,
  onChanged,
}: RequestActionsProps) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  if (request.status === "concluido") return null;

  const isMine = request.assignees.some((assignee) => assignee.userId === userId);
  const canComplete = request.status === "em_andamento" && (isMine || role === "admin");

  const run = async (action: Action, success: string) => {
    setBusy(true);
    const { error } = await supabase.rpc(action, { target_request: request.id });
    setBusy(false);
    if (error?.code === "TN001") {
      toast.error("Cadastre seu nome antes de assumir um pedido.", {
        action: { label: "Minha conta", onClick: () => void navigate({ to: "/minha-conta" }) },
      });
      return;
    }
    if (error) {
      toast.error(errorMessage(error.code));
    } else {
      toast.success(success);
    }
    // Também após erro: o pedido pode ter mudado nas mãos de outra pessoa.
    onChanged();
  };

  return (
    <div className="mt-3 flex flex-wrap gap-2">
      {!isMine && (
        <Button
          size="sm"
          disabled={busy}
          onClick={() => void run("assume_request", "Pedido assumido")}
        >
          {request.assignees.length > 0 ? "Assumir também" : "Assumir"}
        </Button>
      )}
      {isMine && (
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => void run("leave_request", "Você saiu do pedido")}
        >
          Desistir
        </Button>
      )}
      {canComplete && (
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => setConfirmOpen(true)}>
          Marcar como {doneLabel.toLowerCase()}
        </Button>
      )}
      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Marcar como {doneLabel.toLowerCase()}?</AlertDialogTitle>
            <AlertDialogDescription>
              {request.equipment} · {request.client_name} · contrato #{request.contract_number}.
              Depois disso, só um admin consegue reabrir o pedido.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={() =>
                void run("complete_request", `Pedido marcado como ${doneLabel.toLowerCase()}`)
              }
            >
              Confirmar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
