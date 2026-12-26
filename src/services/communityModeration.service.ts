import { Op, Transaction, UniqueConstraintError } from "sequelize";
import config from "../../config";
import { sequelize } from "../models/database";
import {
  CommunityComment,
  CommunityModerationAction,
  CommunityPost,
  CommunityReport,
  Usuario,
} from "../models";
import type {
  CommunityModerationTargetType,
  CommunityReportReason,
  CommunityReportStatus,
} from "../types/community.types";
import CommunityService from "./community.service";
import {
  AUTHOR_INCLUDE,
  COMMENT_LIKE_COUNT_SQL,
  POST_COMMENT_COUNT_SQL,
  POST_LIKE_COUNT_SQL,
  PRODUCT_INCLUDE,
} from "./communityRead.constants";
import AppError from "../utils/AppError";

const QUEUE_REPORT_PREVIEW_LIMIT = 3;

interface ReportInput {
  reason: CommunityReportReason;
  note?: string;
}

interface ReportDTO {
  id: number;
  target_type: CommunityModerationTargetType;
  target_id: number;
  reason: CommunityReportReason;
  note: string | null;
  status: CommunityReportStatus;
  creado: Date;
}

interface QueueReportDTO {
  id: number;
  reporter: { id: number; nickname: string } | null;
  reason: CommunityReportReason;
  note: string | null;
  creado: Date;
}

interface QueueCandidate {
  targetType: CommunityModerationTargetType;
  row: CommunityPost | CommunityComment;
  openReportCount: number;
}

function targetColumns(
  targetType: CommunityModerationTargetType,
  targetId: number
): { post_id: number | null; comment_id: number | null } {
  return targetType === "post"
    ? { post_id: targetId, comment_id: null }
    : { post_id: null, comment_id: targetId };
}

function targetWhere(
  targetType: CommunityModerationTargetType,
  targetId: number
): { post_id: number } | { comment_id: number } {
  return targetType === "post"
    ? { post_id: targetId }
    : { comment_id: targetId };
}

function targetKey(
  targetType: CommunityModerationTargetType,
  targetId: number
): string {
  return `${targetType}:${targetId}`;
}

function numericDataValue(row: CommunityReport, key: string): number {
  const record = row as unknown as Record<string, unknown> & {
    getDataValue?: (name: string) => unknown;
  };
  const value =
    typeof record.getDataValue === "function"
      ? record.getDataValue(key)
      : record[key];
  return Number(value ?? 0);
}

function toReportDTO(
  row: CommunityReport,
  targetType: CommunityModerationTargetType,
  targetId: number
): ReportDTO {
  return {
    id: row.id,
    target_type: targetType,
    target_id: targetId,
    reason: row.reason,
    note: row.note ?? null,
    status: row.status,
    creado: row.creado,
  };
}

async function findTargetForUpdate(
  targetType: CommunityModerationTargetType,
  targetId: number,
  transaction: Transaction
): Promise<CommunityPost | CommunityComment | null> {
  const options = {
    transaction,
    lock: Transaction.LOCK.UPDATE,
  };
  return targetType === "post"
    ? CommunityPost.findByPk(targetId, options)
    : CommunityComment.findByPk(targetId, options);
}

// A visible comment is reportable only while its parent post is visible too:
// otherwise it is not part of any public read path.
async function assertReportableTarget(
  targetType: CommunityModerationTargetType,
  targetId: number,
  reporterId: number,
  transaction: Transaction
): Promise<void> {
  const target = await findTargetForUpdate(targetType, targetId, transaction);
  if (!target || target.status !== "visible") {
    throw new AppError(
      targetType === "post" ? "Post not found" : "Comment not found",
      404
    );
  }

  if (targetType === "comment") {
    const comment = target as CommunityComment;
    const post = await CommunityPost.findByPk(comment.post_id, {
      transaction,
      lock: Transaction.LOCK.UPDATE,
    });
    if (post?.status !== "visible") {
      throw new AppError("Comment not found", 404);
    }
  }

  if (target.usuario_id === reporterId) {
    throw new AppError("You cannot report your own content", 400);
  }
}

