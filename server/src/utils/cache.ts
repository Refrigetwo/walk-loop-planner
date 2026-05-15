type CacheEntry<T> = {
  value: T;
  expiresAt: number;
};

export type MemoryCache<T> = {
  get(key: string): T | null;
  set(key: string, value: T): void;
  clear(): void;
};

export function createMemoryCache<T>({ ttlMs }: { ttlMs: number }): MemoryCache<T> {
  const entries = new Map<string, CacheEntry<T>>();

  return {
    get(key) {
      const entry = entries.get(key);
      if (!entry) {
        return null;
      }

      if (Date.now() > entry.expiresAt) {
        entries.delete(key);
        return null;
      }

      return entry.value;
    },

    set(key, value) {
      entries.set(key, {
        value,
        expiresAt: Date.now() + ttlMs
      });
    },

    clear() {
      entries.clear();
    }
  };
}

export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }

  if (value && typeof value === 'object') {
    return `{${Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`)
      .join(',')}}`;
  }

  return JSON.stringify(value);
}
