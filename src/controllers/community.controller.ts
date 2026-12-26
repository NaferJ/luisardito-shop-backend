import type { Request, Response } from "express";
import CommunityService from "../services/community.service";
import CommunityRailService from "../services/communityRail.service";
import {
  listPostsQuerySchema,
  savedPostsQuerySchema,
  newPostsCountQuerySchema,
  searchPostsQuerySchema,
  communityRailLimitQuerySchema,
} from "../schemas/community.schema";
import asyncHandler from "../utils/asyncHandler";
import AppError from "../utils/AppError";

// Express 5 exposes req.query as a getter-only property, so the shared
// validate middleware cannot assign the parsed query back to req.query.
// The list endpoint parses and validates the query here instead.
const listPosts = asyncHandler(async (req: Request, res: Response) => {
  const parsed = listPostsQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    const message = parsed.error.issues.map((issue) => issue.message).join(" ");
    throw new AppError(message, 400, { issues: parsed.error.issues });
  }

  const result = await CommunityService.listPosts({
    sort: parsed.data.sort ?? "new",
    page: parsed.data.page ?? 1,
    limit: parsed.data.limit ?? 20,
    viewerId: req.user ? req.user.id : null,
  });
  res.json(result);
});

// Same getter-only req.query limitation as the feed: validate here.
const listSavedPosts = asyncHandler(async (req: Request, res: Response) => {
  const parsed = savedPostsQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    const message = parsed.error.issues.map((issue) => issue.message).join(" ");
    throw new AppError(message, 400, { issues: parsed.error.issues });
  }

  const result = await CommunityService.listSavedPosts({
    page: parsed.data.page ?? 1,
    limit: parsed.data.limit ?? 20,
    userId: req.user.id,
  });
  res.json(result);
});

// Same getter-only req.query limitation as listPosts: validate here.
// Search reuses the feed listing (same DTO, same pagination envelope) with
// the query filter applied; results come back newest-first.
const searchPosts = asyncHandler(async (req: Request, res: Response) => {
  const parsed = searchPostsQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    const message = parsed.error.issues.map((issue) => issue.message).join(" ");
    throw new AppError(message, 400, { issues: parsed.error.issues });
  }

  const result = await CommunityService.listPosts({
    page: parsed.data.page ?? 1,
    limit: parsed.data.limit ?? 20,
    viewerId: req.user ? req.user.id : null,
    query: parsed.data.q,
  });
  res.json(result);
});

// Same getter-only req.query limitation as listPosts: validate here.
const getNewPostsCount = asyncHandler(async (req: Request, res: Response) => {
  const parsed = newPostsCountQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    const message = parsed.error.issues.map((issue) => issue.message).join(" ");
    throw new AppError(message, 400, { issues: parsed.error.issues });
  }

  const count = await CommunityService.countNewPosts(
    new Date(parsed.data.since)
  );
  res.json({ count });
});

// The rail endpoints share the same optional bounded limit. Express 5 exposes
// req.query as getter-only, so parse it here just like the feed endpoints.
function parseRailLimit(query: Request["query"]): number {
  const parsed = communityRailLimitQuerySchema.safeParse(query);
  if (!parsed.success) {
    const message = parsed.error.issues.map((issue) => issue.message).join(" ");
    throw new AppError(message, 400, { issues: parsed.error.issues });
  }
  return parsed.data.limit ?? 5;
}

const listRecentRedemptions = asyncHandler(
  async (req: Request, res: Response) => {
    const redemptions = await CommunityRailService.listRecentRedemptions(
      parseRailLimit(req.query)
    );
    res.json(redemptions);
  }
);

const listWeeklyTopEarners = asyncHandler(
  async (req: Request, res: Response) => {
    const earners = await CommunityRailService.listWeeklyTopEarners(
      parseRailLimit(req.query)
    );
    res.json(earners);
  }
);

const createPost = asyncHandler(async (req: Request, res: Response) => {
  const post = await CommunityService.createPost(req.user.id, req.body);
  res.status(201).json(post);
});

const getPost = asyncHandler(async (req: Request, res: Response) => {
  const post = await CommunityService.getPost(
    Number(req.params.id),
    req.user,
    req.ip
  );
  res.json(post);
});

const votePoll = asyncHandler(async (req: Request, res: Response) => {
  const post = await CommunityService.votePoll(
    Number(req.params.id),
    req.user.id,
    req.body.option_id
  );
  res.json(post);
});

const createComment = asyncHandler(async (req: Request, res: Response) => {
  const comment = await CommunityService.createComment(
    Number(req.params.id),
    req.user,
    req.body.body,
    req.body.parent_id
  );
  res.status(201).json(comment);
});

const updatePost = asyncHandler(async (req: Request, res: Response) => {
  const post = await CommunityService.updatePost(
    Number(req.params.id),
    req.user,
    req.body
  );
  res.json(post);
});

const updateComment = asyncHandler(async (req: Request, res: Response) => {
  const comment = await CommunityService.updateComment(
    Number(req.params.id),
    req.user,
    req.body.body
  );
  res.json(comment);
});

const likePost = asyncHandler(async (req: Request, res: Response) => {
  const result = await CommunityService.toggleLike(
    req.user.id,
    "post",
    Number(req.params.id)
  );
  res.json(result);
});

const savePost = asyncHandler(async (req: Request, res: Response) => {
  const result = await CommunityService.toggleSave(
    req.user.id,
    Number(req.params.id)
  );
  res.json(result);
});

const likeComment = asyncHandler(async (req: Request, res: Response) => {
  const result = await CommunityService.toggleLike(
    req.user.id,
    "comment",
    Number(req.params.id)
  );
  res.json(result);
});

const removePost = asyncHandler(async (req: Request, res: Response) => {
  const post = await CommunityService.removePost(
    Number(req.params.id),
    req.user
  );
  res.json(post);
});

const removeComment = asyncHandler(async (req: Request, res: Response) => {
  const comment = await CommunityService.removeComment(
    Number(req.params.id),
    req.user
  );
  res.json(comment);
});

const setPinned = asyncHandler(async (req: Request, res: Response) => {
  const post = await CommunityService.setPinned(
    Number(req.params.id),
    req.body.pinned,
    req.user.id
  );
  res.json(post);
});

const setCommentPinned = asyncHandler(async (req: Request, res: Response) => {
  const comment = await CommunityService.setCommentPinned(
    Number(req.params.id),
    req.body.pinned,
    req.user
  );
  res.json(comment);
});

export = {
  listPosts,
  listSavedPosts,
  getNewPostsCount,
  searchPosts,
  listRecentRedemptions,
  listWeeklyTopEarners,
  createPost,
  getPost,
  votePoll,
  createComment,
  likePost,
  savePost,
  likeComment,
  removePost,
  removeComment,
  updatePost,
  updateComment,
  setPinned,
  setCommentPinned,
};
