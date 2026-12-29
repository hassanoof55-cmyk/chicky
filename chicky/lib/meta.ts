// Purchase is intentionally server-only, after staff complete the order.
const pixel='1694628461433481';
const consentKey='chicky.meta.optin.v1';
type Queue=((...args:unknown[])=>void)&{queue:unknown[][];callMethod?:(...args:unknown[])=>void;loaded:boolean;version:string;push:Queue};
declare global { interface Window {fbq?:Queue; _fbq?:Queue} }
let initialized=false;
let active=false;
export function allowMeta(yes:boolean) {
  try {window.localStorage.setItem(consentKey,yes?'yes':'no')} catch { /* default off */ }
}
export function metaAllowed() {
  try {return window.localStorage.getItem(consentKey)==='yes' && window.location.origin==='https://chickyfc.com'} catch {return false}
}
export function stopMeta() {
  if (!active) return;
  active=false;
  try {
    window.fbq?.('consent','revoke');
    for (const name of ['_fbp','_fbc']) for(const domain of ['','; Domain=chickyfc.com'])
      document.cookie=name+'=; Max-Age=0; Path=/; Secure; SameSite=Lax'+domain;
  } catch { /* tracking must never block checkout */ }
}
export function metaCookies() {
  if (!active || !metaAllowed()) return;
  try {
    const get=(key:string)=>document.cookie.split('; ').find(c=>c.startsWith(key+'='))?.slice(key.length+1);
    const fbp=get('_fbp'),fbc=get('_fbc');
    if(fbp && /^fb\.\d\.\d{13}\.\d{1,24}$/.test(fbp))
      return {fbp,fbc:fbc && /^fb\.\d\.\d{13}\.[\w-]{1,500}$/.test(fbc)?fbc:null};
  } catch {}
}
const mapping:Record<string,string>={order_submitted:'OrderSubmitted',page_view:'PageView',view_item:'ViewContent',add_to_cart:'AddToCart',begin_checkout:'InitiateCheckout',add_payment_info:'AddPaymentInfo'};
export function metaEvent(event:string,items:readonly {item_id:string;price:number;quantity:number}[]=[],value=0) {
  const name=mapping[event];
  if(!name || !metaAllowed()) return;
  try {
    const {pathname,search,hash}=window.location;
    if (!/^\/(?:(products|categories)\/[\w.-]{1,128})?$/.test(pathname) || hash ||
        [...new URLSearchParams(search)].some(([k,v])=>k==='fbclid'?!/^[\w-]{1,500}$/.test(v):!(/^(utm_(source|medium|campaign|content|term|id)|size)$/.test(k)&&/^[a-zA-Z][\w.-]{0,63}$/.test(v)))) return;
    if(!initialized) {
      if(window.fbq) return;
      const q=((...args:unknown[])=>q.callMethod?q.callMethod(...args):q.queue.push(args)) as Queue;
      q.queue=[];q.loaded=true;q.version='2.0';q.push=q;
      window.fbq=window._fbq=q;
      q('consent','grant');q('set','autoConfig',false,pixel);q('init',pixel);
      const script=document.createElement('script');
      script.async=true;script.src='https://connect.facebook.net/en_US/fbevents.js';
      document.head.appendChild(script);
      initialized=true;
    } else if(!active) window.fbq?.('consent','grant');
    active=true;
    const data=items.length?{currency:'EGP',value:Number(value.toFixed(2)),content_type:'product',
      content_ids:items.map(i=>i.item_id),num_items:items.reduce((s,i)=>s+i.quantity,0),
      contents:items.map(i=>({id:i.item_id,quantity:i.quantity,item_price:i.price}))}:{};
    window.fbq?.(event==='order_submitted'?'trackSingleCustom':'trackSingle',pixel,name,data,{eventID:crypto.randomUUID()});
  } catch { /* optional measurement */ }
}
