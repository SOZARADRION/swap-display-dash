import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { UserFacingError } from "@/lib/user-facing-error";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async () => {
    const { data, error } = await supabase.auth.getUser();

    // Falha de rede ou do servidor: a sessão pode estar válida. Mandar para /auth
    // criava um loop, porque /auth ainda encontra a sessão local.
    if (error && isAuthRetryableFetchError(error)) {
      throw new UserFacingError(
        "Não foi possível verificar sua sessão. Confira a conexão e tente de novo.",
      );
    }
    if (error || !data.user) {
      // Sessão inválida (expirada, revogada ou usuário excluído): limpa a cópia local.
      await supabase.auth.signOut({ scope: "local" });
      throw redirect({ to: "/auth" });
    }

    const [roleResult, ownerResult] = await Promise.all([
      supabase.from("user_roles").select("role").eq("user_id", data.user.id).maybeSingle(),
      supabase.from("app_owners").select("user_id").eq("user_id", data.user.id).maybeSingle(),
    ]);
    // Sem isso, uma falha momentânea fazia um admin ver "Acesso restrito".
    if (roleResult.error || ownerResult.error) {
      throw new UserFacingError("Não foi possível verificar suas permissões. Tente de novo.");
    }

    return {
      user: data.user,
      role: roleResult.data?.role ?? null,
      isOwner: ownerResult.data !== null,
      hasEmailProvider: Array.isArray(data.user.app_metadata?.providers)
        ? data.user.app_metadata.providers.includes("email")
        : data.user.app_metadata?.provider === "email",
    };
  },
  component: () => <Outlet />,
});
