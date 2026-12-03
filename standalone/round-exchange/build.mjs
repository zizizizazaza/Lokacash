import fs from 'node:fs';
import {build} from 'esbuild';
const read=p=>fs.readFileSync(p,'utf8');
const client=await build({entryPoints:['src/privy-client.mjs'],bundle:true,minify:true,write:false,format:'esm'});
fs.mkdirSync('dist/server',{recursive:true});
const marketStyles=read('src/home.css').replace(/PLEX_(400|500|600)/g,(_,weight)=>fs.readFileSync('src/fonts/plex-'+weight+'.woff2').toString('base64'));
const sources={HTML:read('src/index.html').replace('/* HOME_THEME */',()=>marketStyles).replace('RANKING_COVER_DATA',fs.readFileSync('src/ranking-cover.webp').toString('base64')),SCRIPT:read('src/market.js'),AUTH_CLIENT:client.outputFiles[0].text};
fs.writeFileSync('dist/server/index.js',Object.entries(sources).map(([name,value])=>'const '+name+'='+JSON.stringify(value)+';').join('\n')+'\n'+read('src/server.mjs'));

fs.copyFileSync('src/discovery.mjs','dist/server/discovery.mjs');

fs.copyFileSync('src/open-metrics.mjs','dist/server/open-metrics.mjs');
fs.copyFileSync('src/stripe.mjs','dist/server/stripe.mjs');
