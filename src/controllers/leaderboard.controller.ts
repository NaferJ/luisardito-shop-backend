import type { Request, Response } from "express";
import leaderboardService from "../services/leaderboard.service";
import asyncHandler from "../utils/asyncHandler";
import AppError from "../utils/AppError";

/**
 * Gets the current leaderboard with position change indicators
 * GET /api/leaderboard
 * Query params:
 *   - limit: number of users to return (default: 100)
 *   - offset: offset for pagination (default: 0)
 *   - userId: ID of the user to include their specific position
 */
const getLeaderboard = asyncHandler(async (req: Request, res: Response) => {
  const limit = Number.parseInt(req.query.limit as string) || 100;
  const offset = Number.parseInt(req.query.offset as string) || 0;
  const userId = req.query.userId
    ? Number.parseInt(req.query.userId as string)
    : null;

  // Validations
  if (limit < 1 || limit > 500) {
    throw new AppError("Limit must be between 1 and 500", 400);
  }

  if (offset < 0) {
    throw new AppError("Offset cannot be negative", 400);
  }

  const result = await leaderboardService.getLeaderboard({
    limit,
    offset,
    userId,
  });

  res.json(result);
});

/**
 * Gets position history for a specific user
 * GET /api/leaderboard/user/:userId/history
 * Query params:
 *   - days: days of history (default: 7)
 */
const getUserHistory = asyncHandler(async (req: Request, res: Response) => {
  const userId = Number.parseInt(req.params.userId as string);
  const days = Number.parseInt(req.query.days as string) || 7;

  if (!userId || Number.isNaN(userId)) {
    throw new AppError("Invalid user ID", 400);
  }

  if (days < 1 || days > 90) {
    throw new AppError("Days must be between 1 and 90", 400);
  }

  const result = await leaderboardService.getUserPositionHistory(userId, days);

  res.json(result);
});

/**
 * Gets general leaderboard statistics
 * GET /api/leaderboard/stats
 */
const getStats = asyncHandler(async (_req: Request, res: Response) => {
  const result = await leaderboardService.getLeaderboardStats();

  res.json(result);
});

/**
 * Gets the position of an authenticated user
 * GET /api/leaderboard/me
 * Requires authentication
 */
const getMyPosition = asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user.id; // Comes from the auth middleware

  const [result, pointsThisWeek] = await Promise.all([
    leaderboardService.getLeaderboard({
      limit: 1,
      offset: 0,
      userId,
    }),
    leaderboardService.getWeeklyEarnedPoints(userId),
  ]);

  if (!result.user_position) {
    return res.json({
      success: true,
      data: null,
      message: "You have no points yet",
    });
  }

  res.json({
    success: true,
    data: {
      ...result.user_position,
      points_this_week: pointsThisWeek,
    },
  });
});

/**
 * Creates a manual leaderboard snapshot
 * POST /api/leaderboard/snapshot
 * Requires admin permissions
 */
const createSnapshot = asyncHandler(async (_req: Request, res: Response) => {
  const result = await leaderboardService.createSnapshot();

  res.json(result);
});

/**
 * Cleans old snapshots
 * DELETE /api/leaderboard/snapshots/old
 * Query params:
 *   - days: days of history to keep (default: 30)
 * Requires admin permissions
 */
const cleanOldSnapshots = asyncHandler(async (req: Request, res: Response) => {
  const daysToKeep = Number.parseInt(req.query.days as string) || 30;

  if (daysToKeep < 7) {
    throw new AppError("You must keep at least 7 days of history", 400);
  }

  const result = await leaderboardService.cleanOldSnapshots(daysToKeep);

  res.json(result);
});

/**
 * Gets the top 10 leaderboard (fast and simple endpoint)
 * GET /api/leaderboard/top10
 */
const getTop10 = asyncHandler(async (_req: Request, res: Response) => {
  const result = await leaderboardService.getLeaderboard({
    limit: 10,
    offset: 0,
  });

  res.json({
    success: true,
    data: result.data,
    meta: {
      last_update: result.meta.last_update,
    },
  });
});

export = {
  getLeaderboard,
  getUserHistory,
  getStats,
  getMyPosition,
  createSnapshot,
  cleanOldSnapshots,
  getTop10,
};