async function reportTarget(
  user: Usuario,
  targetType: CommunityModerationTargetType,
  targetId: number,
  data: ReportInput
): Promise<ReportDTO> {
  return sequelize.transaction(async (transaction) => {
    await assertReportableTarget(targetType, targetId, user.id, transaction);

    let report: CommunityReport;
    try {
      report = await CommunityReport.create(
        {
          ...targetColumns(targetType, targetId),
          reporter_id: user.id,
          reason: data.reason,
          note: data.note ?? null,
        },
        { transaction }
      );
    } catch (error) {
      // The two partial unique indexes are the concurrency guard. A repeated
      // report does not create more state, so the conflict is idempotent.
      if (!(error instanceof UniqueConstraintError)) throw error;
      throw new AppError("You have already reported this content", 409);
    }

    // Count every reporter ever reported on this target, including resolved
    // reports. The threshold is about community signal, not only open work.
    const distinctReporters = await CommunityReport.count({
      where: targetWhere(targetType, targetId),
      col: "reporter_id",
      distinct: true,
      transaction,
    });

    if (
      distinctReporters >= config.communityModeration.reportThreshold &&
      targetType === "post"
    ) {
      await CommunityPost.update(
        { status: "pending_review" },
        { where: { id: targetId, status: "visible" }, transaction }
      );
    } else if (
      distinctReporters >= config.communityModeration.reportThreshold
    ) {
      await CommunityComment.update(
        { status: "pending_review" },
        { where: { id: targetId, status: "visible" }, transaction }
      );
    }

    return toReportDTO(report, targetType, targetId);
  });
}

async function updateTarget(
  targetType: CommunityModerationTargetType,
  targetId: number,
  values: Record<string, unknown>,
  transaction: Transaction
): Promise<void> {
  if (targetType === "post") {
    await CommunityPost.update(values, {
      where: { id: targetId },
      transaction,
    });
  } else {
    await CommunityComment.update(values, {
      where: { id: targetId },
      transaction,
    });
  }
}

async function writeAuditAction(
  targetType: CommunityModerationTargetType,
  targetId: number,
  action: "hide" | "unhide",
  moderatorId: number,
  reason: string | null,
  transaction: Transaction
): Promise<void> {
  await CommunityModerationAction.create(
    {
      ...targetColumns(targetType, targetId),
      action,
      moderator_id: moderatorId,
      reason,
    },
    { transaction }
  );
}

async function resolveOpenReports(
  targetType: CommunityModerationTargetType,
  targetId: number,
  moderatorId: number,
  transaction: Transaction
): Promise<void> {
  await CommunityReport.update(
    {
      status: "resolved",
      resolved_by: moderatorId,
      resolved_at: new Date(),
    },
    {
      where: {
        ...targetWhere(targetType, targetId),
        status: "open",
      },
      transaction,
    }
  );
}

async function fetchTargetDTO(
  targetType: CommunityModerationTargetType,
  targetId: number,
  viewerId: number
) {
  if (targetType === "post") {
    return CommunityService.fetchPostDTO(targetId, viewerId);
  }

  const comment = await CommunityComment.findByPk(targetId, {
    include: [AUTHOR_INCLUDE],
  });
  if (!comment) {
    throw new AppError("Comment not found", 404);
  }
  return CommunityService.fetchCommentDTO(comment, viewerId);
}

// Repeat hides return 200 with changed=false and write nothing. This keeps
// the endpoint idempotent without filling the audit trail with duplicate
// rows or double-resolving already resolved reports.
async function hideTarget(
  targetType: CommunityModerationTargetType,
  targetId: number,
  moderator: Usuario,
  reason?: string
) {
  const changed = await sequelize.transaction(async (transaction) => {
    const target = await findTargetForUpdate(targetType, targetId, transaction);
    if (!target) {
      throw new AppError(
        targetType === "post" ? "Post not found" : "Comment not found",
        404
      );
    }
    if (target.status === "hidden") {
      return false;
    }

    const hiddenReason = reason ?? "removed_by_moderator";
    await updateTarget(
      targetType,
      targetId,
      {
        status: "hidden",
        hidden_by: moderator.id,
        hidden_at: new Date(),
        hidden_reason: hiddenReason,
        // Hidden comments cannot keep the one pinned-comment slot in a thread.
        ...(targetType === "comment" ? { pinned: false } : {}),
      },
      transaction
    );
    await writeAuditAction(
      targetType,
      targetId,
      "hide",
      moderator.id,
      reason ?? null,
      transaction
    );
    await resolveOpenReports(targetType, targetId, moderator.id, transaction);
    return true;
  });

  return {
    target_type: targetType,
    changed,
    target: await fetchTargetDTO(targetType, targetId, moderator.id),
  };
}

