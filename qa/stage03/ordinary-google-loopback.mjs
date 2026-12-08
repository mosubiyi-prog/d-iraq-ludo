// Loopback bridge for a debug run only. No cloud export, same command worker.
import {createServer} from 'node:http';
import {once} from 'node:events';
import {bindOrdinaryGoogleCommands} from './ordinary-google-commands.mjs';

export async function serveOrdinaryGoogleCommands(dependencies,{port=8764}={}){
  const dispatch=bindOrdinaryGoogleCommands(dependencies);
  const server=createServer({maxHeaderSize:12288,requestTimeout:20000},async (req,res)=>{
    const send=(status,result)=>res.writeHead(status,{
      'content-type':'application/json','cache-control':'no-store',
    }).end(JSON.stringify(result));
    if(req.method!=='POST'||req.url!=='/section-command')return send(404,{error:'not-found'});
    if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']??'')){
      return send(415,{error:'invalid-content-type'});
    }
    const idToken=/^Bearer ([^ ]+)$/.exec(req.headers.authorization??'')?.[1];
    if(!idToken)return send(401,{error:'sign-in-required'});
    try {
      const chunks=[];
      let size=0;
      for await (const data of req){
        size+=data.length;
        if(size>4096)return send(413,{error:'too-large'});
        chunks.push(data);
      }
      let command;
      try { command=JSON.parse(Buffer.concat(chunks).toString('utf8')); }
      catch (_) { return send(400,{error:'invalid-command'}); }
      return send(200,await dispatch({idToken,command}));
    } catch(error) {
      const unauthorized=['commands-sign-in-required','commands-google-required'].includes(error.code);
      return send(unauthorized?401:409,{error:unauthorized?'sign-in-required':'command-held'});
    }
  });
  server.listen(port,'127.0.0.1');
  await once(server,'listening');
  return server;
}
