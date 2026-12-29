-- O Supabase recusa DELETE sem WHERE nas chamadas pela API; o resto da função é igual.
CREATE OR REPLACE FUNCTION public.take_pending_pushes()
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  WITH taken AS (
    DELETE FROM public.push_queue WHERE true RETURNING request_id, created_at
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
