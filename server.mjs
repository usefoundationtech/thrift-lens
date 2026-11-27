import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
const page = await readFile(new URL('./index.html', import.meta.url));
const key = process.env.SERPAPI_KEY;
const demo = process.env.DEMO === '1';
const samples = [
  {title:'Vintage amber glass pitcher', source:'Demo dealer', price:'$45'},
  {title:'Amber pressed glass jug', source:'Demo shop', price:'$32'}
];
const recent = [];
let active = 0;

async function request(url, options) {
  const response = await fetch(url, {...options, signal:AbortSignal.timeout(15000)});
  const data = await response.json();
  if (!response.ok || data.error) throw new Error('Provider request failed');
  return data;
}

export async function handleRequest(req,res) {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  const json = (status, value) => {
    res.writeHead(status, {'Content-Type':'application/json','Cache-Control':'no-store'});
    res.end(JSON.stringify(value));
  };
  if (req.method === 'GET' && pathname === '/') {
    res.writeHead(200, {'Content-Type':'text/html; charset=utf-8'});
    return res.end(page);
  }
  if (req.method === 'GET' && pathname === '/status') return json(200,{demo,ready:demo || Boolean(key)});
  if (req.method !== 'POST' || pathname !== '/match') return json(404,{error:'Page not found.'});
  if (!demo && !key) return json(503,{error:'Live search needs a SerpApi key.'});
  if (req.headers['content-type'] !== 'image/jpeg') return json(415,{error:'Expected a JPEG crop.'});
  while (recent.length && Date.now()-recent[0]>60000) recent.shift();
  if (active >= 2 || recent.length >= 12) return json(429,{error:'Search limit reached. Try again shortly.'});
  recent.push(Date.now());
  active++;
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 500000) return json(413,{error:'Camera crop is too large.'});
      chunks.push(chunk);
    }
    const image = Buffer.concat(chunks);
    if (image[0] !== 255 || image[1] !== 216) return json(400,{error:'Invalid JPEG crop.'});
    if (demo) return json(200,{matches:samples});
    const form = new FormData();
    form.set('api_key',key);
    form.set('image',new Blob([image],{type:'image/jpeg'}),'item.jpg');
    const upload = await request('https://serpapi.com/image',{method:'POST',body:form});
    if (!upload.image_id) throw new Error('Upload failed');
    const query = new URLSearchParams({engine:'google_lens',type:'visual_matches',image_id:upload.image_id,api_key:key});
    const result = await request('https://serpapi.com/search.json?'+query);
    const matches = (result.visual_matches ?? []).filter(item => item.title).map(item => ({
      title:item.title, source:item.source, price:item.price?.value, link:item.link, image:item.thumbnail
    }));
    json(200,{matches});
  } catch {
    json(502,{error:'Visual search is temporarily unavailable.'});
  } finally {
    active--;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  createServer(handleRequest).listen(process.env.PORT || 3000);
}


export default handleRequest;
