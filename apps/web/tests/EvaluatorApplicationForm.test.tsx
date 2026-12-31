import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import {
  EvaluatorApplicationForm,
  parseKeywords,
  validateApplication,
} from '../src/components/public/EvaluatorApplicationForm.js';
import { applicationsApi } from '../src/services/applications.api.js';
import { ApiClientError } from '../src/services/api-client.js';

const valid = {
  firstName: 'Grace',
  lastName: 'Hopper',
  email: 'grace@navy.example.test',
  affiliation: 'Naval Research Institute',
  discipline: 'Computer Science',
  keywords: 'compilers, languages',
  orcid: '',
  declaration: true,
  website: '',
};
const pdf = new File(['%PDF-1.4'], 'cv.pdf', { type: 'application/pdf' });
const png = new File(['png'], 'me.png', { type: 'image/png' });
const addPhoto = (container: HTMLElement) =>
  fireEvent.change(container.querySelector('input[type="file"][accept^="image"]') as Element, {
    target: { files: [png] },
  });

describe('validateApplication', () => {
  it('accepts a complete application', () => {
    expect(validateApplication(valid, pdf, png)).toEqual({});
  });

  it('reports every missing or malformed field with a message that says how to fix it', () => {
    const errors = validateApplication(
      {
        ...valid,
        firstName: '',
        email: 'nope',
        keywords: ' , ',
        orcid: '1234',
        declaration: false,
      },
      null,
      null,
    );
    expect(Object.keys(errors).sort()).toEqual([
      'cv',
      'declaration',
      'email',
      'firstName',
      'keywords',
      'orcid',
      'photo',
    ]);
    expect(errors.email).toMatch(/name@university\.edu/);
    expect(errors.orcid).toMatch(/0000-0002-1825-0097/);
  });

  it('checks the CV type and size, and the keyword count', () => {
    expect(validateApplication(valid, new File(['x'], 'cv.exe'), png).cv).toMatch(/PDF or Word/);
    const big = new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'cv.pdf');
    expect(validateApplication(valid, big, png).cv).toMatch(/5 MB/);
    expect(
      validateApplication({ ...valid, keywords: 'a1,b2,c3,d4,e5,f6,g7,h8,i9,j10,k11' }, pdf, png)
        .keywords,
    ).toMatch(/maximum is 10/);
  });

  it('parses keywords separated by commas, semicolons or new lines', () => {
    expect(parseKeywords('a1, b2;c3\n d4 ,, ')).toEqual(['a1', 'b2', 'c3', 'd4']);
  });
});

describe('EvaluatorApplicationForm', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  const renderForm = () =>
    render(
      <MemoryRouter>
        <EvaluatorApplicationForm />
      </MemoryRouter>,
    );

  it('labels every control and hides its honeypot from assistive technology and the keyboard', () => {
    const { container } = renderForm();
    for (const name of [
      'First name',
      'Last name',
      'E-mail address',
      'Affiliation',
      'Discipline',
      'Keywords',
      'ORCID iD (optional)',
    ]) {
      expect(screen.getByLabelText(new RegExp(name.replace(/[()]/g, '\\$&'), 'i'))).toBeDefined();
    }
    expect(screen.getByLabelText(/I declare that I have no conflict/)).toBeDefined();
    const honeypot = container.querySelector('input[name="website"]') as HTMLInputElement;
    expect(honeypot.tabIndex).toBe(-1);
    expect(honeypot.closest('[aria-hidden="true"]')).not.toBeNull();
  });

  it('refuses an empty submission, sends nothing, and moves focus to an error summary that links to each field', async () => {
    const submit = vi.spyOn(applicationsApi, 'submit');
    renderForm();
    fireEvent.click(screen.getByRole('button', { name: 'Send application' }));

    const summary = await screen.findByRole('alert');
    expect(summary.textContent).toMatch(/Please correct the following/);
    await waitFor(() => expect(document.activeElement).toBe(summary));
    const link = screen.getByRole('link', { name: 'First name' });
    expect(link.getAttribute('href')).toBe('#application-firstName');
    expect(document.getElementById('application-firstName')).not.toBeNull();
    expect(submit).not.toHaveBeenCalled();
  });

  it('submits the form data (CV as a file part, declaration as true) and then confirms without promising an account', async () => {
    const submit = vi
      .spyOn(applicationsApi, 'submit')
      .mockResolvedValue({ message: 'Thank you. Your application has been received.' });
    const { container } = renderForm();

    const fill = (label: RegExp, value: string) =>
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    fill(/First name/i, 'Grace');
    fill(/Last name/i, 'Hopper');
    fill(/E-mail address/i, 'grace@navy.example.test');
    fill(/Affiliation/i, 'Naval Research Institute');
    fill(/Discipline/i, 'Computer Science');
    fill(/Keywords/i, 'compilers, languages');
    fireEvent.change(container.querySelector('input[type="file"]') as HTMLInputElement, {
      target: { files: [pdf] },
    });
    addPhoto(container);
    fireEvent.click(screen.getByLabelText(/I declare that I have no conflict/));
    fireEvent.click(screen.getByRole('button', { name: 'Send application' }));

    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    const form = submit.mock.calls[0][0] as FormData;
    expect(form.get('email')).toBe('grace@navy.example.test');
    expect(form.get('keywords')).toBe('compilers, languages');
    expect(form.get('conflictDeclaration')).toBe('true');
    expect(form.get('website')).toBe('');
    expect((form.get('cv') as File).name).toBe('cv.pdf');
    expect((form.get('photo') as File).name).toBe('me.png');

    const heading = await screen.findByRole('heading', { name: 'Application received' });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(screen.getByText(/No account has been created/)).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Send application' })).toBeNull();
  });

  it('shows the server’s explanation and maps field errors back onto the form', async () => {
    vi.spyOn(applicationsApi, 'submit').mockRejectedValue(
      new ApiClientError('Request payload validation failed', 400, 'VALIDATION_ERROR', [
        { field: 'orcid', message: 'Invalid ORCID format (e.g., 0000-0002-1825-0097)' },
      ]),
    );
    const { container } = renderForm();
    const fill = (label: RegExp, value: string) =>
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    fill(/First name/i, 'Grace');
    fill(/Last name/i, 'Hopper');
    fill(/E-mail address/i, 'grace@navy.example.test');
    fill(/Affiliation/i, 'Naval Research Institute');
    fill(/Discipline/i, 'Computer Science');
    fill(/Keywords/i, 'compilers');
    fireEvent.change(container.querySelector('input[type="file"]') as HTMLInputElement, {
      target: { files: [pdf] },
    });
    addPhoto(container);
    fireEvent.click(screen.getByLabelText(/I declare that I have no conflict/));
    fireEvent.click(screen.getByRole('button', { name: 'Send application' }));

    const summary = await screen.findByRole('alert');
    expect(summary.textContent).toMatch(/Request payload validation failed/);
    expect(summary.textContent).toMatch(/ORCID iD/);
    expect(screen.queryByRole('heading', { name: 'Application received' })).toBeNull();
  });
});
