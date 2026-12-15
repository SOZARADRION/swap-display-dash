-- Auditoria completa dos pedidos, Histórico em tempo real e registro de
-- mudanças de acesso (aprovações, papéis e resets de senha).

-- 1) Pedidos: o que mudou em cada edição.
ALTER TABLE public.equipment_request_audit ADD COLUMN IF NOT EXISTS changes jsonb;

-- Registros antigos: o tipo do pedido estava no snapshot, mas a coluna nunca
-- foi preenchida.
UPDATE public.equipment_request_audit
SET request_type = (snapshot ->> 'request_type')::public.request_kind
WHERE request_type IS NULL
  AND snapshot ->> 'request_type' IN ('troca', 'aluguel');

-- Registra criação, mudança de status, edição de outros campos e exclusão.
-- Alterações só em updated_at ou created_by (por exemplo, quando uma conta é
-- excluída) não geram registro.
CREATE OR REPLACE FUNCTION public.log_equipment_request_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := auth.uid();
  uemail text;
  diff jsonb;
BEGIN
  BEGIN
    SELECT email INTO uemail FROM auth.users WHERE id = uid;
  EXCEPTION WHEN OTHERS THEN
    uemail := NULL;
  END;

  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.equipment_request_audit
      (request_id, action, old_status, new_status, snapshot, actor_id, actor_email, request_type)
    VALUES
      (NEW.id, 'create', NULL, NEW.status, to_jsonb(NEW), uid, uemail, NEW.request_type);
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    SELECT jsonb_object_agg(old_field.key, jsonb_build_object('de', old_field.value, 'para', new_field.value))
    INTO diff
    FROM jsonb_each(to_jsonb(OLD)) AS old_field
    JOIN jsonb_each(to_jsonb(NEW)) AS new_field ON new_field.key = old_field.key
    WHERE old_field.value IS DISTINCT FROM new_field.value
      AND old_field.key NOT IN ('updated_at', 'created_by');

    IF diff IS NULL THEN
      RETURN NEW;
    END IF;

    INSERT INTO public.equipment_request_audit
      (request_id, action, old_status, new_status, snapshot, actor_id, actor_email, request_type, changes)
    VALUES
      (NEW.id,
       CASE WHEN NEW.status IS DISTINCT FROM OLD.status THEN 'status_change' ELSE 'edit' END,
       OLD.status, NEW.status, to_jsonb(NEW), uid, uemail, NEW.request_type, diff);
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    INSERT INTO public.equipment_request_audit
      (request_id, action, old_status, new_status, snapshot, actor_id, actor_email, request_type)
    VALUES
      (OLD.id, 'delete', OLD.status, NULL, to_jsonb(OLD), uid, uemail, OLD.request_type);
    RETURN OLD;
  END IF;
  RETURN NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.log_equipment_request_change() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_audit_equipment_requests_insert ON public.equipment_requests;
CREATE TRIGGER trg_audit_equipment_requests_insert
AFTER INSERT ON public.equipment_requests
FOR EACH ROW EXECUTE FUNCTION public.log_equipment_request_change();

-- 2) Histórico em tempo real: a tela assina novos registros desta tabela.
-- A RLS continua valendo: só admins recebem os eventos.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'equipment_request_audit'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.equipment_request_audit;
  END IF;
END;
$$;

-- 3) Registro de mudanças de acesso. Só a dona lê; ninguém grava diretamente.
CREATE TABLE IF NOT EXISTS public.user_access_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  action text NOT NULL CHECK (action IN ('approval', 'role_change', 'password_reset')),
  -- Sem chave estrangeira: o registro fica mesmo se a conta for excluída.
  target_user uuid NOT NULL,
  target_email text,
  old_role public.app_role,
  new_role public.app_role,
  actor_id uuid,
  actor_email text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_user_access_audit_created
  ON public.user_access_audit (created_at DESC);

ALTER TABLE public.user_access_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.user_access_audit FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.user_access_audit TO authenticated;

DROP POLICY IF EXISTS "Owner can view access audit" ON public.user_access_audit;
CREATE POLICY "Owner can view access audit"
  ON public.user_access_audit FOR SELECT
  TO authenticated
  USING (EXISTS (SELECT 1 FROM public.app_owners WHERE user_id = auth.uid()));

