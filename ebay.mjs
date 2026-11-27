const appId = process.env.EBAY_APP_ID?.trim();
const certId = process.env.EBAY_CERT_ID?.trim();
const sandbox = process.env.EBAY_ENV?.toLowerCase() === 'sandbox';
const api = sandbox ? 'https://api.sandbox.ebay.com' : 'https://api.ebay.com';
const usd = new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
export const ebayEnabled = Boolean(appId && certId);

let cachedToken, tokenRequest;

async function getToken() {
  if (cachedToken?.expiresAt > Date.now()) return cachedToken.value;
  tokenRequest ??= mintToken().finally(() => { tokenRequest = undefined; });
  return tokenRequest;
}

async function mintToken() {
  const response = await fetch(api+'/identity/v1/oauth2/token',{
    method:'POST',
    headers:{
      Authorization:'Basic '+Buffer.from(appId+':'+certId).toString('base64'),
      'Content-Type':'application/x-www-form-urlencoded'
    },
    body:new URLSearchParams({grant_type:'client_credentials',scope:'https://api.ebay.com/oauth/api_scope'}),
    signal:AbortSignal.timeout(2500)
  });
  if (!response.ok) throw new Error('eBay OAuth HTTP '+response.status);
  const data = await response.json();
  if (typeof data.access_token !== 'string' || !data.access_token) throw new Error('eBay OAuth token missing');
  const lifetime = Math.max(0,(Number(data.expires_in)||0)-60)*1000;
  cachedToken = {value:data.access_token,expiresAt:Date.now()+lifetime};
  return cachedToken.value;
}

function ebayLink(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && /(^|\.)ebay\.com$/i.test(url.hostname) ? url : undefined;
  } catch {
    return undefined;
  }
}

function ebayListingKey(item) {
  const url = ebayLink(item.link);
  if (!url) return undefined;
  const id = url.pathname.match(/^\/itm\/(?:[^/]+\/)?(\d{9,15})\/?$/)?.[1];
  if (!id) return undefined;
  const variant = url.searchParams.get('var') || item.itemId?.split('|')[2];
  return id + (variant && variant !== '0' ? ':'+variant : '');
}

export function mergeEbayListings(visualMatches, ebayMatches) {
  if (!ebayMatches.length) return visualMatches;
  const merged = [...visualMatches];
  const positions = new Map();
  for (const [position,item] of merged.entries()) {
    const key = ebayListingKey(item);
    if (key && !positions.has(key)) positions.set(key,position);
  }
  for (const item of ebayMatches) {
    const key = ebayListingKey(item);
    if (key && positions.has(key)) {
      const position = positions.get(key);
      merged[position] = {...merged[position],...item};
    } else {
      if (key) positions.set(key,merged.length);
      merged.push(item);
    }
  }
  return merged;
}

export async function searchEbayByImage(image, requestSignal) {
  if (!ebayEnabled) return [];
  const signal = AbortSignal.any([requestSignal,AbortSignal.timeout(3500)]);
  const token = await getToken();
  const query = new URLSearchParams({
    limit:'25',
    filter:'conditions:{USED},buyingOptions:{FIXED_PRICE},deliveryCountry:US'
  });
  const response = await fetch(api+'/buy/browse/v1/item_summary/search_by_image?'+query,{
    method:'POST',
    headers:{
      Authorization:'Bearer '+token,
      'Content-Type':'application/json',
      'X-EBAY-C-MARKETPLACE-ID':'EBAY_US'
    },
    body:JSON.stringify({image:image.toString('base64')}),
    signal
  });
  if (response.status === 401 && cachedToken?.value === token) cachedToken = undefined;
  if (!response.ok) throw new Error('eBay Browse HTTP '+response.status);
  const data = await response.json();
  return (data.itemSummaries ?? []).flatMap(item => {
    const url = ebayLink(item.itemWebUrl);
    const amount = Number(item.price?.value);
    const condition = item.condition?.trim() || 'Used';
    if (!url || !item.title || item.price?.currency !== 'USD' ||
        /^(?:new(?:$|\s)|brand new\b|unused\b|for parts\b)/i.test(condition) ||
        !item.price.value || !Number.isFinite(amount) || amount < 0 ||
        (item.buyingOptions && !item.buyingOptions.includes('FIXED_PRICE'))) return [];
    return [{
      provider:'ebay', itemId:item.itemId, title:item.title, source:sandbox ? 'eBay Sandbox' : 'eBay',
      sandbox, seller:item.seller?.username, price:usd.format(amount),
      condition, link:url.href, image:item.image?.imageUrl
    }];
  });
}
