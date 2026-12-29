// Non-interactive deployment option. Receive a runtime secret only via stdin.
import {batch,deliver} from './meta.mjs';
import {readFileSync} from 'node:fs';
const token=readFileSync(0,'utf8').trim();
const code=process.argv[2];
try {
  if(!token || !process.env.CHICKY_ANALYTICS_WORKER_TOKEN || !process.env.VITE_SUPABASE_ANON_KEY ||
     !process.env.VITE_SUPABASE_URL?.startsWith('https://')) throw Error();
  if(code) {
    if(!/^TEST[0-9]+$/.test(code)) throw Error();
    const event={event_name:'PageView',event_time:Math.floor(Date.now()/1000),event_id:crypto.randomUUID(),
      action_source:'website',event_source_url:'https://chickyfc.com/',
      user_data:{client_user_agent:'Chicky server integration check',fbp:'fb.1.'+Date.now()+'.123456789'}};
    if(!await deliver(event,token,fetch,code)) throw Error();
    console.log('Meta accepted 1 server test PageView');
  } else await batch({...process.env,META_CAPI_TOKEN:token});
} catch {
  console.error('Chicky Meta delivery failed. Check Events Manager, credentials and database setup.');
  process.exitCode=1;
}
