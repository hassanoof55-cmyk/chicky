-- Run as owner of the immutable phone normalizer (supabase_admin on production).
-- PostgreSQL evaluates this expression index even for order status updates.
-- The function only transforms its argument. No table or anonymous access.
BEGIN;
GRANT EXECUTE ON FUNCTION public.chicky_order_phone_key(text) TO authenticated;
DO $$
BEGIN
  IF NOT has_function_privilege('authenticated','public.chicky_order_phone_key(text)','EXECUTE')
    OR has_function_privilege('anon','public.chicky_order_phone_key(text)','EXECUTE') THEN
    RAISE EXCEPTION 'Check phone normalizer ownership and privileges';
  END IF;
END $$;
COMMIT;
