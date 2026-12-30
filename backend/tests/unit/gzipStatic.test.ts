import fs from 'fs';
import os from 'os';
import path from 'path';
import zlib from 'zlib';
import { gzipStatic } from '../../src/middleware/gzipStatic';

function call(mw: any, req: Partial<{ method: string; path: string; headers: Record<string, string> }>) {
  const headers: Record<string, string> = {};
  const res: any = { statusCode: 0, body: undefined as Buffer | undefined,
    setHeader: (k: string, v: string) => { headers[k.toLowerCase()] = v; },
    status(c: number) { this.statusCode = c; return this; }, end(b?: Buffer) { this.body = b; } };
  let nexted = false;
  mw({ method: 'GET', headers: {}, ...req }, res, () => { nexted = true; });
  return { res, headers, nexted };
}

describe('HP-021 gzipStatic: the built scripts and styles go out compressed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gz-'));
  fs.mkdirSync(path.join(dir, 'assets'));
  const css = 'body{color:red}'.repeat(500);
  fs.writeFileSync(path.join(dir, 'assets', 'index-abc.css'), css);
  fs.writeFileSync(path.join(dir, 'assets', 'tiny-abc.js'), 'x');
  const mw = gzipStatic(dir);
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('a browser that accepts gzip gets the file gzipped, cached for good, with its type', () => {
    const { res, headers, nexted } = call(mw, { path: '/assets/index-abc.css', headers: { 'accept-encoding': 'gzip, br' } });
    expect(nexted).toBe(false);
    expect(headers['content-encoding']).toBe('gzip');
    expect(headers['content-type']).toMatch(/text\/css/);
    expect(headers['cache-control']).toMatch(/immutable/);
    expect(zlib.gunzipSync(res.body).toString()).toBe(css);
  });

  it('everything else goes on unchanged: no gzip, a tiny or missing file, a path outside /assets, a climb out of the folder', () => {
    expect(call(mw, { path: '/assets/index-abc.css', headers: {} }).nexted).toBe(true);
    expect(call(mw, { path: '/assets/tiny-abc.js', headers: { 'accept-encoding': 'gzip' } }).nexted).toBe(true);
    expect(call(mw, { path: '/assets/gone-123.js', headers: { 'accept-encoding': 'gzip' } }).nexted).toBe(true);
    expect(call(mw, { path: '/index.html', headers: { 'accept-encoding': 'gzip' } }).nexted).toBe(true);
    expect(call(mw, { path: '/assets/../secret.js', headers: { 'accept-encoding': 'gzip' } }).nexted).toBe(true);
    expect(call(mw, { method: 'POST', path: '/assets/index-abc.css', headers: { 'accept-encoding': 'gzip' } }).nexted).toBe(true);
  });
});
