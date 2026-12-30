-- Keep the receipt for submission retries. Completion uses complete_chicky_order.
BEGIN;
CREATE OR REPLACE FUNCTION public.guard_chicky_wa() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.status='completed' AND OLD.status IS DISTINCT FROM 'completed' THEN
   IF public.is_chicky_admin() IS NOT TRUE THEN RAISE insufficient_privilege; END IF;
   IF OLD.status IS DISTINCT FROM 'pending' THEN RAISE EXCEPTION 'Order closed'; END IF;
   UPDATE public.chicky_wa_confirmation SET confirmed_at=now(),confirmed_by=auth.uid(),receipt=NULL,code=NULL WHERE order_id=OLD.id;
 ELSIF NEW.status='cancelled' THEN
   UPDATE public.chicky_wa_confirmation SET receipt=NULL,code=NULL WHERE order_id=OLD.id;
 END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION public.submit_chicky_wa(p_order jsonb,p_promo_code text,p_receipt uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE k text := p_order->>'id'; existed boolean;
BEGIN
 IF p_receipt IS NULL THEN RAISE EXCEPTION 'Receipt required'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(k,0));
 SELECT EXISTS(SELECT 1 FROM public.orders WHERE id=k) INTO existed;
 PERFORM public.submit_chicky_order(p_order,p_promo_code);
 IF existed THEN
   IF NOT EXISTS(SELECT 1 FROM public.chicky_wa_confirmation WHERE order_id=k AND receipt=p_receipt)
     THEN RAISE EXCEPTION 'Invalid retry'; END IF;
 ELSE
   IF NOT EXISTS(SELECT 1 FROM public.orders WHERE id=k AND status='pending')
     THEN RAISE EXCEPTION 'Order not pending'; END IF;
   INSERT INTO public.chicky_wa_confirmation(order_id,receipt) VALUES(k,p_receipt);
 END IF;
 RETURN 'pending';
END $$;
REVOKE EXECUTE ON FUNCTION public.confirm_chicky_wa(text,text) FROM PUBLIC,anon,authenticated;
UPDATE public.chicky_wa_confirmation SET code=NULL,retry_after=NULL WHERE code IS NOT NULL;
NOTIFY pgrst,'reload schema';
COMMIT;
