import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import type { NextFunction, Request, Response } from 'express';

/**
 * HP-021: the built app's script and style files, gzipped, when this server serves the frontend (a Render deployment and
 * the runtime check; the public site on Vercel compresses on its own). A phone on 4G otherwise waits for about 1.5 MB of
 * uncompressed files before the first paint. Only fingerprinted files under /assets (they never change, so each is
 * compressed once and kept in memory); anything else, a missing file or a browser that does not accept gzip goes on to
 * express.static unchanged. Node's own zlib, no new package.
 */
const TYPES: Record<string, string> = { '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml' };
const MAX_CACHED_BYTES = 64 * 1024 * 1024;

export function gzipStatic(root: string) {
  const base = path.resolve(root);
  const cache = new Map<string, Buffer>();
  let cached = 0;
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    if (!/\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) return next();
    const m = /^\/assets\/[\w.-]+(\.js|\.css|\.json|\.svg)$/.exec(req.path);
    if (!m) return next();
    const file = path.join(base, req.path);
    if (!file.startsWith(base + path.sep)) return next();
    let body = cache.get(file);
    if (!body) {
      let raw: Buffer;
      try { raw = fs.readFileSync(file); } catch { return next(); }
      if (raw.length < 1024) return next();
      body = zlib.gzipSync(raw, { level: 6 });
      if (cached + body.length <= MAX_CACHED_BYTES) { cache.set(file, body); cached += body.length; }
    }
    res.setHeader('Content-Type', TYPES[m[1]]);
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('Content-Length', String(body.length));
    res.status(200).end(req.method === 'HEAD' ? undefined : body);
  };
}
