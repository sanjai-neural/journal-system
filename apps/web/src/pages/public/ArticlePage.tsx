import React, { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Copy, Download, ExternalLink, FileX } from 'lucide-react';
import { archiveApi } from '../../services/archive.api.js';
import { useArticle, useCitation } from '../../hooks/useArchive.js';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  Spinner,
  Tabs,
  useToast,
  ViewDocumentButton,
} from '../../components/ui/index.js';
import { formatDate } from '../../utils/format.js';
import { pagesText } from '../../components/archive/placement.js';
import { ReviewNotice } from '../../components/archive/ReviewNotice.js';
import { journalBasePath } from '../../utils/journal-path.js';

const CitationPanel: React.FC<{ identifier: string; journalSlug?: string }> = ({
  identifier,
  journalSlug,
}) => {
  const [format, setFormat] = useState<'bibtex' | 'apa'>('apa');
  const toast = useToast();
  const { data, isLoading } = useCitation(identifier, format, true, journalSlug);
  const copy = async () => {
    if (!data) return;
    try {
      await navigator.clipboard.writeText(data.text);
      toast.success('Citation copied to the clipboard.');
    } catch {
      toast.error('Copying is not available in this browser. Select the text manually.');
    }
  };
  const body = (
    <div className="space-y-3">
      <pre
        className="whitespace-pre-wrap break-words rounded-lg bg-slate-50 p-4 font-mono text-xs leading-relaxed text-slate-800"
        aria-live="polite"
      >
        {isLoading ? 'Loading…' : data?.text}
      </pre>
      <Button
        size="sm"
        variant="secondary"
        icon={<Copy className="h-3.5 w-3.5" />}
        onClick={copy}
        disabled={!data}
      >
        Copy citation
      </Button>
    </div>
  );
  return (
    <Tabs
      label="Citation format"
      activeId={format}
      onChange={(id) => setFormat(id as 'bibtex' | 'apa')}
      tabs={[
        { id: 'apa', label: 'APA 7', content: body },
        { id: 'bibtex', label: 'BibTeX', content: body },
      ]}
    />
  );
};

export const ArticlePage: React.FC = () => {
  const { identifier = '', journalSlug } = useParams<{
    identifier: string;
    journalSlug?: string;
  }>();
  const base = journalBasePath(journalSlug);
  const { data: a, isLoading, isError } = useArticle(identifier, journalSlug);

  if (isLoading) return <Spinner label="Loading article…" />;
  if (isError || !a) {
    return (
      <div className="mx-auto max-w-xl space-y-4">
        <Alert tone="error" title="Article not found">
          It may not have been published yet, or the link is incorrect.
        </Alert>
        <Link
          to={`${base}/archive`}
          className="text-sm font-semibold text-accent-600 hover:underline"
        >
          Browse the archive
        </Link>
      </div>
    );
  }

  const pages = pagesText(a);

  return (
    <article className="mx-auto max-w-4xl space-y-6">
      <Link
        to={`${base}/archive`}
        className="inline-flex items-center gap-1.5 text-xs font-semibold text-accent-600 hover:text-accent-800"
      >
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> Archive
      </Link>

      {a.retraction ? (
        <Alert tone="error" title={`Retracted on ${formatDate(a.retraction.retractedAt)}`}>
          {a.retraction.reason} The full text is no longer distributed; the bibliographic record is
          preserved for citation integrity.
        </Alert>
      ) : null}

      <header className="space-y-3 border-b border-slate-200 pb-6">
        <h1 className="font-serif text-3xl font-bold leading-tight text-slate-900">{a.title}</h1>
        <ReviewNotice notice={a.reviewNotice} prominent />
        <ul className="flex flex-wrap gap-x-6 gap-y-2" aria-label="Authors">
          {a.authors.map((author) => (
            <li key={`${author.name}-${author.affiliation}`} className="text-sm">
              <span className="font-semibold text-slate-900">{author.name}</span>
              <span className="block text-xs text-slate-500">{author.affiliation}</span>
              {author.orcid ? (
                <a
                  href={`https://orcid.org/${author.orcid}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-xs text-accent-600 hover:underline"
                >
                  ORCID {author.orcid} <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
                </a>
              ) : null}
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
          <Badge tone="emerald">Open access</Badge>
          <Badge tone="slate">{a.subjectCategory}</Badge>
          {a.isOnlineFirst ? <Badge tone="sky">Online First</Badge> : null}
          <span>
            {a.issueId ? (
              <Link
                to={`${base}/archive/issues/${a.issueId}`}
                className="font-semibold text-accent-700 underline underline-offset-2"
              >
                Volume {a.volume}, Issue {a.issue}
              </Link>
            ) : (
              'Published ahead of an issue'
            )}
            {pages ? `, ${pages}` : ''}
          </span>
          <span>· Published {formatDate(a.publishedAt)}</span>
          {a.doi ? (
            <a
              href={`https://doi.org/${a.doi}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 font-mono text-accent-700 hover:underline"
            >
              https://doi.org/{a.doi} <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          ) : null}
        </div>
      </header>

      <section aria-labelledby="abstract-heading" className="max-w-[70ch] space-y-3">
        <h2
          id="abstract-heading"
          className="text-xs font-semibold uppercase tracking-wider text-slate-500"
        >
          Abstract
        </h2>
        <p className="whitespace-pre-line font-serif text-base leading-relaxed text-slate-800">
          {a.abstract}
        </p>
      </section>

      <div className="flex flex-wrap items-center gap-3">
        {a.pdfAvailable ? (
          <>
            <ViewDocumentButton
              label="View PDF"
              size="md"
              variant="primary"
              title={a.title}
              fetchFile={() => archiveApi.fetchPdf(a.id, journalSlug)}
            />
            <a
              href={archiveApi.pdfUrl(a.id, journalSlug)}
              download
              className="inline-flex items-center gap-2 rounded-lg border border-accent-600 px-4 py-2 text-sm font-semibold text-accent-700 hover:bg-accent-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 focus-visible:ring-offset-2"
            >
              <Download className="h-4 w-4" aria-hidden="true" /> Download PDF
            </a>
          </>
        ) : (
          <span className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2 text-sm text-slate-500">
            <FileX className="h-4 w-4" aria-hidden="true" /> Full text unavailable
          </span>
        )}
      </div>

      <Card>
        <CardHeader title="Cite this article" />
        <div className="p-5">
          <CitationPanel identifier={a.id} journalSlug={journalSlug} />
        </div>
      </Card>

      <div className="flex flex-wrap gap-1.5">
        {a.keywords.map((k) => (
          <Badge key={k} tone="slate">
            {k}
          </Badge>
        ))}
      </div>
    </article>
  );
};
