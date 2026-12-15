import { useCallback, useEffect, useRef, useState } from "react";
import type { User } from "@supabase/supabase-js";
import type { Enums } from "@/integrations/supabase/types";
import { supabase } from "@/integrations/supabase/client";

type AppAccess = {
  isLoading: boolean;
  isAuthenticated: boolean;
  userId: string | null;
  role: Enums<"app_role"> | null;
  isPendingApproval: boolean;
  isOwner: boolean;
  hasEmailProvider: boolean;
  /** A leitura do papel falhou (rede ou servidor); uma nova tentativa já está agendada. */
  accessError: boolean;
};

const initialAccess: AppAccess = {
  isLoading: true,
  isAuthenticated: false,
  userId: null,
  role: null,
  isPendingApproval: false,
  isOwner: false,
  hasEmailProvider: false,
  accessError: false,
};

const RETRY_DELAY_MS = 15_000;
// Conta pendente: confere de novo sozinha, para a aprovação aparecer sem recarregar.
const PENDING_RECHECK_MS = 30_000;

function hasEmailProvider(user: User | null): boolean {
  const providers = user?.app_metadata?.providers;
  return Array.isArray(providers)
    ? providers.includes("email")
    : user?.app_metadata?.provider === "email";
}

export function useAppAccess() {
  const [access, setAccess] = useState(initialAccess);
  const recheckRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    let active = true;
    let requestId = 0;
    let loadedUserId: string | null | undefined;
    let currentUser: User | null = null;
    let retryTimer: number | undefined;

    const loadAccess = async (user: User | null, force = false) => {
      const userId = user?.id ?? null;
      currentUser = user;
      // O Supabase repete SIGNED_IN ao voltar o foco para a janela. Esse evento não
      // recarrega a mesma conta; a nova consulta do papel vem do recheck abaixo,
      // que mantém a tela atual enquanto consulta e por isso não pisca.
      if (!force && userId === loadedUserId) return;
      loadedUserId = userId;
      const currentRequestId = ++requestId;
      window.clearTimeout(retryTimer);

      if (!userId) {
        if (active) setAccess({ ...initialAccess, isLoading: false });
        return;
      }

      if (active) {
        setAccess((previous) =>
          previous.userId === userId
            ? previous
            : { ...initialAccess, isAuthenticated: true, userId },
        );
      }

      const [roleResult, ownerResult] = await Promise.all([
        supabase.from("user_roles").select("role").eq("user_id", userId).maybeSingle(),
        supabase.from("app_owners").select("user_id").eq("user_id", userId).maybeSingle(),
      ]);

      if (!active || currentRequestId !== requestId) return;

      if (roleResult.error || ownerResult.error) {
        setAccess((previous) => ({ ...previous, isLoading: false, accessError: true }));
        retryTimer = window.setTimeout(() => void loadAccess(user, true), RETRY_DELAY_MS);
        return;
      }

      setAccess({
        isLoading: false,
        isAuthenticated: true,
        userId,
        role: roleResult.data?.role ?? null,
        isPendingApproval: roleResult.data === null,
        isOwner: ownerResult.data !== null,
        hasEmailProvider: hasEmailProvider(user),
        accessError: false,
      });

      if (roleResult.data === null) {
        retryTimer = window.setTimeout(() => void loadAccess(user, true), PENDING_RECHECK_MS);
      }
    };

    // Confere o papel de novo sem trocar a tela: a mesma conta mantém o estado
    // atual até a resposta chegar. Pega aprovações e mudanças de papel feitas
    // por outra pessoa.
    const recheck = () => {
      if (active && currentUser) void loadAccess(currentUser, true);
    };
    recheckRef.current = recheck;
    const recheckWhenVisible = () => {
      if (document.visibilityState === "visible") recheck();
    };
    document.addEventListener("visibilitychange", recheckWhenVisible);
    window.addEventListener("focus", recheck);

    void supabase.auth.getSession().then(({ data }) => {
      void loadAccess(data.session?.user ?? null);
    });

    const { data: subscription } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "TOKEN_REFRESHED") return;
      setTimeout(() => {
        void loadAccess(session?.user ?? null, event === "USER_UPDATED");
      }, 0);
    });

    return () => {
      active = false;
      requestId += 1;
      window.clearTimeout(retryTimer);
      document.removeEventListener("visibilitychange", recheckWhenVisible);
      window.removeEventListener("focus", recheck);
      recheckRef.current = () => undefined;
      subscription.subscription.unsubscribe();
    };
  }, []);

  const recheck = useCallback(() => recheckRef.current(), []);
  return { ...access, recheck };
}
