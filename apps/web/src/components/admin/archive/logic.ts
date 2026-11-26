import type { IssueSummaryDTO, VolumeDTO } from '@journal/shared-types';

/** The article moved one place (or to any index). Returns the same array when nothing would change. */
export function moveItem<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list;
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

export interface IssueSuggestion {
  volumeId: string;
  volumeNumber: number;
  number: number;
  /** Information only: the journal's usual number of issues per volume has been reached. */
  hint: string | null;
}

/** "Create next issue": the next free number in a volume. The journal's usual count is a hint, never a rule. */
export function suggestNextIssue(
  volume: Pick<VolumeDTO, 'id' | 'number'>,
  issues: Array<Pick<IssueSummaryDTO, 'volumeId' | 'number'>>,
  issuesPerVolume: number | null,
): IssueSuggestion {
  const numbers = issues.filter((i) => i.volumeId === volume.id).map((i) => i.number);
  const number = numbers.length === 0 ? 1 : Math.max(...numbers) + 1;
  return {
    volumeId: volume.id,
    volumeNumber: volume.number,
    number,
    hint:
      issuesPerVolume && number > issuesPerVolume
        ? `A volume of this journal usually has ${issuesPerVolume} issue${issuesPerVolume === 1 ? '' : 's'}. You can still create issue ${number}, or start a new volume.`
        : null,
  };
}

/** The next volume number and its likely year. */
export function suggestNextVolume(
  volumes: Array<Pick<VolumeDTO, 'number' | 'year'>>,
  thisYear: number,
): { number: number; year: number } {
  if (volumes.length === 0) return { number: 1, year: thisYear };
  const latest = volumes.reduce((a, b) => (b.number > a.number ? b : a));
  return { number: latest.number + 1, year: Math.max(thisYear, latest.year) };
}

const two = (n: number) => String(n).padStart(2, '0');

/** An ISO instant as the value of a datetime-local field, in the editor's own time zone. */
export function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** The ISO instant of a datetime-local value, or null if it is not a complete date and time. */
export function fromLocalInput(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** Why a scheduled time cannot be used yet, or null when it can. */
export function scheduleProblem(value: string, now: Date = new Date()): string | null {
  const iso = fromLocalInput(value);
  if (!iso) return 'Choose a date and time.';
  return new Date(iso).getTime() <= now.getTime()
    ? 'The release time must be in the future.'
    : null;
}

export const pageRangeText = (start: number | null, end: number | null): string =>
  start === null && end === null ? '—' : `${start ?? '?'}–${end ?? '?'}`;
