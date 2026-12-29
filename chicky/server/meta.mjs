import {createHash} from 'node:crypto';
const endpoint='https://graph.facebook.com/v24.0/1694628461433481/events';
export function purchase(row) {
  const {params:p,order_id:id,ts,fbp,fbc,ua}=row;
  if(!/^CH-[A-F0-9-]{36}$/i.test(id)||p.transaction_id!==id||p.currency!=='EGP'||
    !Number.isFinite(p.value)||p.value<0||!Number.isInteger(ts)||!p.items?.length||
    !/^fb\.\d\.\d{13}\.\d{1,24}$/.test(fbp)||!ua||ua.length>512) throw Error('Invalid conversion');
  const contents=p.items.map(({item_id,quantity,price})=>{
    if(!/^[\w.-]{1,258}$/.test(item_id)||!Number.isInteger(quantity)||quantity<1||!Number.isFinite(price)||price<0) throw Error('Invalid item');
    return {id:item_id,quantity,item_price:Number(price.toFixed(2))};
  });
  return {event_name:'Purchase',event_time:ts,event_id:createHash('sha256').update('chicky:purchase:'+id).digest('hex'),
    action_source:'website',event_source_url:'https://chickyfc.com/',
    user_data:{fbp,...(fbc && /^fb\.\d\.\d{13}\.[\w-]{1,500}$/.test(fbc)?{fbc}:{}),client_user_agent:ua},
    custom_data:{currency:'EGP',value:Number(p.value.toFixed(2)),content_type:'product',contents,
      content_ids:contents.map(i=>i.id),num_items:contents.reduce((s,i)=>s+i.quantity,0)}};
}
export async function deliver(event,token,fetcher=fetch,testCode) {
  const r=await fetcher(endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
    headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body:JSON.stringify({data:[event],...(testCode?{test_event_code:testCode}:{})})});
  return r.ok && (await r.json()).events_received===1;
}
export async function batch(env,fetcher=fetch){
  const {VITE_SUPABASE_URL:url,VITE_SUPABASE_ANON_KEY:key,CHICKY_ANALYTICS_WORKER_TOKEN:worker,META_CAPI_TOKEN:token}=env;
  if(!token||!worker||!key||!url?.startsWith('https://'))return;
  async function rpc(done=null){
    const res=await fetcher(url.replace(/\/$/,'')+'/rest/v1/rpc/chicky_meta_worker',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
      headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'},
      body:JSON.stringify({p_worker_token:worker,p_done:done})});
    if(!res.ok)throw Error('Meta queue unavailable');
    return res.json();
  }
  const rows=await rpc();
  await Promise.all(rows.map(async row=>{
    if(!await deliver(purchase(row),token,fetcher)) throw Error('Meta event not accepted');
    await rpc(row.order_id);
  }));
}
export function startMeta(){
  if(!process.env.META_CAPI_TOKEN)return;
  const run=()=>batch(process.env).catch(()=>console.warn('Meta delivery failed; check worker configuration and Events Manager.'));
  void run();setInterval(run,60000).unref();
}
