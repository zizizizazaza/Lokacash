const feed = 'https://trustmrr.com/api/ai/discovery';
const zone = 'Asia/Shanghai';
export const localDay = time => new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(time));

function publicSite(input) {
  const url = new URL(input);
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      !/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(url.hostname) ||
      /(?:^|\.)(?:localhost|local|internal|test|example|nip\.io|sslip\.io|trustmrr\.com|linktr\.ee)$/i.test(url.hostname)) throw Error('Unsupported site');
  return url;
}
function identity(url) {
  if (url.hostname === 'apps.apple.com') return url.pathname.match(/id(\d+)\/?$/)?.[0]?.replace('/','');
  if (['play.google.com','github.com','notion.so'].includes(url.hostname)) return null;
  return url.hostname.replace(/^www\./,'');
}
function clean(s) {
  return (s||'').replace(/<[^>]*>/g,' ').replace(/&amp;/gi,'&').replace(/&quot;/gi,'"').replace(/&apos;/gi,"'").replace(/&nbsp;/gi,' ').replace(/&#(x[0-9a-f]+|[0-9]+);/gi,(entity,digits)=>{
    const n=digits[0].toLowerCase()==='x'?parseInt(digits.slice(1),16):Number(digits);
    return n>0 && n<=0x10ffff && !(n>=0xd800 && n<=0xdfff)?String.fromCodePoint(n):entity;
  }).replace(/\s+/g,' ').trim();
}
function retryError(response) {
  const error = new Error('Website returned HTTP ' + response.status);
  const value = response.headers.get('Retry-After')?.trim();
  if (value) {
    const timestamp = /^\d+$/.test(value) ? Date.now() + Number(value) * 1000 : Date.parse(value);
    if (Number.isSafeInteger(timestamp) && timestamp < 8.64e15) error.retryAt = timestamp;
  }
  return error;
}
export async function inspect(input) {
  let url=publicSite(input);
  for(let redirect=0;redirect<4;redirect++){
    const response=await fetch(url,{redirect:'manual',signal:AbortSignal.timeout(9000),headers:{Accept:'text/html'}});
    if(response.status>=300 && response.status<400){await response.body?.cancel();url=publicSite(new URL(response.headers.get('location'),url));continue}
    if([403,408,425,429].includes(response.status) || response.status>=500){await response.body?.cancel();throw retryError(response)}
    if(!response.ok || !response.headers.get('content-type')?.includes('text/html')){await response.body?.cancel();return}
    const reader=response.body.getReader(), decoder=new TextDecoder();let html='',size=0;
    try{while(size<180000 && !/<\/head>/i.test(html)){const {done,value}=await reader.read();if(done)break;size+=value.length;html+=decoder.decode(value,{stream:true})}}finally{await reader.cancel()}
    const meta={};
    for(const [tag] of html.matchAll(/<meta\b[^>]*>/gi)){
      const attrs=Object.fromEntries([...tag.matchAll(/([\w:-]+)\s*=\s*(["'])(.*?)\2/gs)].map(m=>[m[1].toLowerCase(),clean(m[3])]));
      if(attrs.content)meta[attrs.property||attrs.name]=attrs.content;
    }
    const title=clean(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]);
    const description=meta.description||meta['og:description']||'';
    const evidence=title+' '+description;
    if(!/\b(?:AI|LLMs?|artificial intelligence|machine learning|agentic|AI[- ]agents?)\b/i.test(evidence) || !description) return;
    const domain=identity(url);if(!domain)return;
    const name=meta['og:site_name']||meta['application-name']||title.split(/\s+[|–—-]\s+/)[0]||domain;
    url.hash='';url.search='';
    let founder=null;
    for(const match of html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)){
      try{
        const doc=JSON.parse(match[1]);
        for(const org of [doc,...(Array.isArray(doc)?doc:[]),...(Array.isArray(doc['@graph'])?doc['@graph']:[])]){
          if(!['Organization','Corporation'].includes(org?.['@type']) || !org.url || identity(publicSite(org.url))!==domain)continue;
          const people=[org.founder].flat().filter(p=>p?.['@type']==='Person' && typeof p.name==='string');
          if(people.length)founder=people.map(p=>p.name).join(', ').slice(0,160);
        }
      }catch{}
    }
    if(domain==='rewritebar.com' && /I’m Mathias/.test(clean(html)))founder='Mathias';
    return {founder,domain,name:name.slice(0,100),category:/\bagent(?:s|ic)?\b/i.test(evidence)?'AI agents':'AI products',description:description.split(/\s+/).slice(0,24).join(' ')+(description.split(/\s+/).length>24?'…':''),url:url.href};
  }
}
export async function syncDiscovery(db){
  const now=Date.now(),stamp=new Date(now).toISOString();
  const sources=[['TrustMRR',async()=>{
    const res=await fetch(feed,{signal:AbortSignal.timeout(15000)});
    if(!res.ok)throw Error('Discovery feed '+res.status);
    const rows=(await res.json()).recentlyAddedStartups;
    if(!Array.isArray(rows)||!rows.length)throw Error('Empty discovery feed');
    return rows.filter(r=>r.website&&!r.stealthMode).map(r=>r.website);
  }]];
  const board='https://mszmj.com/board/';
  const checked=await db.prepare("SELECT MAX(checked_at) AS last FROM discovery_checks WHERE candidates<0").first();
  if(!checked?.last || now-Date.parse(checked.last)>=86400000)sources.push(['闷声赚美金',async()=>{
    const res=await fetch(board,{signal:AbortSignal.timeout(15000)});
    if(!res.ok)throw Error('Directory '+res.status);
    const html=await res.text();
    const domains=[...html.matchAll(/href="\/s\/([a-z0-9.-]+)\/"/gi)].map(m=>'https://mszmj.com/s/'+m[1]+'/');
    if(!domains.length)throw Error('No directory domains');
    return domains;
  }]);
  const errors=[];
  for(const [source,read] of sources){
    try{
      const urls=[...new Set((await read()).flatMap(v=>{try{return [publicSite(v).href]}catch{return []}}))];
      if(urls.length)await db.batch(urls.map(url=>db.prepare('INSERT OR IGNORE INTO discovery_queue(url,source) VALUES(?,?)').bind(url,source)));
      if(source!=='TrustMRR')await db.prepare('INSERT OR IGNORE INTO discovery_checks VALUES(?, -1,0)').bind(stamp).run();
    }catch(error){errors.push(source+' '+error.message)}
  }
  // Reserve work for both feeds. Pending sites survive rotation out of a snapshot.
  let count=0,failures=0;
  for(const source of ['TrustMRR','闷声赚美金']){
    const {results}=await db.prepare('SELECT url,attempts FROM discovery_queue WHERE source=? AND due<=? ORDER BY due,url LIMIT 6').bind(source,now).all();
    for(const row of results){
      let due=now+30*86400000;
      const writes=[];
      let domain=null, retry=false;
      try{
        let website=row.url;
        if(source==='闷声赚美金'){
          const profile=await fetch(row.url,{signal:AbortSignal.timeout(9000)});
          if(!profile.ok)throw retryError(profile);
          website=(await profile.text()).match(/<a\b[^>]*href="(https:\/\/[^"]+)"[^>]*>\s*官网/i)?.[1];
        }
        const p=website && await inspect(website);
        if(p){
          domain=p.domain;
          writes.push(db.prepare('INSERT INTO discovery_projects(domain,name,category,description,url,added_at,founder,founder_source) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(domain) DO UPDATE SET founder=COALESCE(discovery_projects.founder,excluded.founder),founder_source=COALESCE(discovery_projects.founder_source,excluded.founder_source)').bind(p.domain,p.name,p.category,p.description,p.url,stamp,p.founder,p.founder?p.url:null));
        }
      }catch(error){retry=true;failures++;due=Math.max(error?.retryAt||0,now+Math.min(86400000,900000*2**Math.min(row.attempts,7)))}
      writes.push(db.prepare('UPDATE discovery_queue SET due=?,attempts=? WHERE url=?').bind(due,retry?row.attempts+1:0,row.url));
      // D1 runs the audit and the project upsert in one transaction.
      writes.unshift(db.prepare(`INSERT INTO discovery_outcomes(started_at,source,url,domain,outcome)
        VALUES(?,?,?,?,CASE WHEN ? THEN 'retry' WHEN ? IS NULL THEN 'skipped'
        WHEN EXISTS(SELECT 1 FROM discovery_projects WHERE domain=?) THEN 'existing' ELSE 'added' END)`)
        .bind(stamp,source,row.url,domain,Number(retry),domain,domain));
      await db.batch(writes);count++;
    }
  }
  if(errors.length)throw Error(errors.join(', '));
  await db.prepare('INSERT OR REPLACE INTO discovery_checks VALUES(?,?,?)').bind(new Date().toISOString(),count,failures).run();
}
export async function discoveryResponse(db){
  const [projects,checks]=await db.batch([db.prepare('SELECT domain,name,category,description,url,added_at,country_code,location_label,location_source,founder,founder_source,mrr,growth,metric_source,metric_date,growth_period, (SELECT h.basis FROM discovery_mrr_history h WHERE h.domain=p.domain AND h.amount=p.mrr AND h.source=p.metric_source AND h.period IN (substr(p.metric_date,1,10),substr(p.metric_date,1,7)) ORDER BY h.period DESC LIMIT 1) AS metric_basis FROM discovery_projects p ORDER BY added_at DESC,name COLLATE NOCASE'),db.prepare('SELECT * FROM discovery_checks WHERE candidates>=0 ORDER BY checked_at DESC LIMIT 1')]);
  return Response.json({projects:projects.results,today:localDay(Date.now()),lastCheck:checks.results[0]?.checked_at||null},{headers:{'Cache-Control':'no-store'}});
}

// Enable only for the specific profiles covered by the publisher's display agreement.
export async function syncLicensedProfiles(db, slugs){
  if(!slugs)return;
  for(const slug of slugs.split(',').map(s=>s.trim()).filter(s=>/^[a-z0-9-]+$/.test(s))){
    const source='https://trustmrr.com/startup/'+slug;
    const response=await fetch(source+'.md',{signal:AbortSignal.timeout(10000)});
    if(!response.ok)continue;
    const profile=(await response.text()).split('## Recommended')[0];
    const site=profile.match(/^- Website: \[(https:\/\/[^\]]+)\]/m)?.[1];
    if(!site)continue;
    const domain=identity(publicSite(site));
    const stamp=profile.match(/^- Revenue (?:data )?last synced: (\S+)/m)?.[1];
    if(!stamp || !Number.isFinite(Date.parse(stamp)))continue;
    const amount=profile.match(/^- Current MRR: \$([\d,]+(?:\.\d+)?)\s*$/m);
    const growth=profile.match(/^- Last 30 days MRR growth: ([+-]?[\d,]+(?:\.\d+)?)%\s*$/m);
    const founder=profile.match(/^- Founder: \[([^\]]+)\]/m)?.[1];
    const number=match=>match?Number(match[1].replaceAll(',','')):null;
    await db.prepare('UPDATE discovery_projects SET mrr=?,growth=?,metric_date=?,metric_source=?,founder=COALESCE(founder,?),founder_source=COALESCE(founder_source,?) WHERE domain=? AND NOT EXISTS (SELECT 1 FROM stripe_sources WHERE domain=discovery_projects.domain) AND (metric_date IS NULL OR metric_date<=?)').bind(number(amount),number(growth),stamp,source,founder||null,founder?source:null,domain,stamp).run();
  }
}
