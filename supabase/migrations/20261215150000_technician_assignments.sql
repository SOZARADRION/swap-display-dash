-- Técnicos assumem pedidos: nomes, atribuições e as funções de assumir,
-- desistir e concluir. As regras ficam no banco, não só na tela.

-- Conta aprovada = tem papel (admin ou técnico). Contas pendentes ficam de fora.
CREATE OR REPLACE FUNCTION public.is_approved(_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id);
$$;

REVOKE ALL ON FUNCTION public.is_approved(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_approved(uuid) TO authenticated;

-- 1) Nome exibido de cada pessoa.
CREATE TABLE IF NOT EXISTS public.user_profiles (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  display_name text NOT NULL CHECK (char_length(display_name) BETWEEN 2 AND 60),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.user_profiles FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.user_profiles TO authenticated;

-- Cada pessoa vê o próprio nome; contas aprovadas veem todos, para os cards.
DROP POLICY IF EXISTS "Self and approved users can view names" ON public.user_profiles;
CREATE POLICY "Self and approved users can view names"
  ON public.user_profiles FOR SELECT
  TO authenticated
  USING (user_id = auth.uid() OR public.is_approved(auth.uid()));

-- Grava ou troca o próprio nome. Espaços repetidos viram um só.
CREATE OR REPLACE FUNCTION public.set_display_name(new_name text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  clean_name text := btrim(regexp_replace(coalesce(new_name, ''), '\s+', ' ', 'g'));
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF char_length(clean_name) NOT BETWEEN 2 AND 60 THEN
    RAISE EXCEPTION 'The name must have between 2 and 60 characters' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.user_profiles (user_id, display_name)
  VALUES (auth.uid(), clean_name)
  ON CONFLICT (user_id) DO UPDATE
  SET display_name = EXCLUDED.display_name, updated_at = now();
END;
$$;

REVOKE ALL ON FUNCTION public.set_display_name(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_display_name(text) TO authenticated;

-- 2) Quem assumiu cada pedido. Ninguém grava aqui diretamente.
CREATE TABLE IF NOT EXISTS public.request_assignments (
  request_id uuid NOT NULL REFERENCES public.equipment_requests(id) ON DELETE CASCADE,
  -- Referencia o nome: só assume quem tem nome cadastrado.
  user_id uuid NOT NULL REFERENCES public.user_profiles(user_id) ON DELETE CASCADE,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (request_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_request_assignments_user ON public.request_assignments (user_id);

ALTER TABLE public.request_assignments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.request_assignments FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.request_assignments TO authenticated;

DROP POLICY IF EXISTS "Approved users can view assignments" ON public.request_assignments;
CREATE POLICY "Approved users can view assignments"
  ON public.request_assignments FOR SELECT
  TO authenticated
  USING (public.is_approved(auth.uid()));

-- Monitores e TV atualizam quando alguém assume ou desiste.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'request_assignments'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.request_assignments;
  END IF;
END;
$$;

-- 3) Assumir: conta aprovada e com nome. Pedido pendente vai para em andamento.
CREATE OR REPLACE FUNCTION public.assume_request(target_request uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  current_status public.request_status;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_approved(auth.uid()) THEN
    RAISE EXCEPTION 'Only approved users can take requests' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.user_profiles WHERE user_id = auth.uid()) THEN
    RAISE EXCEPTION 'Set your name before taking a request' USING ERRCODE = 'TN001';
  END IF;

  SELECT status INTO current_status
  FROM public.equipment_requests
  WHERE id = target_request
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'The request does not exist' USING ERRCODE = 'P0002';
  END IF;

  IF current_status = 'concluido' THEN
    RAISE EXCEPTION 'The request is already completed' USING ERRCODE = 'TN002';
  END IF;

  INSERT INTO public.request_assignments (request_id, user_id)
  VALUES (target_request, auth.uid())
  ON CONFLICT (request_id, user_id) DO NOTHING;

  IF current_status = 'pendente' THEN
    UPDATE public.equipment_requests SET status = 'em_andamento' WHERE id = target_request;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.assume_request(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assume_request(uuid) TO authenticated;

-- 4) Desistir: sai do pedido; se não sobrar ninguém, ele volta a pendente.
CREATE OR REPLACE FUNCTION public.leave_request(target_request uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  current_status public.request_status;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT status INTO current_status
  FROM public.equipment_requests
  WHERE id = target_request
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'The request does not exist' USING ERRCODE = 'P0002';
  END IF;

  IF current_status = 'concluido' THEN
    RAISE EXCEPTION 'The request is already completed' USING ERRCODE = 'TN002';
  END IF;

  DELETE FROM public.request_assignments
  WHERE request_id = target_request AND user_id = auth.uid();

  IF NOT FOUND THEN
    RAISE EXCEPTION 'You have not taken this request' USING ERRCODE = 'TN003';
  END IF;

  IF current_status = 'em_andamento'
    AND NOT EXISTS (SELECT 1 FROM public.request_assignments WHERE request_id = target_request)
  THEN
    UPDATE public.equipment_requests SET status = 'pendente' WHERE id = target_request;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.leave_request(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.leave_request(uuid) TO authenticated;

-- 5) Concluir: só quem assumiu o pedido ou um admin.
CREATE OR REPLACE FUNCTION public.complete_request(target_request uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  current_status public.request_status;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT status INTO current_status
  FROM public.equipment_requests
  WHERE id = target_request
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'The request does not exist' USING ERRCODE = 'P0002';
  END IF;

  IF NOT public.has_role(auth.uid(), 'admin')
    AND NOT EXISTS (
      SELECT 1 FROM public.request_assignments
      WHERE request_id = target_request AND user_id = auth.uid()
    )
  THEN
    RAISE EXCEPTION 'Only assigned technicians or admins can complete this request'
      USING ERRCODE = '42501';
  END IF;

  IF current_status = 'concluido' THEN
    RAISE EXCEPTION 'The request is already completed' USING ERRCODE = 'TN002';
  END IF;

  UPDATE public.equipment_requests SET status = 'concluido' WHERE id = target_request;
END;
$$;

REVOKE ALL ON FUNCTION public.complete_request(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_request(uuid) TO authenticated;

-- 6) Pedido devolvido a pendente (por exemplo, pela tela Gerenciar) fica sem técnicos.
CREATE OR REPLACE FUNCTION public.clear_assignments_when_pending()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status = 'pendente' AND OLD.status IS DISTINCT FROM 'pendente' THEN
    DELETE FROM public.request_assignments WHERE request_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.clear_assignments_when_pending() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_clear_assignments_when_pending ON public.equipment_requests;
CREATE TRIGGER trg_clear_assignments_when_pending
AFTER UPDATE OF status ON public.equipment_requests
FOR EACH ROW EXECUTE FUNCTION public.clear_assignments_when_pending();

-- 7) Histórico: quem assumiu e quem desistiu (ou foi retirado).
CREATE OR REPLACE FUNCTION public.log_request_assignment_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := auth.uid();
  uemail text;
  assignment public.request_assignments;
  request_row public.equipment_requests;
  assignee_name text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    assignment := NEW;
  ELSE
    assignment := OLD;
  END IF;

  -- Pedido excluído: a exclusão já foi registrada, e o pedido não existe mais.
  SELECT * INTO request_row FROM public.equipment_requests WHERE id = assignment.request_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  BEGIN
    SELECT email INTO uemail FROM auth.users WHERE id = uid;
  EXCEPTION WHEN OTHERS THEN
    uemail := NULL;
  END;

  SELECT display_name INTO assignee_name FROM public.user_profiles WHERE user_id = assignment.user_id;

  INSERT INTO public.equipment_request_audit
    (request_id, action, old_status, new_status, snapshot, actor_id, actor_email, request_type, changes, created_at)
  VALUES
    (assignment.request_id,
     CASE WHEN TG_OP = 'INSERT' THEN 'assign' ELSE 'unassign' END,
     request_row.status, request_row.status, to_jsonb(request_row), uid, uemail,
     request_row.request_type,
     jsonb_build_object('tecnico', jsonb_build_object(
       'de', CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE assignee_name END,
       'para', CASE WHEN TG_OP = 'INSERT' THEN assignee_name ELSE NULL END)),
     -- Hora real da linha: fica depois da mudança de status da mesma operação.
     clock_timestamp());
  RETURN NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.log_request_assignment_change() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_audit_request_assignments ON public.request_assignments;
CREATE TRIGGER trg_audit_request_assignments
AFTER INSERT OR DELETE ON public.request_assignments
FOR EACH ROW EXECUTE FUNCTION public.log_request_assignment_change();
