import { AsyncLocalStorage } from 'node:async_hooks';
import type { RequestContextActor } from '@qhrm/shared';

export interface TenantExecutionContext {
  enterpriseId: string;
  enterpriseSlug: string;
  legalEntityId: string | null;
  actor?: RequestContextActor;
  isPlatformBypass?: boolean;
}

class TenantContextStore {
  private readonly storage = new AsyncLocalStorage<TenantExecutionContext>();

  run<T>(ctx: TenantExecutionContext, fn: () => T): T {
    return this.storage.run(ctx, fn);
  }

  get(): TenantExecutionContext | undefined {
    return this.storage.getStore();
  }

  require(): TenantExecutionContext {
    const ctx = this.storage.getStore();
    if (!ctx) {
      throw new Error('TenantExecutionContext is missing. Every enterprise operation must execute inside TenantContext.');
    }
    return ctx;
  }
}

export const tenantContext = new TenantContextStore();
