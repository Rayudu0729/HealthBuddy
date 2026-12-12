import type { NextFunction, Request, Response } from 'express';

/** In-memory fixed-window rate limiter (one API process; replicas would each count separately). */
export class RateLimiter {
  private hits = new Map<string, { n: number; resetAt: number }>();
  private lastPrune = 0;
  constructor(private now: () => number = Date.now) {}

  hit(key: string, limit: number, windowMs: number): { ok: boolean; retryAfterS: number } {
    const t = this.now();
    if (t - this.lastPrune > 60_000) {
      this.lastPrune = t;
      for (const [k, v] of this.hits) if (v.resetAt <= t) this.hits.delete(k);
    }
    let w = this.hits.get(key);
    if (!w || w.resetAt <= t) { w = { n: 0, resetAt: t + windowMs }; this.hits.set(key, w); }
    w.n++;
    return { ok: w.n <= limit, retryAfterS: Math.max(1, Math.ceil((w.resetAt - t) / 1000)) };
  }

  /** Express middleware: 429 {"error":"Too many requests"} + Retry-After when over the limit.
   *  keyFn returning null skips the check (e.g. body field missing; validation answers 400). */
  limit(name: string, keyFn: (req: Request, res: Response) => string | null | undefined, n: number, windowMs: number) {
    return (req: Request, res: Response, next: NextFunction) => {
      const k = keyFn(req, res);
      if (k == null) return next();
      const r = this.hit(`${name}:${k}`, n, windowMs);
      if (!r.ok) return res.set('Retry-After', String(r.retryAfterS)).status(429).json({ error: 'Too many requests' });
      next();
    };
  }
}
