import { AsyncLocalStorage } from 'async_hooks';
import { Client } from 'pg';

/**
 * Who is acting for whom, for the length of ONE request (EN-16, VPR-225).
 *
 * While an admin acts as a person, every INSERT, UPDATE or DELETE that request makes runs inside a transaction that first sets
 * `app.act_as_session`; the trigger `record_act_as()` (migration 114) then writes one `act_as_writes` row per changed record, so a screen
 * can say "entered by platform support on behalf of <person>". It is done once, here, at the driver, so no service and no route can forget it
 * and nothing a screen sends can choose it. Outside an access session nothing is changed: the store is empty and the original query runs.
 */
export interface ActStore { sessionId: string }
export const actStore = new AsyncLocalStorage<ActStore>();

const isWrite = (text: string): boolean =>
  /^\s*(insert|update|delete)\b/i.test(text) || (/^\s*with\b/i.test(text) && /\b(insert\s+into|update\s+[\w".]+\s+set|delete\s+from)\b/i.test(text));

let installed = false;

export function installActAsPatch(): void {
  if (installed) return;
  installed = true;
  const proto: any = (Client as any).prototype;
  const original = proto.query;
  proto.query = function patchedQuery(this: any, ...args: any[]) {
    const first = args[0];
    const text: string | undefined = typeof first === 'string' ? first : first?.text;
    if (typeof text === 'string') {
      if (/^\s*(begin|start\s+transaction)\b/i.test(text)) { this.__actTx = true; this.__actSet = false; }
      else if (/^\s*(commit|rollback|end)\b/i.test(text)) { this.__actTx = false; this.__actSet = false; }
    }
    const store = actStore.getStore();
    if (!store || typeof text !== 'string' || !isWrite(text)) return original.apply(this, args);

    const callback = typeof args[args.length - 1] === 'function' ? args[args.length - 1] : null;
    const queryArgs = callback ? args.slice(0, -1) : args;
    const run = async () => {
      const setSession = () => original.call(this, 'SELECT set_config($1, $2, true)', ['app.act_as_session', store.sessionId]);
      if (this.__actTx) {
        if (!this.__actSet) { await setSession(); this.__actSet = true; }
        return original.apply(this, queryArgs);
      }
      await original.call(this, 'BEGIN');
      try {
        await setSession();
        const result = await original.apply(this, queryArgs);
        await original.call(this, 'COMMIT');
        return result;
      } catch (err) {
        try { await original.call(this, 'ROLLBACK'); } catch { /* the original error is the one to report */ }
        throw err;
      }
    };
    const promise = run();
    if (callback) { promise.then(r => callback(null, r), e => callback(e)); return undefined; }
    return promise;
  };
}
