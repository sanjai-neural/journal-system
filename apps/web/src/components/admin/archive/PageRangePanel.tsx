import React, { useState } from 'react';
import type { IssueDetailDTO, PageRangePreviewDTO } from '@journal/shared-types';
import { useArchiveAction } from '../../../hooks/useArchiveAdmin.js';
import { archiveAdminApi } from '../../../services/archive-admin.api.js';
import { toErrorMessage } from '../../../utils/errors.js';
import { Alert, Button, Card, CardHeader, DataTable, Td, TextInput, Th } from '../../ui/index.js';
import { pageRangeText } from './logic.js';

/** Proposes page ranges from the order and the PDFs. Nothing changes until the editor applies them. */
export const PageRangePanel: React.FC<{
  issue: IssueDetailDTO;
  onStale: (message: string) => void;
}> = ({ issue, onStale }) => {
  const [firstPage, setFirstPage] = useState('1');
  const [result, setResult] = useState<{ version: number; preview: PageRangePreviewDTO } | null>(
    null,
  );
  const [failed, setFailed] = useState('');
  const [loading, setLoading] = useState(false);
  const apply = useArchiveAction(
    (page: number) => archiveAdminApi.applyPages(issue.id, issue.version, page),
    { success: 'Page ranges updated.', onDone: () => setResult(null), onStale },
  );
  const valid = Number.isInteger(Number(firstPage)) && Number(firstPage) >= 1;
  // a proposal made for an earlier state of the issue is no longer shown
  const preview = result && result.version === issue.version ? result.preview : null;

  const compute = async () => {
    setLoading(true);
    setFailed('');
    try {
      const next = await archiveAdminApi.previewPages(issue.id, Number(firstPage));
      setResult({ version: issue.version, preview: next });
    } catch (error) {
      setFailed(toErrorMessage(error, 'The page ranges could not be computed.'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Card as="section">
      <CardHeader
        title="Page ranges"
        subtitle="Computed from the article order and the length of each camera-ready PDF."
      />
      <div className="space-y-3 p-4">
        <div className="flex flex-wrap items-end gap-3">
          <TextInput
            containerClassName="w-40"
            label="First page"
            type="number"
            min={1}
            value={firstPage}
            onChange={(e) => {
              setFirstPage(e.target.value);
              setResult(null);
            }}
          />
          <Button
            variant="secondary"
            loading={loading}
            disabled={!valid || issue.articles.length === 0}
            onClick={() => void compute()}
          >
            Preview page ranges
          </Button>
        </div>
        <div aria-live="polite" className="space-y-3">
          {failed ? <Alert tone="error">{failed}</Alert> : null}
          {preview ? (
            <>
              {preview.currentOverlaps.length > 0 ? (
                <Alert tone="error" title="The stored page ranges overlap">
                  <ul>
                    {preview.currentOverlaps.map((o) => (
                      <li key={o}>{o}</li>
                    ))}
                  </ul>
                </Alert>
              ) : null}
              <DataTable caption="Proposed page ranges">
                <thead>
                  <tr>
                    <Th>Article</Th>
                    <Th className="w-24">PDF pages</Th>
                    <Th className="w-28">Now</Th>
                    <Th className="w-56">Proposed</Th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {preview.rows.map((row) => (
                    <tr key={row.publicationId}>
                      <Td className="font-mono text-xs">{row.paperCode}</Td>
                      <Td className="tabular-nums">{row.pageCount ?? 'unknown'}</Td>
                      <Td className="tabular-nums">
                        {pageRangeText(row.current.startPage, row.current.endPage)}
                      </Td>
                      <Td>
                        {row.proposed ? (
                          <span className="font-semibold tabular-nums">
                            {pageRangeText(row.proposed.startPage, row.proposed.endPage)}
                          </span>
                        ) : (
                          <span className="text-xs font-medium text-danger-800">{row.problem}</span>
                        )}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
              <Button
                disabled={!preview.canApply}
                loading={apply.isPending}
                onClick={() => apply.mutate(preview.firstPage)}
              >
                Apply these page ranges
              </Button>
            </>
          ) : null}
        </div>
      </div>
    </Card>
  );
};
