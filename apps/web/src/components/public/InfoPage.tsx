import React from 'react';
import { Seo } from '../layout/Seo.js';
import { CONTACT_EMAIL } from '../../content/siteDetails.js';

export const infoLink = 'font-semibold text-accent-700 underline underline-offset-2';

/** A fact from siteDetails.ts, or a marker that cannot be mistaken for finished text while it is missing. */
export const Detail: React.FC<{ value: string | null; label: string }> = ({ value, label }) =>
  value ? (
    <>{value}</>
  ) : (
    <mark className="rounded bg-warning-50 px-1.5 py-0.5 font-medium text-warning-900">
      [To be confirmed: {label}]
    </mark>
  );

export const ContactEmail: React.FC = () => (
  <a href={`mailto:${CONTACT_EMAIL}`} className={infoLink}>
    {CONTACT_EMAIL}
  </a>
);

export const InfoSection: React.FC<{ title: string; children: React.ReactNode }> = ({
  title,
  children,
}) => (
  <section className="space-y-3 leading-relaxed text-slate-700">
    <h2 className="font-serif text-2xl font-bold text-slate-900">{title}</h2>
    {children}
  </section>
);

export const InfoList: React.FC<{ items: ReadonlyArray<React.ReactNode> }> = ({ items }) => (
  <ul className="list-disc space-y-2 pl-6">
    {items.map((item, index) => (
      <li key={index}>{item}</li>
    ))}
  </ul>
);

/** The shared layout of the text pages: About, Contact and Privacy. */
export const InfoPage: React.FC<{
  title: string;
  intro: React.ReactNode;
  children: React.ReactNode;
}> = ({ title, intro, children }) => (
  <article className="mx-auto max-w-3xl space-y-10">
    <Seo title={title} />
    <header className="space-y-4">
      <h1 className="font-serif text-4xl font-bold leading-tight text-slate-900">{title}</h1>
      <p className="text-lg leading-relaxed text-slate-700">{intro}</p>
    </header>
    {children}
  </article>
);
