export interface PaginationRange {
  start: number;
  end: number;
  total: number;
}

function safeCount(value: number): number {
  return Number.isFinite(value)
    ? Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.floor(value)))
    : 0;
}

/** Calculate display bounds without changing the requested page or dataset. */
export function getPaginationRange(
  total: number,
  curPage: number,
  size: number,
): PaginationRange {
  const count = safeCount(total);
  const pageSize = safeCount(size);
  const page = Math.max(1, safeCount(curPage));
  const offset = (page - 1) * pageSize;
  if (count === 0 || pageSize === 0 || offset >= count) {
    return { start: 0, end: 0, total: count };
  }
  return {
    start: offset + 1,
    end: Math.min(count, offset + pageSize),
    total: count,
  };
}
