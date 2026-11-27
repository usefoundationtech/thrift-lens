import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {francAll} from 'franc-min';
import {waitUntil} from '@vercel/functions';
import {lookupSoldComps,soldCompsEnabled} from './sold-comps.mjs';
import {ebayEnabled,mergeEbayListings,searchEbayByImage} from './ebay.mjs';
import {fingerprint,findSharedMatch,readIndex,saveSharedMatch,sharedIndexEnabled} from './shared-index.mjs';
const page = await readFile(new URL('./index.html', import.meta.url));
const key = process.env.SERPAPI_KEY;
const demo = process.env.DEMO === '1';
const samples = [
  {title:'Vintage amber glass pitcher', source:'Demo dealer', price:'$45.00', condition:'Used'},
  {title:'Amber glass pitcher vintage', source:'Demo market', price:'$38.00', condition:'Good'},
  {title:'Vintage amber glass pitcher', source:'Demo shop', price:'$52.00'},
  {title:'Vintage green glass pitcher', source:'Demo dealer', price:'$32.00', condition:'Used'},
  {title:'Amber pressed glass jug', source:'Demo market', price:'$29.00', condition:'Fair'}
];
const recent = [];
let active = 0;

const usd = new Intl.NumberFormat('en-US', {style:'currency',currency:'USD'});
const dollarPrice = /^(?:US\s*\$|USD\s*|\$)?\s*(\d[\d,]*(?:\.\d{1,2})?)\s*(?:USD)?\s*\*?$/i;

function localizeMatches(items) {
  return items.flatMap(item => {
    if (typeof item.title !== 'string' || !item.title.trim()) return [];
    const [[language, score], [, runnerUp] = []] = francAll(item.title, {minLength: 25});
    if (language !== 'eng' && language !== 'und' && (runnerUp === undefined || score - runnerUp > .06)) return [];

    let price;
    if (item.price) {
      const currency = item.price.currency?.trim().toUpperCase();
      const value = item.price.value?.trim() ?? '';
      const amount = value.match(dollarPrice);
      const explicitUsd = currency === 'USD' || currency === 'US$' || /^(?:US\s*\$|USD\b)|\bUSD\s*\*?$/i.test(value);
      // The U.S. feed can use a bare dollar sign for dollar-denominated offers.
      if (!amount || (!explicitUsd && (currency !== '$' || !value.startsWith('$')))) return [];
      if (currency && !['USD','US$','$'].includes(currency)) return [];
      const number = Number(amount[1].replaceAll(',',''));
      if (!Number.isFinite(number)) return [];
      price = usd.format(number);
    }
    return [{title:item.title, source:item.source, price, condition:typeof item.condition === 'string' ? item.condition.trim() || undefined : undefined, link:item.link, image:item.thumbnail}];
  });
}

class LensFailure extends Error {
  constructor(stage,status) {
    super('SerpApi ' + stage + ' HTTP ' + status);
    this.status = status;
  }
}

async function request(url, options, signal, stage) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await fetch(url,{...options,signal});
    if ([500,502,503,504].includes(response.status) && attempt === 0) {
      await response.body?.cancel();
      continue;
    }
    if (!response.ok) throw new LensFailure(stage,response.status);
    const data = await response.json();
    if (data.error) throw new LensFailure(stage,response.status);
    return data;
  }
}

async function searchLens(image,signal,res) {
  const form = new FormData();
  form.set('api_key',key);
  form.set('image',new Blob([image],{type:'image/jpeg'}),'item.jpg');
  const uploadStarted = performance.now();
  const upload = await request('https://serpapi.com/image',{method:'POST',body:form},signal,'upload');
  const searchStarted = performance.now();
  if (!upload.image_id) throw new Error('Upload failed');
  const query = new URLSearchParams({engine:'google_lens',type:'visual_matches',hl:'en',country:'us',image_id:upload.image_id,api_key:key,
    json_restrictor:'error,visual_matches[].{title,source,link,thumbnail,condition,price.{value,currency}}'});
  const result = await request('https://serpapi.com/search.json?'+query,undefined,signal,'search');
  const searchFinished = performance.now();
  res.setHeader('Server-Timing', 'image-upload;dur=' + Math.round(searchStarted-uploadStarted) + ', lens;dur=' + Math.round(searchFinished-searchStarted));
  return localizeMatches(result.visual_matches ?? []);
}