-- 4) set_user_role: igual à versão anterior, mais o registro de acesso.
CREATE OR REPLACE FUNCTION public.set_user_role(
  target_user uuid,
  new_role public.app_role
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  previous_role public.app_role;
BEGIN
  IF auth.uid() IS NULL
    OR NOT public.has_role(auth.uid(), 'admin')
    OR NOT EXISTS (
      SELECT 1
      FROM public.app_owners
      WHERE user_id = auth.uid()
    )
  THEN
    RAISE EXCEPTION 'Only the app owner can change user roles'
      USING ERRCODE = '42501';
  END IF;

  IF target_user IS NULL OR new_role IS NULL THEN
    RAISE EXCEPTION 'A target user and role are required'
      USING ERRCODE = '22004';
  END IF;

  IF auth.uid() = target_user THEN
    RAISE EXCEPTION 'You cannot change your own role'
      USING ERRCODE = '42501';
  END IF;

  LOCK TABLE public.user_roles IN SHARE ROW EXCLUSIVE MODE;

  SELECT role
  INTO previous_role
  FROM public.user_roles
  WHERE user_id = target_user
  FOR UPDATE;

  IF NOT FOUND THEN
    IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = target_user) THEN
      RAISE EXCEPTION 'The target user does not exist'
        USING ERRCODE = 'P0002';
    END IF;

    INSERT INTO public.user_roles (user_id, role)
    VALUES (target_user, new_role);

    INSERT INTO public.user_access_audit
      (action, target_user, target_email, old_role, new_role, actor_id, actor_email)
    VALUES
      ('approval', target_user,
       (SELECT email FROM auth.users WHERE id = target_user),
       NULL, new_role, auth.uid(),
       (SELECT email FROM auth.users WHERE id = auth.uid()));
    RETURN;
  END IF;

  IF previous_role = 'admin'
    AND new_role <> 'admin'
    AND (SELECT count(*) FROM public.user_roles WHERE role = 'admin') <= 1
  THEN
    RAISE EXCEPTION 'The system must retain at least one admin'
      USING ERRCODE = '23514';
  END IF;

  UPDATE public.user_roles
  SET role = new_role
  WHERE user_id = target_user;

  IF previous_role IS DISTINCT FROM new_role THEN
    INSERT INTO public.user_access_audit
      (action, target_user, target_email, old_role, new_role, actor_id, actor_email)
    VALUES
      ('role_change', target_user,
       (SELECT email FROM auth.users WHERE id = target_user),
       previous_role, new_role, auth.uid(),
       (SELECT email FROM auth.users WHERE id = auth.uid()));
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.set_user_role(uuid, public.app_role) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_user_role(uuid, public.app_role) TO authenticated;

-- 5) reset_user_password: igual à versão anterior, mais o registro de acesso.
-- A senha nunca é registrada.
CREATE OR REPLACE FUNCTION public.reset_user_password(
  target_user uuid,
  new_password text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  target_has_email_provider boolean;
BEGIN
  IF auth.uid() IS NULL
    OR NOT public.has_role(auth.uid(), 'admin')
    OR NOT EXISTS (
      SELECT 1
      FROM public.app_owners
      WHERE user_id = auth.uid()
    )
  THEN
    RAISE EXCEPTION 'Only the app owner can reset user passwords'
      USING ERRCODE = '42501';
  END IF;

  IF target_user IS NULL OR new_password IS NULL OR char_length(new_password) < 8 THEN
    RAISE EXCEPTION 'A target user and a password of at least 8 characters are required'
      USING ERRCODE = '22023';
  END IF;

  IF auth.uid() = target_user THEN
    RAISE EXCEPTION 'You cannot reset your own password here'
      USING ERRCODE = '42501';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.app_owners
    WHERE user_id = target_user
  ) THEN
    RAISE EXCEPTION 'The app owner password cannot be reset here'
      USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(users.raw_app_meta_data -> 'providers', '[]'::jsonb) ? 'email'
  INTO target_has_email_provider
  FROM auth.users AS users
  WHERE users.id = target_user;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'The target user does not exist'
      USING ERRCODE = 'P0002';
  END IF;

  IF NOT target_has_email_provider THEN
    RAISE EXCEPTION 'The target user does not have the email provider'
      USING ERRCODE = '22023';
  END IF;

  UPDATE auth.users
  SET encrypted_password = extensions.crypt(new_password, extensions.gen_salt('bf')),
      updated_at = now()
  WHERE id = target_user;

  -- Access tokens ja emitidos seguem validos ate expirar; sem sessao, nao renovam.
  DELETE FROM auth.refresh_tokens WHERE user_id = target_user::text;
  DELETE FROM auth.sessions WHERE user_id = target_user;

  INSERT INTO public.user_access_audit
    (action, target_user, target_email, old_role, new_role, actor_id, actor_email)
  VALUES
    ('password_reset', target_user,
     (SELECT email FROM auth.users WHERE id = target_user),
     NULL, NULL, auth.uid(),
     (SELECT email FROM auth.users WHERE id = auth.uid()));
END;
$$;

REVOKE ALL ON FUNCTION public.reset_user_password(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reset_user_password(uuid, text) TO authenticated;
