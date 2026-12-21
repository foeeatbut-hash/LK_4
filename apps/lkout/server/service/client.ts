import { randomUUID } from 'node:crypto';
import {
  encodeActor,
  SERVICE_CALL_RETRY_DELAYS_MS,
  SERVICE_CALL_TIMEOUT_MS,
  type ActorRef,
  type ServiceDirection,
  type ServiceHeaders,
} from '@veza/core';
import type { ServiceKeyStore } from './keys';

export interface ServiceCallResult<T = unknown> {
  ok: boolean;
  status: number;
  data: T;
  requestId: string;
}

export interface ServiceCallOptions {
  requestId?: string;
  timeoutMs?: number;
  retryDelaysMs?: readonly number[];
  method?: 'POST' | 'GET';
}

export interface ServiceClient {
  serviceCall<T = unknown>(
    apiPath: string,
    body: unknown,
    actor: ActorRef,
    options?: ServiceCallOptions,
  ): Promise<ServiceCallResult<T>>;
}

const RETRYABLE_STATUS = new Set([502, 503, 504]);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createServiceClient(
  baseUrl: string,
  direction: ServiceDirection,
  keyStore: ServiceKeyStore,
): ServiceClient {
  const normalizedBase = baseUrl.replace(/\/+$/, '');

  return {
    async serviceCall<T = unknown>(
      apiPath: string,
      body: unknown,
      actor: ActorRef,
      options?: ServiceCallOptions,
    ): Promise<ServiceCallResult<T>> {
      const requestId = options?.requestId || randomUUID();
      const timeoutMs = options?.timeoutMs ?? SERVICE_CALL_TIMEOUT_MS;
      const retryDelays = options?.retryDelaysMs ?? SERVICE_CALL_RETRY_DELAYS_MS;
      const method = options?.method ?? 'POST';
      const url = `${normalizedBase}${apiPath.startsWith('/') ? apiPath : `/${apiPath}`}`;

      const headers: Record<string, string> = {
        ...({
          'x-service-key': keyStore.getOutgoingKey(direction),
          'x-act-as': encodeActor(actor),
          'x-request-id': requestId,
        } satisfies ServiceHeaders),
        ...(method === 'POST' ? { 'content-type': 'application/json' } : {}),
      };

      const payload = method === 'POST' ? JSON.stringify(body ?? {}) : undefined;
      let lastError: unknown;

      for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
        try {
          const res = await fetch(url, {
            method,
            headers,
            body: payload,
            signal: AbortSignal.timeout(timeoutMs),
          });
          if (RETRYABLE_STATUS.has(res.status) && attempt < retryDelays.length) {
            await sleep(retryDelays[attempt]);
            continue;
          }
          const text = await res.text();
          let data: unknown = null;
          if (text) {
            try {
              data = JSON.parse(text);
            } catch {
              data = { raw: text };
            }
          }
          return { ok: res.ok, status: res.status, data: data as T, requestId };
        } catch (err) {
          lastError = err;
          if (attempt < retryDelays.length) {
            await sleep(retryDelays[attempt]);
            continue;
          }
        }
      }

      throw lastError instanceof Error
        ? new Error(`Не удалось выполнить межсерверный запрос ${apiPath}: ${lastError.message}`)
        : new Error(`Не удалось выполнить межсерверный запрос ${apiPath}.`);
    },
  };
}

export interface PeerHealthState {
  peerOnline: boolean;
  peerUrl: string;
  peerVersion: string | null;
  lastCheckedAt: string | null;
}

export class PeerHealthMonitor {
  private state: PeerHealthState;
  private timer: NodeJS.Timeout | null = null;
  private readonly onChange?: (state: PeerHealthState) => void;

  constructor(peerUrl: string, onChange?: (state: PeerHealthState) => void) {
    this.state = {
      peerOnline: false,
      peerUrl: peerUrl.replace(/\/+$/, ''),
      peerVersion: null,
      lastCheckedAt: null,
    };
    this.onChange = onChange;
  }

  getState(): PeerHealthState {
    return { ...this.state };
  }

  async checkOnce(): Promise<PeerHealthState> {
    const prev = this.state.peerOnline;
    const hadChecked = this.state.lastCheckedAt !== null;
    let online = false;
    let version: string | null = null;
    try {
      const res = await fetch(`${this.state.peerUrl}/api/service/health`, {
        signal: AbortSignal.timeout(5_000),
      });
      if (res.ok) {
        const json = (await res.json()) as { ok?: boolean; version?: string };
        online = Boolean(json?.ok);
        version = typeof json?.version === 'string' ? json.version : null;
      }
    } catch {
      online = false;
    }
    this.state = {
      peerOnline: online,
      peerUrl: this.state.peerUrl,
      peerVersion: version,
      lastCheckedAt: new Date().toISOString(),
    };
    if (!hadChecked || prev !== online) {
      this.onChange?.(this.getState());
    }
    return this.getState();
  }

  start(intervalMs = 60_000): void {
    if (this.timer) return;
    void this.checkOnce();
    this.timer = setInterval(() => {
      void this.checkOnce();
    }, intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
