const key = process.env.COMPSAPI_KEY?.trim();
const days = 90;
const limit = 120;
const maxAge = 5*60*1000;
const cache = new Map();
const recentRequests = [];
export const soldCompsEnabled = Boolean(key);

function listingFlags(title) {
  const flags = [];
  if (/\b(?:bundles?|lots? of|sets?|pairs?|pcs?|pieces?)\b/i.test(title)) flags.push('multiple items');
  if (/\b(?:reproductions?|replicas?)\b/i.test(title)) flags.push('reproduction');
  if (/\b(?:replacement|for parts)\b/i.test(title)) flags.push('parts');
  return flags;
}

function summarize(items, query, now) {
  const eligible = [];
  const seen = new Set();
  const queryFlags = listingFlags(query);
  const cutoff = now-days*24*60*60*1000;
  for (const item of items) {
    const date = Date.parse(item.last_sold);
    if (!item.item_id || seen.has(item.item_id) || typeof item.title !== 'string' ||
        !Number.isFinite(date) || date < cutoff || date > now || item.us_sale === false ||
        (item.condition && item.condition !== 'used') || item.units_sold !== 1 ||
        !Number.isFinite(item.price) || item.price <= 0) continue;
    if ([...listingFlags(item.title)].some(flag => !queryFlags.includes(flag))) continue;
    seen.add(item.item_id);
    eligible.push({cents:Math.round(item.price*100),bestOffer:item.best_offer === true});
  }
  eligible.sort((a,b) => a.cents-b.cents);
  const count = eligible.length;
  if (!count) return {count:0,bestOfferCount:0};
  const middle = Math.floor(count/2);
  const median = count%2 ? eligible[middle].cents : Math.round((eligible[middle-1].cents+eligible[middle].cents)/2);
  return {
    count, bestOfferCount:eligible.filter(sale => sale.bestOffer).length,
    low:eligible[0].cents/100, high:eligible.at(-1).cents/100, median:median/100
  };
}

async function fetchSoldComps(query) {
  const url = new URL('https://api.compsapi.com/v1/sold');
  url.search = new URLSearchParams({
    q:query,days:String(days),size:String(limit),condition:'used',site:'US',best_offer:'1',match:'strict'
  });
  const response = await fetch(url,{
    headers:{'X-API-Key':key,'User-Agent':'ThriftLens/1.0'},
    signal:AbortSignal.timeout(14000)
  });
  if (response.status === 429) return {status:429,body:{error:'Sold-price lookup is at its limit. Try again later.'}};
  if (!response.ok) throw new Error('CompsAPI HTTP '+response.status);
  const data = await response.json();
  if (data.ok !== true || !Array.isArray(data.items)) throw new Error('Unexpected CompsAPI response');
  return {status:200,body:{days,...summarize(data.items,query,Date.now()),partial:data.next_page === true || Boolean(data.deepen?.next_page)}};
}

export async function lookupSoldComps(rawQuery) {
  if (!key) return {status:503,body:{error:'In-app sold prices are not configured.'}};
  const query = rawQuery?.trim().replace(/\s+/g,' ');
  if (!query || query.length > 150 || !/[\p{L}\p{N}]/u.test(query)) {
    return {status:400,body:{error:'A valid item name is required.'}};
  }
  const now = Date.now();
  const cacheKey = query.toLowerCase();
  const cached = cache.get(cacheKey);
  if (cached?.expiresAt > now) return cached.result;
  while (recentRequests.length && now-recentRequests[0]>=60000) recentRequests.shift();
  if (recentRequests.length >= 10) return {status:429,body:{error:'Sold-price lookup is at its limit. Try again later.'}};
  recentRequests.push(now);
  if (cache.size >= 64) cache.delete(cache.keys().next().value);
  const entry = {expiresAt:now+maxAge};
  entry.result = fetchSoldComps(query).catch(error => {
    console.warn('Sold comps lookup skipped:',error.message);
    return {status:502,body:{error:'Sold prices are temporarily unavailable.'}};
  }).then(result => {
    if (result.status !== 200 && cache.get(cacheKey) === entry) cache.delete(cacheKey);
    return result;
  });
  cache.set(cacheKey,entry);
  return entry.result;
}
