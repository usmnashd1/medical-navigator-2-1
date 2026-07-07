'use strict';

const http=require('node:http');
let server=null; let timer=null;

function startHealthServer() {
  if(server)return server;
  const port=Number(process.env.PORT||3000);
  server=http.createServer((req,res)=>{
    res.writeHead(req.url==='/health'||req.url==='/'?200:404,{'content-type':'application/json','cache-control':'no-store'});
    res.end(JSON.stringify({ok:true,service:'research-navigator',version:'2.1.0',uptime:Math.floor(process.uptime()),time:new Date().toISOString()}));
  });
  server.on('error',e=>console.error('Health server error:',e.message||e));
  server.listen(port,'0.0.0.0',()=>console.log(`Health server listening on ${port}`));
  const target=String(process.env.SELF_PING_URL||'').trim();
  if(target){const interval=Math.max(60000,Number(process.env.SELF_PING_INTERVAL_MS||240000));timer=setInterval(async()=>{const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),10000);try{await fetch(target,{signal:controller.signal,headers:{'user-agent':'Research-Navigator-Self-Ping/2.1'}});}catch(e){console.warn('Self-ping failed:',e.message||e);}finally{clearTimeout(timeout);}},interval);timer.unref?.();}
  return server;
}

async function stopHealthServer(){if(timer)clearInterval(timer);timer=null;if(server)await new Promise(resolve=>server.close(resolve));server=null;}
module.exports={startHealthServer,stopHealthServer};
