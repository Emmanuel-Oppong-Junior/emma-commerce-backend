import { Injectable } from '@nestjs/common';
import { ExpiringKeys } from '../shared-state/expiring-keys';

export interface CounterIncrement {
  key: string;
  windowSeconds: number;
}

/**
 * Fixed-window event counters in shared keys (Redis, or StateEntry rows with STATE_BACKEND=database), shared by every
 * API and worker instance. A counter's window starts at its first hit, like the throttler's.
 */
@Injectable()
export class VelocityCounter {
  constructor(private readonly keys: ExpiringKeys) {}

  /** The current counts, 0 for a counter with no hits in its window. */
  async read(keys: string[]): Promise<number[]> {
    const values = await this.keys.getMany(keys);
    return values.map((value) => (value === null ? 0 : Number(value)));
  }

  /** One atomic step for every counter of an event. */
  increment(increments: CounterIncrement[]): Promise<number[]> {
    return this.keys.increment(increments.map(({ key, windowSeconds }) => ({ key, windowMs: windowSeconds * 1000 })));
  }
}
