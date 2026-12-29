-- Apply before deploying the dashboard. Preserve RLS and caller privileges.
BEGIN;
CREATE OR REPLACE FUNCTION public.complete_chicky_order(p_id text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
  IF public.is_chicky_admin() IS NOT TRUE THEN
    RAISE insufficient_privilege USING MESSAGE='Administrator access required';
  END IF;
  UPDATE public.orders SET status='completed' WHERE id=p_id AND status='pending';
  IF FOUND THEN RETURN true; END IF;
  RETURN EXISTS (SELECT 1 FROM public.orders WHERE id=p_id AND status='completed');
END $$;
REVOKE ALL ON FUNCTION public.complete_chicky_order(text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.complete_chicky_order(text) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
