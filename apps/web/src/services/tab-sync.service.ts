import type { AuthSyncMessage } from '@journal/shared-types';

const SYNC_CHANNEL_NAME = 'journal_auth_sync';
const MUTATION_LOCK_NAME = 'auth_session_mutation_lock';

class TabSyncService {
  private channel: BroadcastChannel | null = null;
  private listeners: Set<(msg: AuthSyncMessage) => void> = new Set();

  constructor() {
    if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
      try {
        this.channel = new BroadcastChannel(SYNC_CHANNEL_NAME);
        this.channel.onmessage = (event: MessageEvent<AuthSyncMessage>) => {
          this.notifyListeners(event.data);
        };
      } catch (err) {
        console.warn('BroadcastChannel initialization failed:', err);
      }
    }
  }

  public supportsWebLocks(): boolean {
    return (
      typeof navigator !== 'undefined' &&
      !!navigator.locks &&
      typeof navigator.locks.request === 'function'
    );
  }

  /**
   * Serializes session mutations (refresh, logout, login) across browser tabs using Web Locks API.
   * If Web Locks API is unavailable, throws an error requiring explicit re-authentication (TC-01 Reauthentication Mandate).
   */
  public async executeWithSessionLock<T>(task: () => Promise<T>): Promise<T> {
    if (!this.supportsWebLocks()) {
      // Reauthentication Mandate: refuse uncoordinated background refresh in legacy environments
      throw new Error('UNSUPPORTED_BROWSER_LOCKS');
    }

    return navigator.locks.request(MUTATION_LOCK_NAME, async () => {
      return task();
    });
  }

  /**
   * Broadcasts sanitized lifecycle event to peer tabs. Zero secrets emitted!
   */
  public broadcast(message: AuthSyncMessage): void {
    if (this.channel) {
      try {
        this.channel.postMessage(message);
      } catch (err) {
        console.warn('Failed to broadcast sync event:', err);
      }
    }
  }

  /**
   * Subscribes to events from other tabs.
   */
  public subscribe(callback: (msg: AuthSyncMessage) => void): () => void {
    this.listeners.add(callback);
    return () => {
      this.listeners.delete(callback);
    };
  }

  private notifyListeners(message: AuthSyncMessage): void {
    for (const listener of this.listeners) {
      try {
        listener(message);
      } catch (err) {
        console.error('Error in tab sync listener:', err);
      }
    }
  }

  public close(): void {
    if (this.channel) {
      this.channel.close();
      this.channel = null;
    }
    this.listeners.clear();
  }
}

export const tabSyncService = new TabSyncService();