export async function handleRequest(req,res) {
  const {pathname,searchParams} = new URL(req.url, 'http://localhost');
  const json = (status, value) => {
    res.writeHead(status, {'Content-Type':'application/json','Cache-Control':'no-store'});
    res.end(JSON.stringify(value));
  };
  if (req.method === 'GET' && pathname === '/') {
    res.writeHead(200, {'Content-Type':'text/html; charset=utf-8'});
    return res.end(page);
  }
  if (req.method === 'GET' && pathname === '/status') {
    const status = {demo,ready:demo || Boolean(key) || ebayEnabled,sharedIndex:!demo && sharedIndexEnabled,ebayConfigured:!demo && ebayEnabled,soldCompsConfigured:!demo && soldCompsEnabled};
    if (status.sharedIndex && searchParams.get('check') === 'index') {
      status.indexReachable = await readIndex(AbortSignal.timeout(1800)).then(() => true, () => false);
    }
    return json(200,status);
  }
  if (req.method === 'GET' && pathname === '/sold-comps' && !demo) {
    const {status,body} = await lookupSoldComps(searchParams.get('q'));
    return json(status,body);
  }
  if (req.method !== 'POST' || pathname !== '/match') return json(404,{error:'Page not found.'});
  if (req.headers['content-type'] !== 'image/jpeg') return json(415,{error:'Expected a JPEG crop.'});
  while (recent.length && Date.now()-recent[0]>60000) recent.shift();
  if (active >= 2 || recent.length >= 12) return json(429,{error:'Search limit reached. Try again shortly.'});
  recent.push(Date.now());
  active++;
  const disconnected = new AbortController();
  res.once('close', () => disconnected.abort());
  const signal = AbortSignal.any([disconnected.signal, AbortSignal.timeout(20000)]);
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
    const ebaySearch = searchEbayByImage(image,signal).catch(error => {
      if (!signal.aborted) console.warn('eBay lookup skipped:',error.message);
      return null;
    });
    const signature = sharedIndexEnabled ? fingerprint(image) : null;
    if (signature) {
      const indexStart = performance.now();
      try {
        const index = await readIndex(AbortSignal.any([signal,AbortSignal.timeout(700)]));
        const shared = findSharedMatch(index.entries,signature);
        if (shared) {
          res.setHeader('Server-Timing','shared-index;dur=' + Math.round(performance.now()-indexStart));
          const ebay = await ebaySearch;
          return json(200,{matches:mergeEbayListings(shared.matches,ebay ?? []),source:'shared',foundAt:shared.foundAt});
        }
      } catch (error) {
        console.warn('Shared index read skipped:',error.name);
      }
    }
    if (!key && !ebayEnabled) return json(503,{error:'Live search needs provider credentials.'});
    const [lens, ebay] = await Promise.all([
      key ? searchLens(image,signal,res).then(matches => ({matches}),error => ({error})) : {matches:[]},
      ebaySearch
    ]);
    const matches = lens.matches ?? [];
    if (lens.error && !ebay?.length) throw lens.error;
    if (!key && ebay === null) throw new Error('eBay search failed');
    if (signature && matches.length && req.headers['x-share-visual-match'] === '1' && !signal.aborted) {
      waitUntil(saveSharedMatch({fingerprint:signature,matches,foundAt:Date.now()}).catch(error => {
        console.warn('Shared index write skipped:',error.name);
      }));
    }
    json(200,{matches:mergeEbayListings(matches,ebay ?? [])});
  } catch (error) {
    if (!res.destroyed) {
      console.warn('Visual search failed:',error instanceof LensFailure ? error.message : error.name);
      if (error instanceof LensFailure && error.status === 429) {
        return json(429,{error:'Visual search reached its limit. Try again later.'});
      }
      if (error instanceof LensFailure && [401,403].includes(error.status)) {
        return json(502,{error:'The visual search service rejected its credentials.'});
      }
      if (error.name === 'TimeoutError') return json(504,{error:'Visual search timed out. Tap Retry scan.'});
      return json(502,{error:'Visual search didn’t finish. You can retry this scan.'});
    }
  } finally {
    active--;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  createServer(handleRequest).listen(process.env.PORT || 3000);
}

export default handleRequest;

