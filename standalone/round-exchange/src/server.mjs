import {claimApi,refreshStripe} from './stripe.mjs';
import {syncOpenMetrics} from './open-metrics.mjs';
import {createRemoteJWKSet,jwtVerify} from 'jose';
const json=(x,status=200)=>Response.json(x,{status});
const cents=value=>Number.isFinite(value)?Math.round(value*100):null;
async function directoryTool(db,name,args){
 if(name==='get_marketplace_snapshot'){
  const rows=(await db.prepare('SELECT id,name,sector,mrr,asking FROM sale_pages WHERE active=1 ORDER BY rowid DESC LIMIT 10').all()).results;
  return {recentListings:rows.map(r=>({slug:r.id,name:r.name,category:r.sector,mrr:cents(r.mrr),price:cents(r.asking),onSale:true,href:'/#sale-listing/'+r.id})),bestDeals:[],currency:'USD cents'};
 }
 const rows=(await db.prepare('SELECT domain,name,category,founder,country_code,x_handle,mrr,growth,metric_source,metric_date,added_at FROM discovery_projects ORDER BY added_at DESC,name COLLATE NOCASE').all()).results;
 const records=rows.map(r=>({slug:r.domain,name:r.name,category:r.category,founder:r.founder,country:r.country_code,xHandle:r.x_handle,mrr:cents(r.mrr),growth:r.growth==null?null:r.growth/100,revenue:null,price:null,onSale:null,availableAllocation:null,metricDate:r.metric_date,metricSource:r.metric_source,addedAt:r.added_at,href:'/#company/'+encodeURIComponent(r.domain)}));
 const sort=(items,field,asc=false)=>items.sort((a,b)=>{
  if(a[field]==null||b[field]==null)return Number(a[field]==null)-Number(b[field]==null)||a.name.localeCompare(b.name);
  const diff=typeof a[field]==='string'?a[field].localeCompare(b[field]):a[field]-b[field];return (asc?diff:-diff)||a.name.localeCompare(b.name)
 });
 if(name==='get_startup')return records.find(r=>r.slug===args.slug);
 if(name==='render_startups')return {cards:records.filter(r=>Array.isArray(args.slugs)&&args.slugs.includes(r.slug)).map(r=>({title:r.name,mrr:r.mrr,href:r.href}))};
 if(name==='discover_startups')return {recent:records.slice(0,10),fastestGrowing:sort(records.filter(r=>r.growth!=null),'growth').slice(0,10)};
 const filters=['category','country','xHandle','teamSize','fundingStatus','onSale'];
 const items=records.filter(r=>filters.every(k=>args[k]==null||(r[k]!=null&&String(r[k])===String(args[k])))&&['Mrr','Growth','Revenue','Price'].every(k=>{
  const value=r[k.toLowerCase()];return ['min','max'].every(bound=>args[bound+k]==null||(value!=null&&(bound==='min'?value>=Number(args[bound+k]):value<=Number(args[bound+k]))))
 }));
 const [field,dir]=String(args.sort||'mrr-desc').split('-');
 sort(items,({listed:'addedAt',name:'name',growth:'growth',revenue:'revenue',price:'price',multiple:'multiple',allocation:'availableAllocation'})[field]||'mrr',dir==='asc');
 const page=Math.max(1,Math.floor(Number(args.page)||1)),limit=Math.min(10,Math.max(1,Math.floor(Number(args.limit)||10)));
 return {data:items.slice((page-1)*limit,page*limit),meta:{total:items.length,page,limit,currency:'USD cents',growthUnit:'fraction'}};
}
const names=['discover_startups','get_marketplace_snapshot','list_startups','get_startup','render_startups'];
import {syncDiscovery,syncLicensedProfiles,discoveryResponse} from './discovery.mjs';
export default {scheduled(event,env,ctx){ctx.waitUntil(Promise.all([refreshStripe(env),syncDiscovery(env.DB),new Date(event.scheduledTime).getUTCMinutes()===0 && syncOpenMetrics(env.DB),syncLicensedProfiles(env.DB,env.TRUSTMRR_LICENSED_PROFILE_SLUGS)]))},async fetch(request,env){let u=new URL(request.url),path=u.pathname,p=Object.fromEntries(u.searchParams);
 if(path==='/founder-photo'){
  const {company,name}=p;
  if(!company||!/^[a-z0-9-]{1,100}$/.test(company)||!name||name.length>120)return new Response(null,{status:404});
  const cached=await caches.default.match(request);if(cached)return cached;
  const page=await fetch('https://www.ycombinator.com/companies/'+company,{cf:{cacheEverything:true,cacheTtl:900}});
  let photo;
  await new HTMLRewriter().on('img[alt][src]',{element(el){
   if(el.getAttribute('alt')?.trim().toLowerCase()===name.trim().toLowerCase()){
    photo=el.getAttribute('src')?.replaceAll('&amp;','&');
   }
  }}).transform(page).arrayBuffer();
  let result;
  if(photo&&/^https:\/\/bookface-images\.s3(?:[.-][a-z0-9-]+)*\.amazonaws\.com\/avatars\//.test(photo)){
   const image=await fetch(photo);const type=image.headers.get('content-type')||'';
   if(image.ok&&type.startsWith('image/'))result=new Response(image.body,{headers:{'Content-Type':type,'Cache-Control':'public,max-age=604800'}});
  }
  result??=new Response(null,{status:404,headers:{'Cache-Control':'public,max-age=900'}});
  await caches.default.put(request,result.clone());return result;
 }
 if(path.startsWith('/company-icon/')){
  const domain=path.slice('/company-icon/'.length);
  if(domain.length>253||!/^(?:[a-z0-9-]+\.)+[a-z0-9-]+$/i.test(domain))return new Response(null,{status:404});
  const icon=await fetch('https://www.google.com/s2/favicons?sz=64&domain='+encodeURIComponent(domain),{cf:{cacheEverything:true,cacheTtl:86400}});
  const type=icon.headers.get('content-type')||'';
  if(!icon.ok||!type.startsWith('image/'))return new Response(null,{status:404,headers:{'Cache-Control':'public,max-age=3600'}});
  return new Response(icon.body,{headers:{'Content-Type':type,'Cache-Control':'public,max-age=86400'}});
 }
 if(path.startsWith('/api/stripe/'))return claimApi(request,env);
 if(path.startsWith('/api/discovery/')){
   const domain=decodeURIComponent(path.slice('/api/discovery/'.length));
   const [project,rounds,history,operating]=await env.DB.batch([
     env.DB.prepare('SELECT * FROM discovery_projects WHERE domain=?').bind(domain),
     env.DB.prepare('SELECT r.id,r.name,r.valuation,r.allocation-COALESCE((SELECT SUM(confirmed) FROM subscriptions WHERE round_id=r.id),0) AS available FROM shared_rounds r JOIN discovery_rounds d ON d.round_id=r.id WHERE d.domain=? AND r.listed=1 AND available>0 ORDER BY available DESC,r.id').bind(domain),
     env.DB.prepare('SELECT period,amount,source,basis FROM discovery_mrr_history WHERE domain=? ORDER BY period').bind(domain),
     env.DB.prepare('SELECT kind,month,amount,total,source,published FROM operating_metrics WHERE domain=? ORDER BY month DESC').bind(domain)
   ]);
   return project.results.length?json({project:project.results[0],rounds:rounds.results,history:history.results,operating:operating.results}):json({error:'Company not found'},404);
 }
 if(path==='/api/discovery')return discoveryResponse(env.DB);
if(path==='/auth-client.js')return new Response(AUTH_CLIENT,{headers:{'Content-Type':'text/javascript'}});
if(path==='/auth/session')return Response.json({error:'Email sign-in is paused.'},{status:403});
if(path==='/auth/signout'){
 if(request.method!=='POST'||request.headers.get('Origin')!==u.origin)return new Response('Forbidden',{status:403});
 let cookie='__Host-loka_identity=; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=0';
 if(path==='/auth/session'){const token=request.headers.get('Authorization')?.replace(/^Bearer /,'');const who=await authenticated(token);if(!who)return new Response('Invalid or expired login',{status:401});cookie='__Host-loka_identity='+token+'; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age='+Math.max(0,who.exp-Math.floor(Date.now()/1000))}
 return Response.json({ok:true},{headers:{'Cache-Control':'no-store','Set-Cookie':cookie}})
}
if(path==='/api/v1/public-rounds'&&request.method==='GET'){
 const {results}=await env.DB.prepare('SELECT r.id,r.name,r.sector,r.mrr,r.allocation,COALESCE(SUM(s.confirmed),0) AS confirmed FROM shared_rounds r LEFT JOIN subscriptions s ON s.round_id=r.id WHERE r.listed=1 GROUP BY r.id ORDER BY r.rowid DESC').all();
 return Response.json({currency:'USD',rounds:results},{headers:{'Cache-Control':'no-store'}});
}
if(path.startsWith('/api/rounds/'))return sharedApi(request,env.DB,path.slice(12));
if(path==='/'){
 const account=await siteAccount(request), scope=account?'loka-user-'+encodeURIComponent(account.id)+'-':'loka-market-';
 const html=HTML.replace('data-workspace="guest"','data-workspace="'+scope.replace(/[^A-Za-z0-9_%.-]/g,c=>'%'+c.charCodeAt(0).toString(16))+'"');
 return new Response(html,{headers:{'Content-Type':'text/html;charset=UTF-8','Cache-Control':'private, no-store'}})
}
if(path==='/market.js')return new Response(SCRIPT,{headers:{'Content-Type':'application/javascript'}});
if(path==='/llms.txt')return new Response('Loka market API. GET /api/v1/startups (USD cents), GET /api/v1/startups/{slug}, GET /api/ai/discovery, GET /api/ai. POST /api/mcp or /api/mcp/discovery.');
if(path==='/api/v1/startups')return json(await directoryTool(env.DB,'list_startups',p));
if(path.startsWith('/api/v1/startups/')){let item=await directoryTool(env.DB,'get_startup',{slug:path.split('/').pop()});return item?json({data:item}):json({error:'Unknown startup'},404)}
if(['/api/ai','/api/ai/discovery'].includes(path))return json(await directoryTool(env.DB,path.endsWith('discovery')?names[0]:names[1],{}));
if(['/api/mcp','/api/mcp/discovery'].includes(path)){if(request.method!=='POST')return json({error:'POST JSON-RPC requests'},405);let q;try{q=await request.json()}catch{return json({error:'Invalid JSON'},400)}if(!q||typeof q!=='object')return json({error:'Invalid request'},400);let allowed=path.endsWith('discovery')?names.slice(0,2):names,reply=x=>json({jsonrpc:'2.0',id:q.id,...x});if(q.method?.startsWith('notifications/'))return new Response(null,{status:202});if(q.method==='initialize')return reply({result:{protocolVersion:'2025-03-26',serverInfo:{name:'loka-market',version:'1.0'},capabilities:{tools:{}}}});if(q.method==='ping')return reply({result:{}});if(q.method==='tools/list')return reply({result:{tools:allowed.map(name=>({name,description:'Read Loka market data: '+name,inputSchema:{type:'object',properties:name==='get_startup'?{slug:{type:'string'}}:name==='render_startups'?{slugs:{type:'array',items:{type:'string'}}}:{},additionalProperties:true}}))}});if(q.method==='tools/call'&&allowed.includes(q.params?.name)){let value=await directoryTool(env.DB,q.params.name,q.params.arguments||{});return reply({result:{content:[{type:'text',text:JSON.stringify(value??'Unknown startup')}],isError:value===undefined}})}return reply({error:{code:-32601,message:'Unknown method or tool'}})}
return json({error:'Not found'},404)}};