// Unhide doubles as the approve action. For pending/hidden content it makes
// the target visible; for already visible reported content it resolves the
// open reports so moderators can clear the queue. Resolution is monotonic:
// unhide never reopens reports. A visible target with no open reports is the
// documented idempotent no-op.
async function unhideTarget(
  targetType: CommunityModerationTargetType,
  targetId: number,
  moderator: Usuario
) {
  const changed = await sequelize.transaction(async (transaction) => {
    const target = await findTargetForUpdate(targetType, targetId, transaction);
    if (!target) {
      throw new AppError(
        targetType === "post" ? "Post not found" : "Comment not found",
        404
      );
    }

    if (target.status === "visible") {
      const openReportCount = await CommunityReport.count({
        where: {
          ...targetWhere(targetType, targetId),
          status: "open",
        },
        transaction,
      });
      if (openReportCount === 0) {
        return false;
      }
    } else {
      await updateTarget(
        targetType,
        targetId,
        {
          status: "visible",
          hidden_by: null,
          hidden_at: null,
          hidden_reason: null,
        },
        transaction
      );
    }

    await writeAuditAction(
      targetType,
      targetId,
      "unhide",
      moderator.id,
      null,
      transaction
    );
    await resolveOpenReports(targetType, targetId, moderator.id, transaction);
    return true;
  });

  return {
    target_type: targetType,
    changed,
    target: await fetchTargetDTO(targetType, targetId, moderator.id),
  };
}

function candidateWhere(openTargetIds: number[]) {
  const clauses: Record<string, unknown>[] = [{ status: "pending_review" }];
  if (openTargetIds.length > 0) {
    clauses.push({ id: { [Op.in]: openTargetIds } });
  }
  return { [Op.or]: clauses };
}

function compareQueueCandidates(a: QueueCandidate, b: QueueCandidate): number {
  const aPending = a.row.status === "pending_review" ? 0 : 1;
  const bPending = b.row.status === "pending_review" ? 0 : 1;
  if (aPending !== bPending) return aPending - bPending;
  if (a.openReportCount !== b.openReportCount) {
    return b.openReportCount - a.openReportCount;
  }
  const timeDifference = b.row.creado.getTime() - a.row.creado.getTime();
  if (timeDifference !== 0) return timeDifference;
  if (a.targetType !== b.targetType) {
    return a.targetType.localeCompare(b.targetType);
  }
  return a.row.id - b.row.id;
}

async function fetchQueueReportPreviews(
  candidates: QueueCandidate[]
): Promise<Map<string, QueueReportDTO[]>> {
  const previews = new Map<string, QueueReportDTO[]>();
  const postIds = candidates
    .filter((candidate) => candidate.targetType === "post")
    .map((candidate) => candidate.row.id);
  const commentIds = candidates
    .filter((candidate) => candidate.targetType === "comment")
    .map((candidate) => candidate.row.id);
  const clauses: Record<string, unknown>[] = [];
  if (postIds.length > 0) clauses.push({ post_id: { [Op.in]: postIds } });
  if (commentIds.length > 0) {
    clauses.push({ comment_id: { [Op.in]: commentIds } });
  }
  if (clauses.length === 0) return previews;

  const rows = await CommunityReport.findAll({
    where: {
      status: "open",
      [Op.or]: clauses,
    },
    include: [
      { model: Usuario, as: "reporter", attributes: ["id", "nickname"] },
    ],
    order: [
      ["creado", "DESC"],
      ["id", "DESC"],
    ],
  });

  for (const row of rows) {
    const type = row.post_id === null ? "comment" : "post";
    const id = row.post_id ?? row.comment_id;
    if (id === null) continue;
    const key = targetKey(type, id);
    const list = previews.get(key) ?? [];
    if (list.length < QUEUE_REPORT_PREVIEW_LIMIT) {
      list.push({
        id: row.id,
        reporter: row.reporter
          ? { id: row.reporter.id, nickname: row.reporter.nickname }
          : null,
        reason: row.reason,
        note: row.note ?? null,
        creado: row.creado,
      });
    }
    previews.set(key, list);
  }
  return previews;
}

async function serializeQueuedPosts(
  rows: CommunityPost[],
  viewerId: number
): Promise<Map<number, unknown>> {
  const serialized = new Map<number, unknown>();
  if (rows.length === 0) return serialized;

  const postIds = rows.map((row) => row.id);
  const [likedIds, savedIds, saveCounts, topComments, pollsByPost] =
    await Promise.all([
      CommunityService.fetchLikedTargets(viewerId, "post", postIds),
      CommunityService.fetchSavedPostIds(viewerId, postIds),
      CommunityService.fetchSaveCountsByPost(postIds),
      CommunityService.fetchTopCommentsByPost(postIds),
      CommunityService.fetchPollsByPost(postIds),
    ]);
  const pollVoteState = await CommunityService.fetchPollVoteState(viewerId, [
    ...pollsByPost.values(),
  ]);

  for (const row of rows) {
    serialized.set(
      row.id,
      CommunityService.toPostDTO(row, {
        viewerLiked: likedIds.has(row.id),
        viewerSaved: savedIds.has(row.id),
        saveCount: saveCounts.get(row.id) ?? 0,
        topComment: topComments.get(row.id) ?? null,
        poll: pollsByPost.get(row.id) ?? null,
        pollVoteState,
      })
    );
  }
  return serialized;
}

