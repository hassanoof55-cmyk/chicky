-- Run ONLY after the new checkout bundle is live. Older tabs need to refresh.
BEGIN;
DO $$ BEGIN
  IF to_regprocedure('public.submit_chicky_wa(jsonb,text,uuid)') IS NULL
    OR to_regprocedure('public.confirm_chicky_wa(text,text)') IS NULL
    OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public.orders'::regclass AND tgname='chicky_wa_guard' AND tgenabled='O')
  THEN RAISE EXCEPTION 'WhatsApp migration not ready'; END IF;
END $$;
REVOKE EXECUTE ON FUNCTION public.submit_chicky_order(jsonb,text) FROM PUBLIC, anon, authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
