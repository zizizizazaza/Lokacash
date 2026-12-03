const encode=b=>btoa(String.fromCharCode(...b));
const decode=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
async function seal(secret,text,opening=false){
 const key=await crypto.subtle.importKey('raw',decode(secret),'AES-GCM',false,['encrypt','decrypt']);
 if(opening){
  const [iv,data]=text.split('.');
  return new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:decode(iv)},key,decode(data)));
 }
 const iv=crypto.getRandomValues(new Uint8Array(12));
 return encode(iv)+'.'+encode(new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv},key,new TextEncoder().encode(text))));
}
const host=url=>new URL(url).hostname.toLowerCase().replace(/^www\./,'');
async function stripe(key,path){
 const r=await fetch('https://api.stripe.com/v1/'+path,{headers:{Authorization:'Bearer '+key,'Stripe-Version':'2024-06-20'},redirect:'error'});
 if(!r.ok)throw Error('Stripe read failed. Check the restricted key and read permissions.');
 return r.json();
}
export async function readRevenue(key,domain){
 const account=await stripe(key,'account');
 if(!account.business_profile?.url||host(account.business_profile.url)!==domain)throw Error('The Stripe business website must match this project domain.');
 let cents=0;
 for(const status of ['active','past_due']){
  let after='';
  for(;;){
   const page=await stripe(key,'subscriptions?status='+status+'&limit=100'+(after?'&starting_after='+encodeURIComponent(after):''));
   for(const s of page.data){
    if(!s.livemode||s.discount||s.discounts?.length||s.pause_collection||s.items.has_more)throw Error('This subscription configuration needs review before publication.');
    for(const i of s.items.data){
     const p=i.price,r=p.recurring;
     if(r?.usage_type==='metered')continue;
     if(p.currency!=='usd'||p.billing_scheme!=='per_unit'||p.transform_quantity||p.unit_amount_decimal==null||i.discounts?.length||!(i.quantity>=0&&i.quantity!=null))throw Error('Only fixed-price USD subscriptions are supported.');
     const units={day:365.25/12,week:52/12,month:1,year:1/12}[r?.interval];
     cents+=Number(p.unit_amount_decimal)*i.quantity*units/r.interval_count;
    }
   }
   if(!page.has_more)break;
   after=page.data.at(-1)?.id;if(!after)throw Error('Incomplete Stripe page.');
  }
 }
 if(!Number.isFinite(cents)||cents<0)throw Error('Incomplete subscription total.');
 return {account:account.id,amount:Math.round(cents)/100};
}
async function publish(env,domain,key,existing){
 const {account,amount}=await readRevenue(key,domain);
 const encrypted=existing||await seal(env.STRIPE_VAULT,key);
 const now=new Date(),day=now.toISOString().slice(0,10);
 const prior=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),0));
 prior.setUTCDate(Math.min(now.getUTCDate(),prior.getUTCDate()));
 const previous=prior.toISOString().slice(0,10);
 const db=env.DB,source='https://dashboard.stripe.com/billing/subscriptions';
 const base=await db.prepare("SELECT amount FROM discovery_mrr_history WHERE domain=? AND period=? AND basis='Stripe subscriptions'").bind(domain,previous).first();
 const growth=base?.amount>0?Math.round((amount/base.amount-1)*10000)/100:null;
 const statements=existing?[]:[db.prepare("INSERT INTO stripe_sources VALUES(?,?,?,?,'synced') ON CONFLICT(domain) DO UPDATE SET account=excluded.account,encrypted=excluded.encrypted,checked_at=excluded.checked_at,status='synced'").bind(domain,account,encrypted,now.toISOString())];
 // A revoked or replaced connection cannot publish a late in-flight response.
 statements.push(db.prepare("INSERT OR REPLACE INTO discovery_mrr_history SELECT domain,?,?,?,'Stripe subscriptions' FROM stripe_sources WHERE domain=? AND encrypted=?").bind(day,amount,source,domain,encrypted),
 db.prepare('UPDATE discovery_projects SET mrr=?,growth=?,metric_source=?,metric_date=?,growth_period=? WHERE domain=? AND EXISTS(SELECT 1 FROM stripe_sources WHERE domain=? AND encrypted=?)').bind(amount,growth,source,day,growth==null?null:previous+' → '+day,domain,domain,encrypted),
 db.prepare("UPDATE stripe_sources SET checked_at=?,status='synced' WHERE domain=? AND encrypted=?").bind(now.toISOString(),domain,encrypted));
 await db.batch(statements);return amount;
}
export async function refreshStripe(env){
 const rows=await env.DB.prepare("SELECT * FROM stripe_sources WHERE checked_at < datetime('now','-12 hours') OR julianday(checked_at)<julianday('now','-12 hours') ORDER BY checked_at LIMIT 4").all();
 for(const r of rows.results){try{await publish(env,r.domain,await seal(env.STRIPE_VAULT,r.encrypted,true),r.encrypted)}catch{await env.DB.prepare("UPDATE stripe_sources SET status='needs review',checked_at=? WHERE domain=? AND encrypted=?").bind(new Date().toISOString(),r.domain,r.encrypted).run()}}
}
export async function claimApi(request,env){
 const u=new URL(request.url),domain=u.searchParams.get('domain');
 const reply=(data,status=200,headers={})=>Response.json(data,{status,headers:{'Cache-Control':'no-store',...headers}});
 if(request.method!=='POST'||request.headers.get('Origin')!==u.origin)return reply({error:'Open the company page to continue.'},403);
 if(!domain||!await env.DB.prepare('SELECT domain FROM discovery_projects WHERE domain=?').bind(domain).first())return reply({error:'Unknown project.'},404);
 if(!env.STRIPE_VAULT)return reply({error:'Connection unavailable.'},503);
 try{
 if(u.pathname==='/api/stripe/start'){
  const token=crypto.randomUUID();const session=await seal(env.STRIPE_VAULT,JSON.stringify({token,domain,until:Date.now()+86400000}));
  return reply({record:'_loka-claim.'+domain,value:'loka='+token},200,{'Set-Cookie':'__Host-loka_claim='+encodeURIComponent(session)+'; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=86400'});
 }
 const cookie=request.headers.get('Cookie')?.match(/(?:^|; )__Host-loka_claim=([^;]+)/)?.[1];
 if(!cookie)return reply({error:'Start verification first.'},403);
 const s=JSON.parse(await seal(env.STRIPE_VAULT,decodeURIComponent(cookie),true));
 if(s.domain!==domain||Date.now()>s.until)return reply({error:'Start a new verification.'},403);
 const dns=await fetch('https://cloudflare-dns.com/dns-query?type=TXT&name='+encodeURIComponent('_loka-claim.'+domain),{headers:{accept:'application/dns-json'}});
 const proof=await dns.json();
 if(!proof.Answer?.some(x=>x.type===16&&x.data.replaceAll('"','')==='loka='+s.token))return reply({error:'DNS record not visible yet. Check the record and retry.'},403);
 if(u.pathname==='/api/stripe/verify')return reply({verified:true});
 if(u.pathname==='/api/stripe/operating'){
  const {kind,month,amount,total,source}=await request.json();
  const usdMetric=kind==='margin'||kind==='concentration';
  if((!usdMetric&&kind!=='renewal')||typeof month!=='string'||!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)||month>=new Date().toISOString().slice(0,7)||!Number.isFinite(total)||total<=0||!Number.isFinite(amount)||amount<0||(kind!=='margin'&&amount>total)||(kind==='renewal'&&(!Number.isSafeInteger(amount)||!Number.isSafeInteger(total))))return reply({error:'Check the completed month and calculation inputs.'},400);
  let url;try{url=new URL(source)}catch{return reply({error:'Enter a public HTTPS source URL.'},400)}
  if(url.protocol!=='https:'||url.username||url.password||url.href.length>1500)return reply({error:'Enter a public HTTPS source URL.'},400);
  await env.DB.prepare('INSERT OR REPLACE INTO operating_metrics VALUES(?,?,?,?,?,?,?)').bind(domain,kind,month,amount,total,url.href,new Date().toISOString().slice(0,10)).run();
  return reply({message:'Published'});
 }
 if(u.pathname==='/api/stripe/disconnect'){await env.DB.prepare('DELETE FROM stripe_sources WHERE domain=?').bind(domain).run();return reply({message:'Disconnected. Dated public observations remain visible.'})}
 if(u.pathname!=='/api/stripe/connect')return reply({error:'Unknown action.'},404);
 const {key,handle}=await request.json();
 if(handle!==undefined&&(typeof handle!=='string'||!/^[A-Za-z0-9_]{0,15}$/.test(handle)))return reply({error:'Invalid X handle.'},400);
 if(typeof key!=='string'||!/^rk_live_[A-Za-z0-9]{12,256}$/.test(key))return reply({error:'Use a live restricted key with read-only permissions.'},400);
 const amount=await publish(env,domain,key);
 if(handle!==undefined)await env.DB.prepare('UPDATE discovery_projects SET x_handle=? WHERE domain=?').bind(handle||null,domain).run();
 return reply({message:'Synced. Published MRR: $'+amount.toLocaleString('en-US')});
 }catch(e){return reply({error:/^(Stripe read failed|The Stripe business|This subscription|Only fixed-price)/.test(e.message)?e.message:'Unable to complete verification or sync. No new figures were published.'},422)}
}
