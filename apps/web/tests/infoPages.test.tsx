import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Detail } from '../src/components/public/InfoPage.js';
import { CONTACT_EMAIL } from '../src/content/siteDetails.js';
import { AboutPage } from '../src/pages/public/AboutPage.js';
import { ContactPage } from '../src/pages/public/ContactPage.js';
import { PrivacyPage } from '../src/pages/public/PrivacyPage.js';

afterEach(cleanup);

describe('About, Contact and Privacy pages', () => {
  it.each([
    ['About the journal', AboutPage],
    ['Contact us', ContactPage],
    ['Privacy policy', PrivacyPage],
  ])('%s has one main heading and a working contact address', (heading, Page) => {
    render(<Page />, { wrapper: MemoryRouter });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(heading);
    const mail = screen.getAllByRole('link', { name: CONTACT_EMAIL });
    expect(mail[0].getAttribute('href')).toBe(`mailto:${CONTACT_EMAIL}`);
  });

  it('marks a missing fact clearly, and shows a supplied one as plain text', () => {
    const { container, rerender } = render(<Detail value={null} label="postal address" />);
    expect(container.querySelector('mark')?.textContent).toBe('[To be confirmed: postal address]');
    rerender(<Detail value="1 Example Street" label="postal address" />);
    expect(container.querySelector('mark')).toBeNull();
    expect(container.textContent).toBe('1 Example Street');
  });
});
