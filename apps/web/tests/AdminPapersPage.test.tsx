import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { adminApi, type AdminPapersParams } from '../src/services/admin.api.js';
import { ToastProvider } from '../src/components/ui/Toast.js';
import { AdminPapersPage } from '../src/pages/admin/AdminPapersPage.js';
import { LegacySubmissionsRedirect } from '../src/components/admin/submissions/LegacyRedirect.js';
import { SUBMISSION_PAGE_LIST } from '../src/components/admin/submissions/pages.js';

let location = '';
let go: ReturnType<typeof useNavigate>;
const Spy: React.FC = () => {
  const here = useLocation();
  location = `${here.pathname}${here.search}`;
  go = useNavigate();
  return null;
};

const show = (...history: string[]) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ToastProvider>
        <MemoryRouter useTransitions={false} initialEntries={history}>
          <Spy />
          <Routes>
            {SUBMISSION_PAGE_LIST.map((p) => (
              <Route key={p.id} path={p.path} element={<AdminPapersPage pageId={p.id} />} />
            ))}
            <Route path="/admin/submissions" element={<LegacySubmissionsRedirect />} />
            <Route path="/admin/submissions/:paperId" element={<LegacySubmissionsRedirect />} />
            <Route path="/admin/papers/:paperId" element={<p>one paper</p>} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );

