import {handleRequest} from '../server.mjs';

export default function handler(req, res) {
  const path = new URL(req.url, 'http://localhost').searchParams.get('path');
  req.url = '/' + (path ?? '');
  return handleRequest(req, res);
}
