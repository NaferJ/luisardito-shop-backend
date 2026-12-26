// Shared types for the Community feature (posts, comments, likes).
// Kept in a separate module because the model files use `export =`
// (CommonJS), which cannot be combined with other exported elements.

export type CommunityStatus = "visible" | "pending_review" | "hidden";

export interface CommunityMediaItem {
  type: "image" | "video";
  url: string;
  thumbnail_url?: string;
  width?: number;
  height?: number;
}

export type CommunityLikeTarget = "post" | "comment";

// `user` posts are written by people; `redemption`/`restock` are written by
// the system when a canje is delivered or a product restocks.
export type CommunityPostKind = "user" | "redemption" | "restock";

export type CommunityFeedSort = "new" | "top" | "hot";

export type CommunityReportReason = "spam" | "harassment" | "nsfw" | "other";
export type CommunityReportStatus = "open" | "resolved";
export type CommunityModerationActionType = "hide" | "unhide";
export type CommunityModerationTargetType = "post" | "comment";

export interface CommunityPollInput {
  options: string[];
  duration_hours: number;
}

export interface CommunityPollOptionDTO {
  id: number;
  label: string;
  position: number;
  votes: number | null;
}

export interface CommunityPollDTO {
  id: number;
  ends_at: Date;
  total_votes: number | null;
  expired: boolean;
  options: CommunityPollOptionDTO[];
  viewer_vote: number | null;
}