describe('the Submissions pages and their address', () => {
  let asked: AdminPapersParams[];
  const last = () => asked[asked.length - 1];

  beforeEach(() => {
    asked = [];
    vi.spyOn(adminApi, 'listPapers').mockImplementation(async (params) => {
      asked.push(params);
      return { items: [], meta: { page: 1, pageSize: 15, totalCount: 0, totalPages: 1 } };
    });
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it.each(SUBMISSION_PAGE_LIST)(
    '$path asks for its stage and explains an empty list',
    async (page) => {
      show(page.path);
      expect(screen.getByRole('heading', { level: 1, name: page.title })).toBeInTheDocument();
      expect(await screen.findByRole('heading', { name: page.empty.title })).toBeInTheDocument();
      expect(last().stage).toBe(page.stage);
      expect(last()).toMatchObject({ sortBy: 'submittedAt', sortOrder: 'desc', page: 1 });
    },
  );

  it('fills the fields from a shared link', async () => {
    show(
      '/admin/papers/all?search=graph&stage=new&status=SUBMITTED&declined=true&from=2026-01-02&sortBy=title&sortOrder=asc',
    );
    expect(screen.getByLabelText('Search submissions')).toHaveValue('graph');
    expect(screen.getByLabelText('Stage group')).toHaveValue('new');
    expect(screen.getByLabelText('Exact status')).toHaveValue('SUBMITTED');
    expect(screen.getByLabelText('Submitted from')).toHaveValue('2026-01-02');
    expect(screen.getByLabelText('Sort by')).toHaveValue('title:asc');
    expect(screen.getByRole('checkbox', { name: /Reviewer declined/ })).toBeChecked();
    await waitFor(() =>
      expect(last()).toMatchObject({
        search: 'graph',
        stage: 'new',
        status: 'SUBMITTED',
        evaluatorDeclined: 'true',
        sortBy: 'title',
        sortOrder: 'asc',
      }),
    );
  });

  it('writes each choice to the address, and Back brings the previous filters and fields back', async () => {
    show('/admin/papers/all');
    fireEvent.click(screen.getByRole('button', { name: 'More filters' })); // advanced fields start hidden
    fireEvent.change(screen.getByLabelText('Stage group'), { target: { value: 'rejected' } });
    expect(location).toBe('/admin/papers/all?stage=rejected');
    fireEvent.change(screen.getByLabelText('Exact status'), { target: { value: 'REJECTED' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /Reviewer declined/ }));
    expect(location).toBe('/admin/papers/all?stage=rejected&status=REJECTED&declined=true');
    // another stage group drops the status that no longer fits
    fireEvent.change(screen.getByLabelText('Stage group'), { target: { value: 'published' } });
    expect(location).toBe('/admin/papers/all?stage=published&declined=true');

    await act(async () => go(-1));
    expect(location).toBe('/admin/papers/all?stage=rejected&status=REJECTED&declined=true');
    expect(screen.getByLabelText('Stage group')).toHaveValue('rejected');
    expect(screen.getByLabelText('Exact status')).toHaveValue('REJECTED');
    await act(async () => go(-1));
    expect(screen.getByRole('checkbox', { name: /Reviewer declined/ })).not.toBeChecked();
  });

  it('commits typing after a pause, as one history entry that Back undoes, field included', async () => {
    show('/admin/papers/all?stage=new');
    const search = screen.getByLabelText('Search submissions');
    fireEvent.change(search, { target: { value: 'gra' } });
    expect(location).toBe('/admin/papers/all?stage=new'); // not on every key
    await waitFor(() => expect(location).toBe('/admin/papers/all?search=gra&stage=new'));
    fireEvent.change(search, { target: { value: 'graphs' } }); // refining replaces that entry
    await waitFor(() => expect(location).toBe('/admin/papers/all?search=graphs&stage=new'));

    await act(async () => go(-1));
    expect(location).toBe('/admin/papers/all?stage=new');
    expect(search).toHaveValue('');
    // and the field does not push its old text back afterwards
    await new Promise((r) => setTimeout(r, 450));
    expect(location).toBe('/admin/papers/all?stage=new');
  });

  it('clears everything, half-typed text included', async () => {
    show('/admin/papers/all?search=graph&declined=true');
    fireEvent.change(screen.getByLabelText('Subject category'), { target: { value: 'Phys' } });
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(location).toBe('/admin/papers/all');
    await new Promise((r) => setTimeout(r, 450));
    expect(location).toBe('/admin/papers/all');
    expect(screen.getByLabelText('Search submissions')).toHaveValue('');
    expect(screen.queryByRole('button', { name: 'Clear filters' })).not.toBeInTheDocument();
    // the clear remounted the bar fresh (advanced fields start hidden again); half-typed text is gone
    fireEvent.click(screen.getByRole('button', { name: 'More filters' }));
    expect(screen.getByLabelText('Subject category')).toHaveValue('');
  });

  it('offers a way to every paper when a workflow page finds nothing', async () => {
    show('/admin/papers?search=JRN-2026-0042');
    const everywhere = await screen.findByRole('link', { name: 'Search all papers' });
    expect(everywhere).toHaveAttribute('href', '/admin/papers/all?search=JRN-2026-0042');
  });

  it('does not carry typed text from one page to another', async () => {
    show('/admin/papers');
    fireEvent.change(screen.getByLabelText('Search submissions'), { target: { value: 'abc' } });
    await act(async () => go('/admin/papers/reviewing'));
    await new Promise((r) => setTimeout(r, 450));
    expect(location).toBe('/admin/papers/reviewing');
    expect(screen.getByLabelText('Search submissions')).toHaveValue('');
  });

  it.each([
    ['/admin/papers?status=ACCEPTED', '/admin/papers/all?status=ACCEPTED'],
    ['/admin/submissions', '/admin/papers'],
    ['/admin/submissions/abc-123', '/admin/papers/abc-123'],
    ['/admin/submissions?status=PUBLISHED', '/admin/papers/all?status=PUBLISHED'],
  ])('keeps the old link %s working', async (from, to) => {
    show(from);
    await waitFor(() => expect(location).toBe(to));
  });

  it('steps back to the last page that exists when papers have moved on', async () => {
    vi.mocked(adminApi.listPapers).mockImplementation(async (params) => {
      asked.push(params);
      return {
        items: [],
        meta: { page: params.page!, pageSize: 15, totalCount: 20, totalPages: 2 },
      };
    });
    show('/admin/papers?page=5');
    await waitFor(() => expect(location).toBe('/admin/papers?page=2'));
  });
});
