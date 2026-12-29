import test from 'node:test';
import assert from 'node:assert/strict';
import {purchase,batch,deliver} from '../server/meta.mjs';
import {allowMeta,metaEvent,stopMeta} from '../lib/meta.ts';
const id='CH-'+crypto.randomUUID();
const row={order_id:id,params:{transaction_id:id,value:270,currency:'EGP',items:[{item_id:'p1',quantity:1,price:270,phone:'secret'}]},ts:Math.floor(Date.now()/1000),ua:'Test',fbp:'fb.1.1700000000000.123'};
test('Purchase has stable identity, no contact fields, checks receipt before ACK',async()=>{
 const event=purchase(row);
 assert.equal(event.event_id,purchase(row).event_id);
 assert.ok(!JSON.stringify(event).includes('secret'));
 assert.throws(()=>purchase({...row,order_id:'other'}));
 const env={VITE_SUPABASE_URL:'https://example.test',VITE_SUPABASE_ANON_KEY:'public',CHICKY_ANALYTICS_WORKER_TOKEN:'worker',META_CAPI_TOKEN:'private'};
 let ack=0,received=0;
 const mock=async(url,opt)=>{
   if(url.includes('graph.facebook.com')){
     assert.ok(url.includes('1694628461433481'));
     assert.equal(JSON.parse(opt.body).data[0].custom_data.value,270);
     return Response.json({events_received:received});
   }
   if(JSON.parse(opt.body).p_done===id) ack++;
   return Response.json([row]);
 };
 await assert.rejects(batch(env,mock));assert.equal(ack,0);
 received=1;await batch(env,mock);assert.equal(ack,1);
});
test('opt in only, one script, expected funnel, revoke',()=>{
 const storage=new Map(),scripts=[];
 globalThis.window={location:new URL('https://chickyfc.com/'),localStorage:{setItem:(k,v)=>storage.set(k,v),getItem:k=>storage.get(k)}};
 globalThis.document={createElement:()=>({}),head:{appendChild:s=>scripts.push(s)}};
 metaEvent('page_view');assert.equal(scripts.length,0);
 allowMeta(true);
 for(const name of ['page_view','view_item','add_to_cart','begin_checkout','add_payment_info','order_submitted','purchase'])metaEvent(name);
 assert.equal(scripts.length,1);
 assert.deepEqual(window.fbq.queue.filter(x=>x[0]==='trackSingleCustom').map(x=>x[2]),['OrderSubmitted']);
 assert.deepEqual(window.fbq.queue.filter(x=>x[0]==='trackSingle').map(x=>x[2]),['PageView','ViewContent','AddToCart','InitiateCheckout','AddPaymentInfo']);
 allowMeta(false);stopMeta();metaEvent('page_view');assert.equal(window.fbq.queue.at(-1)[1],'revoke');
});
