import {createHash} from 'node:crypto';
import jpeg from 'jpeg-js';
import {get, put} from '@vercel/blob';

const path = 'visual-index/us-en-v1.json';
const maxAge = 24 * 60 * 60 * 1000;
const maxIndexBytes = 512 * 1024;
const side = 9;
export const sharedIndexEnabled = Boolean(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);

export function fingerprint(image) {
  let decoded;
  try {
    decoded = jpeg.decode(image, {useTArray:true,maxResolutionInMP:1,maxMemoryUsageInMB:24});
  } catch {
    return null;
  }
  const {width,height,data} = decoded;
  if (width < 32 || height < 32) return null;

  const luma = [];
  const color = [0,0,0];
  for (let row = 0; row < side; row++) {
    for (let column = 0; column < side; column++) {
      const cell = [0,0,0];
      for (let dy = 1; dy <= 3; dy++) {
        for (let dx = 1; dx <= 3; dx++) {
          const x = Math.floor((column + dx/4) * width / side);
          const y = Math.floor((row + dy/4) * height / side);
          const offset = (y*width + x)*4;
          for (let channel = 0; channel < 3; channel++) cell[channel] += data[offset+channel];
        }
      }
      for (let channel = 0; channel < 3; channel++) color[channel] += cell[channel];
      luma.push((cell[0]*.299 + cell[1]*.587 + cell[2]*.114)/9);
    }
  }

  const mean = luma.reduce((sum,value) => sum + value,0)/luma.length;
  const contrast = Math.sqrt(luma.reduce((sum,value) => sum + (value-mean)**2,0)/luma.length);
  if (contrast < 14) return null;

  const gradients = Buffer.alloc(16);
  let bit = 0;
  for (let row = 0; row < side-1; row++) {
    for (let column = 0; column < side-1; column++) {
      const start = row*side+column;
      for (const neighbor of [start+1,start+side]) {
        gradients[bit >> 3] |= Number(luma[start] > luma[neighbor]) << (bit % 8);
        bit++;
      }
    }
  }

  return {
    digest:createHash('sha256').update(image).digest('hex'),
    gradients:gradients.toString('hex'),
    color:color.map(value => Math.round(value/(9*luma.length))),
    contrast:Math.round(contrast),
    aspect:width/height
  };
}

function distance(first, second) {
  if (first.digest === second.digest) return 0;
  if (Math.abs(Math.log(first.aspect/second.aspect)) > .15 ||
      Math.abs(first.contrast-second.contrast) > 12 ||
      first.color.some((value,index) => Math.abs(value-second.color[index]) > 16)) return Infinity;

  const a = Buffer.from(first.gradients,'hex'), b = Buffer.from(second.gradients,'hex');
  let changed = 0;
  for (let i = 0; i < a.length; i++) {
    for (let bits = a[i] ^ b[i]; bits; bits &= bits-1) changed++;
  }
  return changed + 1;
}

export function findSharedMatch(index, query, now = Date.now()) {
  let nearest, score = 10;
  for (const entry of index) {
    if (now-entry.foundAt >= maxAge) continue;
    const candidate = distance(query,entry.fingerprint);
    if (candidate === 0) return entry;
    if (candidate < score) {
      score = candidate;
      nearest = entry;
    }
  }
  return nearest;
}

export async function readIndex(signal) {
  const blob = await get(path,{access:'private',useCache:false,abortSignal:signal});
  if (!blob) return {entries:[],etag:null};
  return {entries:await new Response(blob.stream).json(),etag:blob.blob.etag};
}

export async function saveSharedMatch(entry) {
  const signal = AbortSignal.timeout(4000);
  for (let attempt = 0; attempt < 3; attempt++) {
    const index = await readIndex(signal);
    if (findSharedMatch(index.entries,entry.fingerprint)) return;
    const next = [entry,...index.entries.filter(item => Date.now()-item.foundAt < maxAge)].slice(0,60);
    let body = JSON.stringify(next);
    while (next.length > 1 && Buffer.byteLength(body) > maxIndexBytes) {
      next.pop();
      body = JSON.stringify(next);
    }
    if (Buffer.byteLength(body) > maxIndexBytes) return;
    try {
      await put(path,body,{
        access:'private',contentType:'application/json',ttlDays:1,
        allowOverwrite:Boolean(index.etag),ifMatch:index.etag ?? undefined,abortSignal:signal
      });
      return;
    } catch (error) {
      if (attempt === 2) throw error;
    }
  }
}
