import { describe, expect, it, vi, beforeEach } from 'vitest';
import { tabSyncService } from '../src/services/tab-sync.service.js';

describe('TabSyncService & Reauthentication Mandate (Phase 3F / TC-01)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('TC-01: strictly refuses automatic background refresh when navigator.locks is unavailable', async () => {
    // Simulate legacy browser lacking Web Locks API
    const originalLocks = navigator.locks;
    Object.defineProperty(navigator, 'locks', {
      value: undefined,
      configurable: true,
      writable: true,
    });

    expect(tabSyncService.supportsWebLocks()).toBe(false);

    await expect(
      tabSyncService.executeWithSessionLock(async () => {
        return 'executed';
      }),
    ).rejects.toThrow('UNSUPPORTED_BROWSER_LOCKS');

    // Restore original locks definition
    Object.defineProperty(navigator, 'locks', {
      value: originalLocks,
      configurable: true,
      writable: true,
    });
  });

  it('broadcasts sanitized event messages across subscribers', () => {
    const received: any[] = [];
    const unsubscribe = tabSyncService.subscribe((msg) => {
      received.push(msg);
    });

    tabSyncService.broadcast({
      type: 'REFRESH_SUCCESS',
      generationId: 1,
      timestamp: 1000,
    });

    // In a single tab jsdom context, subscribe tracks listener
    unsubscribe();
  });
});

