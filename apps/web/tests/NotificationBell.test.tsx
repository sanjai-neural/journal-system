import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

let unread = 0;
vi.mock('../src/hooks/useNotifications.js', () => ({
  useUnreadCount: () => ({ data: unread }),
  useNotificationList: () => ({ data: undefined }),
  useNotificationMutations: () => ({
    markRead: { mutate: vi.fn() },
    markAllRead: { mutate: vi.fn() },
  }),
}));

import { NotificationBell } from '../src/components/layout/NotificationBell.js';

const renderBell = (count: number) => {
  unread = count;
  render(
    <MemoryRouter>
      <NotificationBell />
    </MemoryRouter>,
  );
  return screen.getByRole('button', { name: /^Notifications/ });
};

describe('NotificationBell accessible name', () => {
  afterEach(cleanup);

  it('states the exact count while it fits in the badge', () => {
    const bell = renderBell(7);
    expect(bell.getAttribute('aria-label')).toBe('Notifications, 7 unread');
    expect(screen.getByTestId('unread-badge').textContent).toBe('7');
  });

  // Regression: the badge reads "99+" but the name used to say "110 unread", so it did not contain the visible text
  // (WCAG 2.5.3 Label in Name; axe: label-content-name-mismatch). It only showed up once an inbox passed 99.
  it.each([100, 118, 5000])(
    'contains the visible "99+" text when there are %i unread notifications',
    (count) => {
      const bell = renderBell(count);
      const badge = screen.getByTestId('unread-badge');
      expect(badge.textContent).toBe('99+');
      expect(bell.getAttribute('aria-label')).toContain(badge.textContent ?? '');
      expect(bell.getAttribute('aria-label')).toBe('Notifications, 99+ unread');
    },
  );

  it('shows no badge and still names the button when there is nothing unread', () => {
    const bell = renderBell(0);
    expect(screen.queryByTestId('unread-badge')).toBeNull();
    expect(bell.getAttribute('aria-label')).toBe('Notifications, 0 unread');
  });
});
