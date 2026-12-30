-- Admin reporting only. Keep completed totals separate from demand.
BEGIN;
CREATE OR REPLACE FUNCTION public.get_chicky_order_stats(p_from timestamptz,p_until timestamptz)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
  IF public.is_chicky_admin() IS NOT TRUE THEN RAISE insufficient_privilege USING MESSAGE='Administrator access required'; END IF;
  IF p_from IS NULL OR p_until IS NULL OR p_until<=p_from THEN RAISE EXCEPTION 'Invalid reporting period'; END IF;
  WITH period_orders AS MATERIALIZED (
    SELECT status,id,created_at,coalesce(nullif(area,''),'Unknown') AS area,total_price,items
    FROM public.orders WHERE created_at>=p_from AND created_at<p_until
  ), filtered AS MATERIALIZED (
    SELECT * FROM period_orders WHERE status IN ('pending','completed')
  ), area_groups AS (
    SELECT area,count(*) AS count,coalesce(sum(total_price::numeric) FILTER (WHERE status='completed'),0) AS revenue FROM filtered GROUP BY area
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
    'allCount',count(*),'allValue',coalesce(sum(total_price::numeric),0),
    'totalOrders',count(*) FILTER (WHERE status='completed'),
    'totalRevenue',coalesce(sum(total_price::numeric) FILTER (WHERE status='completed'),0),
    'pendingCount',count(*) FILTER (WHERE status='pending'),
    'pendingValue',coalesce(sum(total_price::numeric) FILTER (WHERE status='pending'),0),
    'cancelledCount',count(*) FILTER (WHERE status='cancelled'),
    'cancelledValue',coalesce(sum(total_price::numeric) FILTER (WHERE status='cancelled'),0),
    'products',coalesce((SELECT jsonb_agg(jsonb_build_array(name,quantity) ORDER BY quantity DESC,name)
      FROM (SELECT name,quantity FROM item_groups WHERE quantity>0 ORDER BY quantity DESC,name LIMIT 10) ranked),'[]'::jsonb),
    'areaStats',coalesce((SELECT jsonb_object_agg(area,jsonb_build_object('count',count,'revenue',revenue)) FROM area_groups),'{}'::jsonb),
    'areaOrder',coalesce((SELECT jsonb_agg(area ORDER BY created_at DESC,id DESC) FROM area_first),'[]'::jsonb),
    'topArea',(SELECT jsonb_build_array(g.area,jsonb_build_object('count',g.count,'revenue',g.revenue))
      FROM area_groups g JOIN area_first f USING(area) ORDER BY g.count DESC,f.created_at DESC,f.id DESC LIMIT 1),
    'topItem',(SELECT jsonb_build_array(g.name,g.quantity) FROM item_groups g JOIN item_first f USING(name)
      ORDER BY g.quantity DESC,f.created_at DESC,f.id DESC,f.ordinality LIMIT 1)
  ) INTO result FROM period_orders;
  RETURN result;
END $$;

CREATE OR REPLACE FUNCTION public.export_chicky_orders_page(
  p_from timestamptz,p_until timestamptz,p_before_at timestamptz DEFAULT NULL,
  p_before_id text DEFAULT NULL,p_limit integer DEFAULT 250)
RETURNS SETOF public.orders LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
BEGIN
  IF public.is_chicky_admin() IS NOT TRUE THEN RAISE insufficient_privilege USING MESSAGE='Administrator access required'; END IF;
  IF p_from IS NULL OR p_until IS NULL OR p_until<=p_from OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 250
    OR ((p_before_at IS NULL)<>(p_before_id IS NULL)) THEN RAISE EXCEPTION 'Invalid export request'; END IF;
  RETURN QUERY SELECT o.* FROM public.orders o
    WHERE o.created_at>=p_from AND o.created_at<p_until
      AND (p_before_at IS NULL OR (o.created_at,o.id)<(p_before_at,p_before_id))
    ORDER BY o.created_at DESC,o.id DESC LIMIT p_limit;
END $$;
NOTIFY pgrst,'reload schema';
COMMIT;
