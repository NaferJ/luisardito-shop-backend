import type { Request, Response } from "express";
import CommunityModerationService from "../services/communityModeration.service";
import { moderationQueueQuerySchema } from "../schemas/community.schema";
import asyncHandler from "../utils/asyncHandler";
import AppError from "../utils/AppError";

// Express 5 exposes req.query as a getter-only property, so moderation queue
// pagination is parsed here just like the community feed endpoints.
const getModerationQueue = asyncHandler(async (req: Request, res: Response) => {
  const parsed = moderationQueueQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    const message = parsed.error.issues.map((issue) => issue.message).join(" ");
    throw new AppError(message, 400, { issues: parsed.error.issues });
  }

  const result = await CommunityModerationService.getModerationQueue(req.user, {
    page: parsed.data.page ?? 1,
    limit: parsed.data.limit ?? 20,
  });
  res.json(result);
});

const reportPost = asyncHandler(async (req: Request, res: Response) => {
  const report = await CommunityModerationService.reportTarget(
    req.user,
    "post",
    Number(req.params.id),
    req.body
  );
  res.status(201).json(report);
});

const reportComment = asyncHandler(async (req: Request, res: Response) => {
  const report = await CommunityModerationService.reportTarget(
    req.user,
    "comment",
    Number(req.params.id),
    req.body
  );
  res.status(201).json(report);
});

// Hide/unhide responses share one shape:
// { target_type, changed, target }. `changed=false` is the documented 200
// no-op for repeated hide or unhide calls; target is the normal content DTO.
const hidePost = asyncHandler(async (req: Request, res: Response) => {
  const result = await CommunityModerationService.hideTarget(
    "post",
    Number(req.params.id),
    req.user,
    req.body?.reason
  );
  res.json(result);
});

const hideComment = asyncHandler(async (req: Request, res: Response) => {
  const result = await CommunityModerationService.hideTarget(
    "comment",
    Number(req.params.id),
    req.user,
    req.body?.reason
  );
  res.json(result);
});

const unhidePost = asyncHandler(async (req: Request, res: Response) => {
  const result = await CommunityModerationService.unhideTarget(
    "post",
    Number(req.params.id),
    req.user
  );
  res.json(result);
});

const unhideComment = asyncHandler(async (req: Request, res: Response) => {
  const result = await CommunityModerationService.unhideTarget(
    "comment",
    Number(req.params.id),
    req.user
  );
  res.json(result);
});

export = {
  getModerationQueue,
  reportPost,
  reportComment,
  hidePost,
  hideComment,
  unhidePost,
  unhideComment,
};
