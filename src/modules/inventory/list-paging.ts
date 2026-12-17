import type { PaginatedResult } from '@nusa-erp/core-manifest';

/** Opt-in paging of a list endpoint: undefined (the whole list, the historical behaviour) unless `page` or `limit` is given */
export function pagingOf(q: { page?: number; limit?: number }): { page: number; limit: number; skip: number } | undefined {
  if (q.page === undefined && q.limit === undefined) return undefined;
  const page = q.page ?? 1;
  const limit = q.limit ?? 50;
  return { page, limit, skip: (page - 1) * limit };
}

export function pageOf<T>(items: T[], total: number, paging: { page: number; limit: number }): PaginatedResult<T> {
  return { items, total, page: paging.page, limit: paging.limit, totalPages: Math.max(1, Math.ceil(total / paging.limit)) };
}
