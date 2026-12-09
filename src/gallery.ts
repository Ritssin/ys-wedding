/** Existing photos keep this until a new upload sends a measured score. */
export const NEUTRAL_VIBRANCY = 0.5;

export const FEATURED_LIMIT = 8;

export function parseVibrancy(value: string | null | undefined): number {
  if (value == null || value.trim() === "") return NEUTRAL_VIBRANCY;
  const score = Number(value);
  if (!Number.isFinite(score) || score < 0 || score > 1) {
    throw new RangeError("vibrancy");
  }
  return score;
}

export interface RankPhoto {
  id: string;
  likeCount: number;
  vibrancy: number;
  pinned: boolean;
  createdAt: number;
}

/**
 * Pinned photos first, then photos that have likes (by count, then vibrancy),
 * then the most colourful remaining photos.
 */
export function rankFeatured<T extends RankPhoto>(photos: T[], limit = FEATURED_LIMIT): T[] {
  return [...photos]
    .sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      const aLiked = a.likeCount > 0 ? 1 : 0;
      const bLiked = b.likeCount > 0 ? 1 : 0;
      if (aLiked !== bLiked) return bLiked - aLiked;
      if (a.likeCount !== b.likeCount) return b.likeCount - a.likeCount;
      if (a.vibrancy !== b.vibrancy) return b.vibrancy - a.vibrancy;
      if (a.createdAt !== b.createdAt) return b.createdAt - a.createdAt;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    })
    .slice(0, limit);
}

/** Second tap from the same device removes the like instead of adding another. */
export function nextLike(currentlyLiked: boolean, likeCount: number): { liked: boolean; likeCount: number } {
  if (currentlyLiked) return { liked: false, likeCount: Math.max(0, likeCount - 1) };
  return { liked: true, likeCount: likeCount + 1 };
}
