import { createReadStream, statSync } from "node:fs";
import { Readable } from "node:stream";

export function videoResponse(req:Request,file:string){
  const size=statSync(file).size;
  const range=req.headers.get("range");
  const headers=new Headers({"Content-Type":"video/mp4","Accept-Ranges":"bytes","Cache-Control":"private, no-store","Vary":"Cookie","X-Content-Type-Options":"nosniff"});
  let start=0,end=size-1;
  if(range){
    const match=/^bytes=(\d*)-(\d*)$/.exec(range);
    if(match?.[1]){start=Number(match[1]);if(match[2])end=Math.min(end,Number(match[2]));}
    else if(match?.[2])start=Math.max(0,size-Number(match[2]));
    else start=size;
    if(start>end){headers.set("Content-Range","bytes */"+size);return new Response(null,{status:416,headers});}
    headers.set("Content-Range","bytes "+start+"-"+end+"/"+size);
  }
  headers.set("Content-Length",String(end-start+1));
  const stream=Readable.toWeb(createReadStream(file,{start,end})) as ReadableStream<Uint8Array>;
  return new Response(stream,{status:range?206:200,headers});
}
