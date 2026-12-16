import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { AppUpdateSettings } from "@/components/app-updater";
import { SignOutButton } from "@/components/sign-out-button";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/_authenticated/minha-conta")({
  head: () => ({ meta: [{ title: "Minha conta — Swap Display Dash" }] }),
  beforeLoad: ({ context }) => ({ hasEmailProvider: context.hasEmailProvider }),
  component: MinhaContaRoute,
});

function MinhaContaRoute() {
  const { hasEmailProvider } = Route.useRouteContext();
  return (
    <main className="min-h-screen bg-muted/30 p-4">
      <div className="mx-auto max-w-xl space-y-4">
        <div className="flex items-center justify-between">
          <Button asChild variant="ghost">
            <Link to="/">← Voltar ao monitor</Link>
          </Button>
          <SignOutButton />
        </div>
        <DisplayNameCard />
        <Card>
          <CardHeader>
            <CardTitle>{hasEmailProvider ? "Senha e aplicativo" : "Aplicativo"}</CardTitle>
            {hasEmailProvider && <CardDescription>Altere a senha da sua conta.</CardDescription>}
          </CardHeader>
          <CardContent>
            {hasEmailProvider && <ChangePasswordForm />}
            <div className={hasEmailProvider ? "mt-6 border-t pt-4" : undefined}>
              <AppUpdateSettings />
            </div>
          </CardContent>
        </Card>
      </div>
    </main>
  );
}

/** Nome mostrado nos pedidos que a pessoa assume, no monitor e na TV. */
function DisplayNameCard() {
  const [name, setName] = useState("");
  const [savedName, setSavedName] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    void (async () => {
      const { data: auth } = await supabase.auth.getUser();
      const user = auth.user;
      if (!user) return;
      const { data } = await supabase
        .from("user_profiles")
        .select("display_name")
        .eq("user_id", user.id)
        .maybeSingle();
      if (!active) return;
      // Sem nome cadastrado: sugere o nome da conta Google, se houver.
      const metadata = user.user_metadata ?? {};
      const suggestion =
        typeof metadata.full_name === "string"
          ? metadata.full_name
          : typeof metadata.name === "string"
            ? metadata.name
            : "";
      setSavedName(data?.display_name ?? null);
      setName(data?.display_name ?? suggestion);
      setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, []);

  const save = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const clean = name.trim().replace(/\s+/g, " ");
    if (clean.length < 2 || clean.length > 60) {
      toast.error("O nome deve ter entre 2 e 60 caracteres");
      return;
    }
    setSaving(true);
    const { error } = await supabase.rpc("set_display_name", { new_name: clean });
    setSaving(false);
    if (error) {
      toast.error("Não foi possível salvar o nome. Tente de novo.");
      return;
    }
    setSavedName(clean);
    setName(clean);
    toast.success("Nome salvo");
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Minha conta</CardTitle>
        <CardDescription>
          Seu nome aparece nos pedidos que você assumir, no monitor e na TV.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={(event) => void save(event)} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="display-name">Seu nome</Label>
            <Input
              id="display-name"
              autoComplete="name"
              maxLength={60}
              required
              disabled={loading}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
            {!loading && savedName === null && (
              <p className="text-sm text-amber-600">
                Cadastre seu nome para poder assumir pedidos.
              </p>
            )}
          </div>
          <Button type="submit" disabled={loading || saving || name.trim() === savedName}>
            {saving ? "Salvando..." : "Salvar nome"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function ChangePasswordForm() {
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [saving, setSaving] = useState(false);

  const changePassword = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (newPassword.length < 8) {
      toast.error("A senha deve ter pelo menos 8 caracteres");
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error("As senhas não coincidem");
      return;
    }

    setSaving(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw error;
      setNewPassword("");
      setConfirmPassword("");
      toast.success("Senha alterada com sucesso");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível alterar a senha");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={(event) => void changePassword(event)} className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="new-password">Nova senha</Label>
        <Input
          id="new-password"
          type="password"
          autoComplete="new-password"
          minLength={8}
          required
          value={newPassword}
          onChange={(event) => setNewPassword(event.target.value)}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="confirm-password">Confirmar senha</Label>
        <Input
          id="confirm-password"
          type="password"
          autoComplete="new-password"
          minLength={8}
          required
          value={confirmPassword}
          onChange={(event) => setConfirmPassword(event.target.value)}
        />
      </div>
      <Button type="submit" disabled={saving}>
        {saving ? "Salvando..." : "Alterar senha"}
      </Button>
    </form>
  );
}
