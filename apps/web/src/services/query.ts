/** Builds a query string, skipping undefined / empty values. */
export function qs(params: Record<string, string | number | boolean | undefined | null>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

export interface PageMeta {
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
}

export interface Paged<T> {
  items: T[];
  meta: PageMeta;
}

export function toPaged<T>(res: { data: T[]; meta?: Partial<PageMeta> }): Paged<T> {
  return {
    items: res.data,
    meta: {
      page: res.meta?.page ?? 1,
      pageSize: res.meta?.pageSize ?? res.data.length,
      totalCount: res.meta?.totalCount ?? res.data.length,
      totalPages: res.meta?.totalPages ?? 1,
    },
  };
}
