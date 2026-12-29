-- Avisos no celular com o app fechado: pedido novo -> fila -> função
-- notify-new-requests -> Firebase.

CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

-- 1) Celulares que recebem avisos. O app só grava pela função abaixo e nunca lê.
CREATE TABLE IF NOT EXISTS public.push_devices (
  -- Identificador da instalação no Firebase.
  id text PRIMARY KEY CHECK (char_length(id) BETWEEN 20 AND 200),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_push_devices_user ON public.push_devices (user_id);

ALTER TABLE public.push_devices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.push_devices FROM PUBLIC, anon, authenticated;
-- A função do servidor apaga os celulares que o Firebase não reconhece mais.
GRANT SELECT, DELETE ON TABLE public.push_devices TO service_role;

-- O mesmo celular pertence sempre à última conta que entrou nele.
CREATE OR REPLACE FUNCTION public.register_push_device(device_id text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_approved(auth.uid()) THEN
    RAISE EXCEPTION 'Only approved users can receive notifications' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.push_devices (id, user_id)
  VALUES (device_id, auth.uid())
  ON CONFLICT (id) DO UPDATE
  SET user_id = EXCLUDED.user_id, updated_at = now();
END;
$$;

REVOKE ALL ON FUNCTION public.register_push_device(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_push_device(text) TO authenticated;

-- 2) Fila de pedidos a avisar. Ninguém acessa diretamente.
CREATE TABLE IF NOT EXISTS public.push_queue (
  request_id uuid PRIMARY KEY REFERENCES public.equipment_requests(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.push_queue ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.push_queue FROM PUBLIC, anon, authenticated;

-- Retira tudo da fila e devolve o que avisar e para quem. Como cada pedido sai
-- uma vez só, chamar a função do servidor de novo não repete avisos.
-- shortcut: se o Firebase falhar nessa hora, o aviso se perde (o pedido continua
-- no quadro); criar nova tentativa se isso acontecer na prática.
CREATE OR REPLACE FUNCTION public.take_pending_pushes()
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  WITH taken AS (
    DELETE FROM public.push_queue RETURNING request_id, created_at
  )
  SELECT jsonb_build_object(
    'requests', coalesce((
      SELECT jsonb_agg(jsonb_build_object('kind', r.request_type, 'equipment', r.equipment))
      FROM taken t
      JOIN public.equipment_requests r ON r.id = t.request_id
      WHERE r.status = 'pendente' AND t.created_at > now() - interval '1 hour'
    ), '[]'::jsonb),
    -- Só contas aprovadas: quem perde o acesso para de receber.
    'devices', coalesce((
      SELECT jsonb_agg(d.id)
      FROM public.push_devices d
      WHERE public.is_approved(d.user_id)
    ), '[]'::jsonb)
  );
$$;

REVOKE ALL ON FUNCTION public.take_pending_pushes() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.take_pending_pushes() TO service_role;

-- 3) Pedido novo entra na fila e chama a função do servidor. Uma falha aqui
-- nunca pode impedir a criação do pedido.
CREATE OR REPLACE FUNCTION public.queue_new_request_push()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.push_queue (request_id)
  SELECT id FROM new_requests WHERE status = 'pendente';

  IF FOUND THEN
    -- Só é enviado depois que o pedido estiver salvo.
    PERFORM net.http_post(
      url := 'https://obvxltlhyyhtopxxwbdk.supabase.co/functions/v1/notify-new-requests',
      body := '{}'::jsonb
    );
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Push notification not queued: %', SQLERRM;
  RETURN NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.queue_new_request_push() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_queue_new_request_push ON public.equipment_requests;
CREATE TRIGGER trg_queue_new_request_push
AFTER INSERT ON public.equipment_requests
REFERENCING NEW TABLE AS new_requests
FOR EACH STATEMENT EXECUTE FUNCTION public.queue_new_request_push();
