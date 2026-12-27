import { Injectable } from '@nestjs/common';
import { CounterKey, ExpiringKeys } from '../expiring-keys';
import { StateEntriesRepository } from './state-entries.repository';
import { expiresAfter, incrementCounters, msLeft } from './stored-value';

/**
 * ExpiringKeys on StateEntry rows, for hosts without Redis (ADR-0019 rule 4). A read is one query; SET and SET NX are
 * one or two conditional statements; increments are one locked transaction.
 */
@Injectable()
export class DatabaseExpiringKeys extends ExpiringKeys {
  constructor(private readonly entries: StateEntriesRepository) {
    super();
  }

  async get(key: string): Promise<string | null> {
    return (await this.entries.live([key], new Date())).get(key)?.value ?? null;
  }

  async getMany(keys: readonly string[]): Promise<(string | null)[]> {
    const live = await this.entries.live(keys, new Date());
    return keys.map((key) => live.get(key)?.value ?? null);
  }

  async exists(key: string): Promise<boolean> {
    return (await this.get(key)) !== null;
  }

  async msLeft(key: string): Promise<number> {
    const now = new Date();
    return msLeft((await this.entries.live([key], now)).get(key), now);
  }

  set(key: string, value: string, ttlMs: number): Promise<void> {
    return this.entries.put(key, { value, expiresAt: expiresAfter(new Date(), ttlMs) });
  }

  setIfAbsent(key: string, value: string, ttlMs: number): Promise<boolean> {
    const now = new Date();
    return this.entries.putIfAbsent(key, { value, expiresAt: expiresAfter(now, ttlMs) }, now);
  }

  async increment(counters: readonly CounterKey[]): Promise<number[]> {
    if (counters.length === 0) return [];
    const now = new Date();
    return this.entries.change(
      counters.map(({ key }) => key),
      now,
      (live) => incrementCounters(live, counters, now),
    );
  }
}