const PRIVY_APP='cmmn4pr2v05400cjmn7csjfoc';
const keys=createRemoteJWKSet(new URL('https://auth.privy.io/api/v1/apps/'+PRIVY_APP+'/jwks.json'));
async function authenticated(token){
 if(!token||token.length>5000)return null;
 try{const {payload}=await jwtVerify(token,keys,{issuer:'privy.io',audience:PRIVY_APP,algorithms:['ES256'],requiredClaims:['sub','exp','iat']});return typeof payload.sub==='string'&&payload.sub.startsWith('did:privy:')?{id:payload.sub,email:'Loka account · '+payload.sub.slice(-8),exp:payload.exp}:null}catch{return null}
}
async function siteAccount(req){return authenticated(req.headers.get('Cookie')?.match(/(?:^|;\s*)__Host-loka_identity=([^;]+)/)?.[1])}
async function sharedApi(req,db,path){
 const reply=(data,status=200,headers={})=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store',...headers}});
 const post=req.method==='POST', id=()=>crypto.randomUUID(), money=v=>Number.isSafeInteger(v)&&v>0&&v<=1e12;
 if(post&&req.headers.get('Origin')!==new URL(req.url).origin)return reply({error:'Origin mismatch'},403);
 const guest=req.headers.get('Cookie')?.match(/(?:^|;\s*)__Host-loka_session=([\da-f-]{36})(?:;|$)/)?.[1];
 const account=await siteAccount(req), key=account?'account:'+account.id:guest;
 if(path==='session'&&post)return reply({ok:true},200,key?{}:{'Set-Cookie':'__Host-loka_session='+id()+'; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=31536000'});
 if(!key)return reply({error:'Allow first-party cookies to continue.'},401);
 const q=(sql,...v)=>db.prepare(sql).bind(...v);
 const avail="allocation-COALESCE((SELECT SUM(confirmed) FROM subscriptions WHERE round_id=shared_rounds.id),0)";
 const fields='listed,id,name,sector,description,mrr,valuation,allocation,'+avail+' AS available';
 try{
 let data={};if(post){try{data=await req.json()}catch{return reply({error:'Invalid request'},400)}}
 if(!account&&guest&&await q('SELECT 1 FROM account_claims WHERE guest=?',guest).first())return reply({error:'This workspace has been linked. Reload to open a fresh guest workspace.'},401,{'Set-Cookie':'__Host-loka_session=; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=0'});
 const saleFields='id,name,sector,description,mrr,asking,margin';
 if(path==='sales'&&!post)return reply({listings:(await q('SELECT '+saleFields+' FROM sale_pages WHERE active=1 ORDER BY rowid DESC').all()).results});
 if(path==='sales/publish'&&post){
   if(!['workspace_key','name','sector','description'].every(k=>typeof data[k]==='string'&&data[k].trim()&&data[k].length<=500)||!money(data.asking)||!Number.isFinite(data.mrr)||data.mrr<0||!Number.isFinite(data.margin)||data.margin>100)return reply({error:'Check listing details.'},400);
   return reply(await q('INSERT INTO sale_pages(id,owner,workspace_key,name,sector,description,mrr,asking,margin) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(owner,workspace_key) DO UPDATE SET name=excluded.name,sector=excluded.sector,description=excluded.description,mrr=excluded.mrr,asking=excluded.asking,margin=excluded.margin,active=1 RETURNING id',id(),key,data.workspace_key,data.name,data.sector,data.description,data.mrr,data.asking,data.margin).first());
 }
 if(path.startsWith('sales/')){
   const [,sid,action]=path.split('/');
   const item=await q('SELECT '+saleFields+',owner=? AS mine,active FROM sale_pages WHERE id=?',key,sid).first();
   if(!item||(!item.active&&!item.mine))return reply({error:'Listing unavailable.'},404);
   if(!post&&!action)return reply({item,inquiries:item.mine?(await q('SELECT email,message,created FROM sale_inquiries WHERE listing=? ORDER BY created DESC',sid).all()).results:[]});
   if(post&&item.mine&&action==='withdraw'){await q('UPDATE sale_pages SET active=0 WHERE id=? AND owner=?',sid,key).run();return reply({ok:true})}
   if(post&&!item.mine&&action==='inquire'&&item.active){
    if(typeof data.email!=='string'||data.email.length>254||!/^\S+@\S+\.\S+$/.test(data.email)||typeof data.message!=='string'||!data.message.trim()||data.message.length>2000)return reply({error:'Enter an email and inquiry.'},400);
    await q('INSERT INTO sale_inquiries VALUES(?,?,?,?,?,?) ON CONFLICT(listing,buyer) DO UPDATE SET email=excluded.email,message=excluded.message,created=excluded.created',id(),sid,key,data.email.trim(),data.message.trim(),new Date().toISOString()).run();return reply({ok:true});
   }
   return reply({error:'Action unavailable.'},403)
 }
 if(path==='account'&&!post){
   const archives=account?(await q('SELECT drafts,claimed_at FROM account_claims WHERE account=? ORDER BY claimed_at DESC',key).all()).results:[];
   return reply({email:account?.email||null,canClaim:!!(account&&guest),archives:archives.map(a=>({at:a.claimed_at,projects:JSON.parse(a.drafts)}))})
 }
 if(path==='claim-account'&&post){
   if(!account||!guest)return reply({error:'Sign in from the original browser to link its records.'},403);
   const drafts=data.projects;
   if(!Array.isArray(drafts)||drafts.length>1000||drafts.some(p=>typeof p?.name!=='string'||p.name.length>150||typeof p.sector!=='string'||p.sector.length>150||typeof p.description!=='string'||p.description.length>500||!Number.isFinite(p.mrr)||p.mrr<0))return reply({error:'Invalid draft profiles.'},400);
   const clear={'Set-Cookie':'__Host-loka_session=; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=0'};
   const prior=await q('SELECT account FROM account_claims WHERE guest=?',guest).first();
   if(prior)return prior.account===key?reply({ok:true},200,clear):reply({error:'Workspace already linked.'},403);
   try{await db.batch([
     q('INSERT INTO account_claims(guest,account,drafts) VALUES(?,?,?)',guest,key,JSON.stringify(drafts.map(({name,sector,description,mrr})=>({name,sector,description,mrr})))),
     q("UPDATE shared_rounds SET owner=?,client_key=?||':'||client_key WHERE owner=?",key,guest,guest),
     q('UPDATE subscriptions SET investor=? WHERE investor=?',key,guest)
   ])}catch{return reply({error:'Could not merge this workspace. Existing records were preserved. Check for overlapping subscriptions.'},409)}
   return reply({ok:true},200,clear)
 }
 if(path==='publish'&&post){
   if(!['name','sector','description','client_key'].every(k=>typeof data[k]==='string'&&data[k].trim()&&data[k].length<=500)||!money(data.valuation)||!money(data.allocation)||!(data.mrr===0||money(data.mrr)))return reply({error:'Check company details and round amounts.'},400);
   const existing=data.roundId?await q('SELECT client_key FROM shared_rounds WHERE id=? AND owner=?',String(data.roundId),key).first():null;
   if(data.roundId&&!existing)return reply({error:'Round access denied'},403);
   const r=await q('INSERT INTO shared_rounds(id,owner,client_key,name,sector,description,mrr,valuation,allocation) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(owner,client_key) DO UPDATE SET valuation=excluded.valuation,allocation=excluded.allocation,mrr=excluded.mrr WHERE excluded.allocation>=shared_rounds.allocation-('+avail+') RETURNING id',id(),key,existing?.client_key||data.client_key,data.name,data.sector,data.description,data.mrr,data.valuation,data.allocation).first();
   return r?reply(r):reply({error:'Allocation is below already confirmed funds.'},409)
 }
 if(path==='market'&&!post)return reply({rounds:(await q('SELECT '+fields+' FROM shared_rounds WHERE listed=1 ORDER BY rowid DESC').all()).results});
 if(path==='mine'&&!post){return reply({rounds:(await q('SELECT '+fields+' FROM shared_rounds WHERE owner=? ORDER BY rowid DESC',key).all()).results,requests:(await q('SELECT s.round_id,s.amount,s.confirmed,COALESCE((SELECT SUM(received_cents) FROM payment_receipts WHERE subscription_id=s.id),0)/100.0 AS received,r.name FROM subscriptions s JOIN shared_rounds r ON s.round_id=r.id WHERE s.investor=? ORDER BY s.rowid DESC',key).all()).results})}
 const [rid,action]=path.split('/');
 const round=await q('SELECT '+fields+',owner=? AS is_owner FROM shared_rounds WHERE id=?',key,rid).first();if(!round)return reply({error:'Round not found'},404);
 const subFields='id,amount,question,confirmed,instructions';
 if(!action&&!post){
   const requests=round.is_owner?(await q('SELECT '+subFields+' FROM subscriptions WHERE round_id=? ORDER BY rowid DESC',rid).all()).results:[];
   const mine=await q('SELECT '+subFields+' FROM subscriptions WHERE round_id=? AND investor=?',rid,key).first();
   const receipts=(await q('SELECT p.id,p.subscription_id,p.amount_cents,p.received_cents,p.reference,p.instructions,p.submitted_at,p.reviewed_at FROM payment_receipts p JOIN subscriptions s ON s.id=p.subscription_id WHERE s.round_id=? AND (?=1 OR s.investor=?) ORDER BY p.rowid DESC',rid,round.is_owner,key).all()).results;
   return reply({round,requests,mine,receipts})
 }
 if(action==='arrange'&&post&&round.is_owner){
   const instructions=String(data.instructions||'').trim();
   if(!instructions||instructions.length>1200)return reply({error:'Enter payment instructions (up to 1,200 characters).'},400);
   const r=await q('UPDATE subscriptions SET instructions=? WHERE id=? AND round_id=? AND confirmed>0',instructions,String(data.id),rid).run();
   return r.meta.changes?reply({ok:true}):reply({error:'Allocation required.'},409)
 }
 if(action==='proof'&&post&&!round.is_owner){
   const amount=data.cents,reference=String(data.reference||'').trim(),content=data.content;
   if(!Number.isSafeInteger(amount)||amount<1||!reference||reference.length>120||typeof content!=='string'||content.length>350000||!content.length||!/^[A-Za-z0-9+/]+={0,2}$/.test(content))return reply({error:'Check amount, reference and file (maximum 256 KB).'},400);
   let raw;try{raw=atob(content)}catch{return reply({error:'Invalid file'},400)}
   const type=raw.startsWith('%PDF-')?'application/pdf':raw.startsWith('\x89PNG\r\n\x1a\n')?'image/png':raw.startsWith('\xff\xd8\xff')?'image/jpeg':null;
   if(raw.length>262144||!type)return reply({error:'Choose a PDF, PNG or JPEG up to 256 KB.'},400);
   const r=await q("INSERT OR IGNORE INTO payment_receipts(id,subscription_id,amount_cents,reference,instructions,file_type,content) SELECT ?,id,?,?,instructions,?,? FROM subscriptions WHERE round_id=? AND investor=? AND instructions<>'' AND confirmed*100-COALESCE((SELECT SUM(received_cents) FROM payment_receipts WHERE subscription_id=subscriptions.id),0)>=?",id(),amount,reference,type,content,rid,key,amount).run();
   return r.meta.changes?reply({ok:true}):reply({error:'Refresh to check the remaining amount or pending proof.'},409)
 }
 if(action==='document'&&!post){
   const file=await q('SELECT p.content,p.file_type FROM payment_receipts p JOIN subscriptions s ON s.id=p.subscription_id WHERE p.id=? AND s.round_id=? AND (?=1 OR s.investor=?)',path.split('/')[2]||'',rid,round.is_owner,key).first();
   if(!file)return reply({error:'File unavailable'},404);
   const ext={'application/pdf':'pdf','image/png':'png','image/jpeg':'jpg'}[file.file_type];
   return new Response(Uint8Array.from(atob(file.content),c=>c.charCodeAt(0)),{headers:{'Content-Type':'application/octet-stream','Content-Disposition':'attachment; filename="payment-proof.'+ext+'"','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}})
 }
 if(action==='receipt'&&post&&round.is_owner){
   if(!Number.isSafeInteger(data.cents)||data.cents<0)return reply({error:'Enter the amount verified in the receiving account.'},400);
   const r=await q('UPDATE payment_receipts SET received_cents=?,reviewed_at=CURRENT_TIMESTAMP WHERE id=? AND received_cents IS NULL AND amount_cents>=? AND subscription_id IN(SELECT id FROM subscriptions WHERE round_id=?)',data.cents,String(data.id),data.cents,rid).run();
   return r.meta.changes?reply({ok:true}):reply({error:'Proof already reviewed or amount exceeds the submission.'},409)
 }
 if(action==='visibility'&&post&&round.is_owner&&typeof data.listed==='boolean'){await q('UPDATE shared_rounds SET listed=? WHERE id=? AND owner=?',Number(data.listed),rid,key).run();return reply({ok:true})}
 if(action==='apply'&&post&&!round.is_owner){
 if(!money(data.amount)||typeof data.question!=='string'||data.question.length>300)return reply({error:'Check your requested amount or question.'},400);
 const result=await q('INSERT INTO subscriptions(id,round_id,investor,amount,question) SELECT ?,id,?,?,? FROM shared_rounds WHERE id=? AND '+avail+'>=? ON CONFLICT(round_id,investor) DO NOTHING',id(),key,data.amount,data.question,rid,data.amount).run();
 return result.meta.changes?reply({ok:true}):reply({error:'Already submitted or insufficient remaining allocation. Refresh the round.'},409)}
 if(action==='confirm'&&post&&round.is_owner){
 const amount=data.amount===undefined?null:data.amount;
 if(data.amount!==undefined&&!money(amount))return reply({error:'Enter a positive whole-dollar allocation.'},400);
 const result=await q('UPDATE subscriptions SET confirmed=COALESCE(?1,amount) WHERE id=?2 AND round_id=?3 AND confirmed=0 AND COALESCE(?1,amount)<=amount AND COALESCE(?1,amount)<=(SELECT '+avail+' FROM shared_rounds WHERE id=?3)',amount,String(data.id),rid).run();
 return result.meta.changes?reply({ok:true}):reply({error:'Check the requested amount and remaining round balance, or refresh if already confirmed.'},409)}
 return reply({error:'Action unavailable'},403)
 }catch{return reply({error:'Shared records are temporarily unavailable.'},503)}
}
