-- Run as the owner of submit_chicky_order. Keep legacy entry during rollout only.
BEGIN;
CREATE TABLE IF NOT EXISTS public.chicky_wa_confirmation(
 order_id text PRIMARY KEY REFERENCES public.orders(id) ON DELETE CASCADE,
 code text, receipt uuid, confirmed_at timestamptz, confirmed_by uuid,
 failures int NOT NULL DEFAULT 0, retry_after timestamptz
);
ALTER TABLE public.chicky_wa_confirmation ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.chicky_wa_confirmation FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION public.submit_chicky_wa(p_order jsonb,p_promo_code text,p_receipt uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE k text := p_order->>'id'; pin text; existed boolean;
BEGIN
 IF p_receipt IS NULL THEN RAISE EXCEPTION 'Receipt required'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(k,0));
 SELECT EXISTS(SELECT 1 FROM public.orders WHERE id=k) INTO existed;
 PERFORM public.submit_chicky_order(p_order,p_promo_code);
 IF existed THEN
   SELECT code INTO pin FROM public.chicky_wa_confirmation WHERE order_id=k AND receipt=p_receipt;
   IF pin IS NULL THEN RAISE EXCEPTION 'Invalid retry'; END IF;
 ELSE
   pin:=lpad((('x'||left(gen_random_uuid()::text,8))::bit(32)::bigint % 100000000)::text,8,'0');
   INSERT INTO public.chicky_wa_confirmation(order_id,code,receipt) VALUES(k,pin,p_receipt);
   UPDATE public.orders SET order_details=coalesce(order_details,'{}'::jsonb)||'{"wa_required":true}'::jsonb WHERE id=k AND status='pending';
   IF NOT FOUND THEN RAISE EXCEPTION 'Order not pending'; END IF;
 END IF;
 RETURN pin;
END $$;
REVOKE ALL ON FUNCTION public.submit_chicky_wa(jsonb,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_chicky_wa(jsonb,text,uuid) TO anon,authenticated;

CREATE OR REPLACE FUNCTION public.guard_chicky_wa() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.status='completed' AND OLD.status IS DISTINCT FROM 'completed' AND EXISTS(
   SELECT 1 FROM public.chicky_wa_confirmation WHERE order_id=OLD.id AND confirmed_at IS NULL
 ) THEN RAISE EXCEPTION 'WhatsApp confirmation required'; END IF;
 IF NEW.status='cancelled' THEN
   UPDATE public.chicky_wa_confirmation SET code=NULL,receipt=NULL WHERE order_id=OLD.id;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_chicky_wa() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS chicky_wa_guard ON public.orders;
CREATE TRIGGER chicky_wa_guard BEFORE UPDATE OF status ON public.orders
FOR EACH ROW EXECUTE FUNCTION public.guard_chicky_wa();

CREATE OR REPLACE FUNCTION public.confirm_chicky_wa(p_id text,p_code text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s text; r public.chicky_wa_confirmation%ROWTYPE;
BEGIN
 IF public.is_chicky_admin() IS NOT TRUE THEN RAISE insufficient_privilege; END IF;
 SELECT status INTO s FROM public.orders WHERE id=p_id FOR UPDATE;
 IF s='completed' THEN RETURN 'already'; END IF;
 IF s IS DISTINCT FROM 'pending' THEN RETURN 'closed'; END IF;
 SELECT * INTO r FROM public.chicky_wa_confirmation WHERE order_id=p_id FOR UPDATE;
 IF NOT FOUND OR r.code IS NULL THEN RETURN 'closed'; END IF;
 IF r.retry_after>now() THEN RETURN 'wait'; END IF;
 IF p_code IS DISTINCT FROM r.code THEN
   UPDATE public.chicky_wa_confirmation SET failures=failures+1,
     retry_after=CASE WHEN (failures+1)%5=0 THEN now()+interval '5 minutes' END WHERE order_id=p_id;
   RETURN CASE WHEN (r.failures+1)%5=0 THEN 'wait' ELSE 'wrong' END;
 END IF;
 UPDATE public.chicky_wa_confirmation SET confirmed_at=now(),confirmed_by=auth.uid(),code=NULL,receipt=NULL WHERE order_id=p_id;
 UPDATE public.orders SET status='completed' WHERE id=p_id;
 RETURN 'confirmed';
END $$;
REVOKE ALL ON FUNCTION public.confirm_chicky_wa(text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.confirm_chicky_wa(text,text) TO authenticated;
CREATE OR REPLACE FUNCTION public.get_chicky_order_stats(p_from timestamptz,p_until timestamptz)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
  IF NOT public.is_chicky_admin() THEN RAISE insufficient_privilege USING MESSAGE='Administrator access required'; END IF;
  IF p_from IS NULL OR p_until IS NULL OR p_until<=p_from THEN RAISE EXCEPTION 'Invalid reporting period'; END IF;
  WITH filtered AS MATERIALIZED (
    SELECT id,created_at,coalesce(nullif(area,''),'Unknown') AS area,total_price,items
    FROM public.orders WHERE created_at>=p_from AND created_at<p_until AND status = 'completed'
  ), area_groups AS (
    SELECT area,count(*) AS count,coalesce(sum(total_price::numeric),0) AS revenue FROM filtered GROUP BY area
  ), area_first AS (
    SELECT DISTINCT ON(area) area,created_at,id FROM filtered ORDER BY area,created_at DESC,id DESC
  ), item_rows AS MATERIALIZED (
    SELECT coalesce(item.value->>'name','undefined') AS name,
      CASE WHEN jsonb_typeof(item.value->'quantity')='number'
        OR (jsonb_typeof(item.value->'quantity')='string' AND item.value->>'quantity' ~ '^[+-]?[0-9]+([.][0-9]+)?$')
        THEN (item.value->>'quantity')::numeric ELSE 0 END AS quantity,
      f.created_at,f.id,item.ordinality
    FROM filtered f CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(f.items)='array' THEN f.items ELSE '[]'::jsonb END
    ) WITH ORDINALITY AS item(value,ordinality)
  ), item_groups AS (
    SELECT name,sum(quantity) AS quantity FROM item_rows GROUP BY name
  ), item_first AS (
    SELECT DISTINCT ON(name) name,created_at,id,ordinality FROM item_rows
    ORDER BY name,created_at DESC,id DESC,ordinality
  )
  SELECT jsonb_build_object(
    'totalOrders',(SELECT count(*) FROM filtered),
    'totalRevenue',(SELECT coalesce(sum(total_price::numeric),0) FROM filtered),
    'areaStats',coalesce((SELECT jsonb_object_agg(area,jsonb_build_object('count',count,'revenue',revenue)) FROM area_groups),'{}'::jsonb),
    'areaOrder',coalesce((SELECT jsonb_agg(area ORDER BY created_at DESC,id DESC) FROM area_first),'[]'::jsonb),
    'topArea',(SELECT jsonb_build_array(g.area,jsonb_build_object('count',g.count,'revenue',g.revenue))
      FROM area_groups g JOIN area_first f USING(area) ORDER BY g.count DESC,f.created_at DESC,f.id DESC LIMIT 1),
    'topItem',(SELECT jsonb_build_array(g.name,g.quantity) FROM item_groups g JOIN item_first f USING(name)
      ORDER BY g.quantity DESC,f.created_at DESC,f.id DESC,f.ordinality LIMIT 1)
  ) INTO result;
  RETURN result;
END $$;

-- Keyset pagination prevents new, newer orders from shifting rows between export
-- batches. JSON aggregation above is one result, so API row caps cannot truncate totals.
NOTIFY pgrst,'reload schema';
COMMIT;
