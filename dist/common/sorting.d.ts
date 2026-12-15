export type SortOrder = 'asc' | 'desc';
export declare function resolveOrderBy<T = Record<string, SortOrder>>(sortBy: string | undefined, sortOrder: string | undefined, allowed: Record<string, string>, fallbackKey: string): T;
