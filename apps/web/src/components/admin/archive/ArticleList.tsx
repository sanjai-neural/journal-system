import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDown, ArrowUp, GripVertical, Upload } from 'lucide-react';
import type { IssueArticleDTO } from '@journal/shared-types';
import { Badge, Button, DataTable, Td, Th } from '../../ui/index.js';
import { moveItem, pageRangeText } from './logic.js';

interface Props {
  articles: IssueArticleDTO[];
  editable: boolean;
  /** True while a change is being saved: ordering waits for it. */
  busy: boolean;
  onReorder: (publicationIds: string[]) => void;
  onRemove: (article: IssueArticleDTO) => void;
  onUpload: (article: IssueArticleDTO, file: File) => void;
  onEdit: (article: IssueArticleDTO) => void;
}

const MOVE =
  'inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 disabled:cursor-not-allowed disabled:opacity-40';

/**
 * The articles of an issue in order. Rows can be dragged; the "Move up" and "Move down" buttons do the same from the
 * keyboard, keep focus on the article that moved, and every move is announced.
 */
export const ArticleList: React.FC<Props> = ({
  articles,
  editable,
  busy,
  onReorder,
  onRemove,
  onUpload,
  onEdit,
}) => {
  const [dragged, setDragged] = useState<number | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const focusAfter = useRef<{ id: string; direction: 'up' | 'down' } | null>(null);
  const inputs = useRef(new Map<string, HTMLInputElement>());

  // once the new order is on screen (and the buttons are usable again), give focus back to the article that moved
  useEffect(() => {
    const wanted = focusAfter.current;
    if (!wanted || busy) return;
    const button = (direction: 'up' | 'down') =>
      document.getElementById(`move-${direction}-${wanted.id}`) as HTMLButtonElement | null;
    const preferred = button(wanted.direction);
    const target =
      preferred && !preferred.disabled
        ? preferred
        : button(wanted.direction === 'up' ? 'down' : 'up');
    target?.focus();
    focusAfter.current = null;
  }, [articles, busy]);

  const move = (from: number, to: number, direction?: 'up' | 'down') => {
    const next = moveItem(articles, from, to);
    if (next === articles) return;
    const moved = articles[from];
    if (direction) focusAfter.current = { id: moved.publicationId, direction };
    setAnnouncement(`Moved ${moved.paperCode} to position ${to + 1} of ${articles.length}.`);
    onReorder(next.map((a) => a.publicationId));
  };

  return (
    <>
      <p role="status" aria-live="polite" className="sr-only" data-testid="order-announcement">
        {announcement}
      </p>
      <DataTable caption="Articles of the issue, in order">
        <thead>
          <tr>
            <Th className="w-28">Order</Th>
            <Th>Article</Th>
            <Th className="w-24">Pages</Th>
            <Th className="w-32">Camera-ready</Th>
            <Th className="w-44">
              <span className="sr-only">Actions</span>
            </Th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {articles.map((a, index) => (
            <tr
              key={a.publicationId}
              data-article={a.paperCode}
              draggable={editable && !busy}
              onDragStart={(e) => {
                setDragged(index);
                e.dataTransfer?.setData('text/plain', a.publicationId);
              }}
              onDragOver={(e) => {
                if (dragged !== null) e.preventDefault();
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragged !== null) move(dragged, index);
                setDragged(null);
              }}
              onDragEnd={() => setDragged(null)}
              className={dragged === index ? 'bg-indigo-50' : undefined}
            >
              <Td>
                <div className="flex items-center gap-1">
                  {editable ? (
                    <GripVertical
                      className="h-4 w-4 flex-shrink-0 cursor-grab text-slate-500"
                      aria-hidden="true"
                    />
                  ) : null}
                  <span className="w-5 text-center font-semibold tabular-nums">{index + 1}</span>
                  {editable ? (
                    <>
                      <button
                        type="button"
                        id={`move-up-${a.publicationId}`}
                        className={MOVE}
                        disabled={busy || index === 0}
                        aria-label={`Move ${a.paperCode} up`}
                        onClick={() => move(index, index - 1, 'up')}
                      >
                        <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        id={`move-down-${a.publicationId}`}
                        className={MOVE}
                        disabled={busy || index === articles.length - 1}
                        aria-label={`Move ${a.paperCode} down`}
                        onClick={() => move(index, index + 1, 'down')}
                      >
                        <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </>
                  ) : null}
                </div>
              </Td>
              <Td>
                <Link
                  to={`/admin/papers/${a.paperId}`}
                  className="font-semibold text-slate-900 hover:text-indigo-700 hover:underline"
                >
                  {a.title}
                </Link>
                <p className="text-xs text-slate-600">
                  <span className="font-mono">{a.paperCode}</span> · {a.authorsLabel}
                  {a.articleNumber ? ` · Article ${a.articleNumber}` : ''}
                  {a.doi ? ` · ${a.doi}` : ''}
                </p>
                <div className="mt-1 flex flex-wrap gap-1">
                  {a.isRetracted ? <Badge tone="rose">Retracted</Badge> : null}
                  {a.isOnlineFirst ? <Badge tone="sky">Online First</Badge> : null}
                  {a.publishedAt && !a.isOnlineFirst && !a.isRetracted ? (
                    <Badge tone="emerald">Published</Badge>
                  ) : null}
                </div>
              </Td>
              <Td className="whitespace-nowrap tabular-nums">
                {pageRangeText(a.startPage, a.endPage)}
              </Td>
              <Td className="text-xs">
                {a.hasCameraReadyFile ? (
                  <>
                    PDF uploaded
                    <span className="block text-slate-600">
                      {a.cameraReadyPageCount
                        ? `${a.cameraReadyPageCount} page${a.cameraReadyPageCount === 1 ? '' : 's'}`
                        : 'Pages unknown'}
                    </span>
                  </>
                ) : (
                  <span className="font-semibold text-danger-800">No PDF yet</span>
                )}
              </Td>
              <Td>
                {editable ? (
                  <div className="flex flex-wrap justify-end gap-1">
                    {!a.publishedAt ? (
                      <>
                        <input
                          ref={(el) => {
                            if (el) inputs.current.set(a.publicationId, el);
                          }}
                          type="file"
                          accept="application/pdf,.pdf"
                          className="sr-only"
                          tabIndex={-1}
                          aria-label={`Camera-ready PDF for ${a.paperCode}`}
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (file) onUpload(a, file);
                            e.target.value = '';
                          }}
                        />
                        <Button
                          size="sm"
                          variant="secondary"
                          icon={<Upload className="h-3.5 w-3.5" />}
                          disabled={busy}
                          onClick={() => inputs.current.get(a.publicationId)?.click()}
                        >
                          {a.hasCameraReadyFile ? 'Replace PDF' : 'Upload PDF'}
                          <span className="sr-only"> for {a.paperCode}</span>
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={busy}
                          onClick={() => onEdit(a)}
                        >
                          Details<span className="sr-only"> of {a.paperCode}</span>
                        </Button>
                      </>
                    ) : null}
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => onRemove(a)}>
                      Remove<span className="sr-only"> {a.paperCode}</span>
                    </Button>
                  </div>
                ) : null}
              </Td>
            </tr>
          ))}
        </tbody>
      </DataTable>
    </>
  );
};