async function serializeQueuedComments(
  rows: CommunityComment[],
  viewerId: number
): Promise<Map<number, unknown>> {
  const serialized = new Map<number, unknown>();
  if (rows.length === 0) return serialized;

  const likedIds = await CommunityService.fetchLikedTargets(
    viewerId,
    "comment",
    rows.map((row) => row.id)
  );
  for (const row of rows) {
    serialized.set(row.id, CommunityService.toCommentDTO(row, likedIds));
  }
  return serialized;
}

// Unified moderation queue contract:
// {
//   items: [{
//     target_type: "post" | "comment",
//     target: <the normal post/comment DTO, including author>,
//     open_report_count: number,
//     reports: newest up to 3 open reports as
//       [{ id, reporter: { id, nickname }, reason, note, creado }]
//   }],
//   total, page, limit, pages
// }
// Sorting is pending_review first, then descending open report count, then
// newest content. Pagination is applied after merging both target types.
async function getModerationQueue(
  moderator: Usuario,
  options: { page?: number; limit?: number } = {}
) {
  const page = Math.max(1, options.page ?? 1);
  const limit = Math.min(Math.max(1, options.limit ?? 20), 50);

  const openCounts = await CommunityReport.findAll({
    attributes: [
      "post_id",
      "comment_id",
      [sequelize.fn("COUNT", sequelize.col("id")), "open_report_count"],
    ],
    where: { status: "open" },
    group: ["post_id", "comment_id"],
  });

  const openPostCounts = new Map<number, number>();
  const openCommentCounts = new Map<number, number>();
  for (const row of openCounts) {
    const count = numericDataValue(row, "open_report_count");
    if (row.post_id !== null) openPostCounts.set(row.post_id, count);
    if (row.comment_id !== null) openCommentCounts.set(row.comment_id, count);
  }

  const [postRows, commentRows] = await Promise.all([
    CommunityPost.findAll({
      where: candidateWhere([...openPostCounts.keys()]),
      attributes: {
        include: [
          [sequelize.literal(POST_LIKE_COUNT_SQL), "like_count"],
          [sequelize.literal(POST_COMMENT_COUNT_SQL), "comment_count"],
        ],
      },
      include: [AUTHOR_INCLUDE, PRODUCT_INCLUDE],
    }),
    CommunityComment.findAll({
      where: candidateWhere([...openCommentCounts.keys()]),
      attributes: {
        include: [[sequelize.literal(COMMENT_LIKE_COUNT_SQL), "like_count"]],
      },
      include: [AUTHOR_INCLUDE],
    }),
  ]);

  const candidates: QueueCandidate[] = [
    ...postRows.map((row) => ({
      targetType: "post" as const,
      row,
      openReportCount: openPostCounts.get(row.id) ?? 0,
    })),
    ...commentRows.map((row) => ({
      targetType: "comment" as const,
      row,
      openReportCount: openCommentCounts.get(row.id) ?? 0,
    })),
  ];
  candidates.sort(compareQueueCandidates);

  const total = candidates.length;
  const pageCandidates = candidates.slice((page - 1) * limit, page * limit);
  const [reportPreviews, postDTOs, commentDTOs] = await Promise.all([
    fetchQueueReportPreviews(pageCandidates),
    serializeQueuedPosts(
      pageCandidates
        .filter((candidate) => candidate.targetType === "post")
        .map((candidate) => candidate.row as CommunityPost),
      moderator.id
    ),
    serializeQueuedComments(
      pageCandidates
        .filter((candidate) => candidate.targetType === "comment")
        .map((candidate) => candidate.row as CommunityComment),
      moderator.id
    ),
  ]);

  const items = pageCandidates.map((candidate) => {
    const key = targetKey(candidate.targetType, candidate.row.id);
    const target =
      candidate.targetType === "post"
        ? postDTOs.get(candidate.row.id)
        : commentDTOs.get(candidate.row.id);
    if (!target) {
      throw new Error(`Missing serialized moderation target ${key}`);
    }
    return {
      target_type: candidate.targetType,
      target,
      open_report_count: candidate.openReportCount,
      reports: reportPreviews.get(key) ?? [],
    };
  });

  return {
    items,
    total,
    page,
    limit,
    pages: Math.ceil(total / limit),
  };
}

const CommunityModerationService = {
  reportTarget,
  hideTarget,
  unhideTarget,
  getModerationQueue,
};

export = CommunityModerationService;
