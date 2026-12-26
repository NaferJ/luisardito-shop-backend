jest.mock("../../src/models", () => ({
  CommunityPost: {
    findByPk: jest.fn(),
    findAll: jest.fn(),
    update: jest.fn(),
  },
  CommunityComment: {
    findByPk: jest.fn(),
    findAll: jest.fn(),
    update: jest.fn(),
  },
  CommunityReport: {
    create: jest.fn(),
    count: jest.fn(),
    update: jest.fn(),
    findAll: jest.fn(),
  },
  CommunityModerationAction: {
    create: jest.fn(),
  },
  Usuario: {},
}));

jest.mock("../../src/services/community.service", () => ({
  fetchPostDTO: jest.fn(),
  fetchCommentDTO: jest.fn(),
  fetchLikedTargets: jest.fn(),
  fetchSavedPostIds: jest.fn(),
  fetchSaveCountsByPost: jest.fn(),
  fetchTopCommentsByPost: jest.fn(),
  fetchPollsByPost: jest.fn(),
  fetchPollVoteState: jest.fn(),
  toPostDTO: jest.fn(),
  toCommentDTO: jest.fn(),
}));

const {
  CommunityPost,
  CommunityComment,
  CommunityReport,
  CommunityModerationAction,
} = require("../../src/models");
const CommunityService = require("../../src/services/community.service");
const service = require("../../src/services/communityModeration.service");
const { sequelize } = require("../../src/models/database");
const config = require("../../config");
const { UniqueConstraintError } = require("sequelize");

jest.spyOn(sequelize, "transaction").mockImplementation(async (cb) => cb({}));

function makeUser(overrides = {}) {
  return {
    id: 2,
    nickname: "moderator",
    rol_id: 1,
    ...overrides,
  };
}

function makePost(overrides = {}) {
  return {
    id: 1,
    usuario_id: 9,
    kind: "user",
    title: "A post",
    body: "post body",
    media: null,
    pinned: false,
    status: "visible",
    view_count: 0,
    creado: new Date("2026-12-20T10:00:00Z"),
    actualizado: new Date("2026-12-20T10:00:00Z"),
    edited_at: null,
    author: { id: 9, nickname: "author", kick_data: null },
    ...overrides,
  };
}

function makeComment(overrides = {}) {
  return {
    id: 7,
    post_id: 1,
    parent_id: null,
    usuario_id: 8,
    body: "comment body",
    pinned: false,
    status: "visible",
    creado: new Date("2026-12-20T11:00:00Z"),
    actualizado: new Date("2026-12-20T11:00:00Z"),
    edited_at: null,
    author: { id: 8, nickname: "commenter", kick_data: null },
    ...overrides,
  };
}

function makeReport(overrides = {}) {
  return {
    id: 50,
    post_id: 1,
    comment_id: null,
    reporter_id: 3,
    reason: "spam",
    note: "report note",
    status: "open",
    resolved_by: null,
    resolved_at: null,
    creado: new Date("2026-12-21T10:00:00Z"),
    actualizado: new Date("2026-12-21T10:00:00Z"),
    ...overrides,
  };
}

function mockReportCreate(row = makeReport()) {
  CommunityReport.create.mockResolvedValue(row);
}

function mockReadSerializers() {
  CommunityService.fetchLikedTargets.mockResolvedValue(new Set());
  CommunityService.fetchSavedPostIds.mockResolvedValue(new Set());
  CommunityService.fetchSaveCountsByPost.mockResolvedValue(new Map());
  CommunityService.fetchTopCommentsByPost.mockResolvedValue(new Map());
  CommunityService.fetchPollsByPost.mockResolvedValue(new Map());
  CommunityService.fetchPollVoteState.mockResolvedValue({
    countsByOption: new Map(),
    viewerVoteByPoll: new Map(),
  });
  CommunityService.toPostDTO.mockImplementation((row) => ({
    dto_type: "post",
    id: row.id,
    status: row.status,
    body: row.body,
    author: row.author ?? null,
  }));
  CommunityService.toCommentDTO.mockImplementation((row) => ({
    dto_type: "comment",
    id: row.id,
    status: row.status,
    body: row.body,
    author: row.author ?? null,
  }));
}

describe("communityModeration.service", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    config.communityModeration.reportThreshold = 3;
    mockReadSerializers();
    CommunityReport.count.mockResolvedValue(0);
    CommunityService.fetchPostDTO.mockImplementation(async (id) => ({
      dto_type: "post",
      id,
    }));
    CommunityService.fetchCommentDTO.mockImplementation(async (comment) => ({
      dto_type: "comment",
      id: comment.id,
    }));
  });

  describe("reportTarget", () => {
    test("creates a post report with exactly the post target column", async () => {
      CommunityPost.findByPk.mockResolvedValue(makePost());
      mockReportCreate();
      CommunityReport.count.mockResolvedValue(1);

      const result = await service.reportTarget(
        makeUser({ id: 3 }),
        "post",
        1,
        {
          reason: "spam",
          note: "report note",
        }
      );

      expect(CommunityReport.create).toHaveBeenCalledWith(
        {
          post_id: 1,
          comment_id: null,
          reporter_id: 3,
          reason: "spam",
          note: "report note",
        },
        { transaction: {} }
      );
      expect(result).toMatchObject({
        id: 50,
        target_type: "post",
        target_id: 1,
        reason: "spam",
        note: "report note",
        status: "open",
      });
      expect(CommunityPost.update).not.toHaveBeenCalled();
    });

    test("counts distinct reporters on the target", async () => {
      CommunityPost.findByPk.mockResolvedValue(makePost());
      mockReportCreate();
      CommunityReport.count.mockResolvedValue(2);

      await service.reportTarget(makeUser({ id: 3 }), "post", 1, {
        reason: "other",
      });

      expect(CommunityReport.count).toHaveBeenCalledWith({
        where: { post_id: 1 },
        col: "reporter_id",
        distinct: true,
        transaction: {},
      });
    });

    test("a duplicate unique-pair report becomes a clear 409", async () => {
      CommunityPost.findByPk.mockResolvedValue(makePost());
      CommunityReport.create.mockRejectedValue(
        new UniqueConstraintError({ message: "duplicate", errors: [] })
      );

      await expect(
        service.reportTarget(makeUser({ id: 3 }), "post", 1, { reason: "spam" })
      ).rejects.toMatchObject({
        statusCode: 409,
        message: "You have already reported this content",
      });
    });

    test("a hidden target cannot be reported and never transitions", async () => {
      CommunityPost.findByPk.mockResolvedValue(makePost({ status: "hidden" }));

      await expect(
        service.reportTarget(makeUser({ id: 3 }), "post", 1, { reason: "spam" })
      ).rejects.toMatchObject({ statusCode: 404 });
      expect(CommunityReport.create).not.toHaveBeenCalled();
      expect(CommunityPost.update).not.toHaveBeenCalled();
    });

    test("a pending_review target cannot be reported", async () => {
      CommunityPost.findByPk.mockResolvedValue(
        makePost({ status: "pending_review" })
      );

      await expect(
        service.reportTarget(makeUser({ id: 3 }), "post", 1, { reason: "spam" })
      ).rejects.toMatchObject({ statusCode: 404 });
      expect(CommunityReport.create).not.toHaveBeenCalled();
    });

    test("a missing target cannot be reported", async () => {
      CommunityPost.findByPk.mockResolvedValue(null);

      await expect(
        service.reportTarget(makeUser({ id: 3 }), "post", 99, {
          reason: "spam",
        })
      ).rejects.toMatchObject({ statusCode: 404 });
      expect(CommunityReport.create).not.toHaveBeenCalled();
    });

    test("users cannot report their own content", async () => {
      CommunityPost.findByPk.mockResolvedValue(makePost({ usuario_id: 3 }));

      await expect(
        service.reportTarget(makeUser({ id: 3 }), "post", 1, { reason: "spam" })
      ).rejects.toMatchObject({
        statusCode: 400,
        message: "You cannot report your own content",
      });
      expect(CommunityReport.create).not.toHaveBeenCalled();
    });

    test("exactly the threshold moves a post to pending_review with only status", async () => {
      CommunityPost.findByPk.mockResolvedValue(makePost());
      mockReportCreate();
      CommunityReport.count.mockResolvedValue(3);

      await service.reportTarget(makeUser({ id: 3 }), "post", 1, {
        reason: "harassment",
      });

      expect(CommunityPost.update).toHaveBeenCalledWith(
        { status: "pending_review" },
        {
          where: { id: 1, status: "visible" },
          transaction: {},
        }
      );
    });

    test("below the threshold leaves the post visible", async () => {
      CommunityPost.findByPk.mockResolvedValue(makePost());
      mockReportCreate();
      CommunityReport.count.mockResolvedValue(2);

      await service.reportTarget(makeUser({ id: 3 }), "post", 1, {
        reason: "harassment",
      });

      expect(CommunityPost.update).not.toHaveBeenCalled();
    });

    test("exactly the threshold moves a comment to pending_review", async () => {
      CommunityComment.findByPk.mockResolvedValue(makeComment());
      CommunityPost.findByPk.mockResolvedValue(makePost());
      mockReportCreate(makeReport({ post_id: null, comment_id: 7 }));
      CommunityReport.count.mockResolvedValue(3);

      await service.reportTarget(makeUser({ id: 3 }), "comment", 7, {
        reason: "nsfw",
      });

      expect(CommunityReport.create).toHaveBeenCalledWith(
        expect.objectContaining({ post_id: null, comment_id: 7 }),
        { transaction: {} }
      );
      expect(CommunityComment.update).toHaveBeenCalledWith(
        { status: "pending_review" },
        {
          where: { id: 7, status: "visible" },
          transaction: {},
        }
      );
    });

    test("a comment on a hidden post is not reportable", async () => {
      CommunityComment.findByPk.mockResolvedValue(makeComment());
      CommunityPost.findByPk.mockResolvedValue(makePost({ status: "hidden" }));

      await expect(
        service.reportTarget(makeUser({ id: 3 }), "comment", 7, {
          reason: "spam",
        })
      ).rejects.toMatchObject({ statusCode: 404 });
      expect(CommunityReport.create).not.toHaveBeenCalled();
    });
  });

  describe("hideTarget", () => {
    test("hides a post, writes audit, resolves open reports, and returns the DTO", async () => {
      CommunityPost.findByPk.mockResolvedValue(makePost());
      CommunityPost.update.mockResolvedValue([1]);
      CommunityModerationAction.create.mockResolvedValue({});
      CommunityReport.update.mockResolvedValue([2]);

      const result = await service.hideTarget(
        "post",
        1,
        makeUser({ id: 20 }),
        "confirmed spam"
      );

      expect(CommunityPost.update).toHaveBeenCalledWith(
        {
          status: "hidden",
          hidden_by: 20,
          hidden_at: expect.any(Date),
          hidden_reason: "confirmed spam",
        },
        { where: { id: 1 }, transaction: {} }
      );
      expect(CommunityModerationAction.create).toHaveBeenCalledWith(
        {
          post_id: 1,
          comment_id: null,
          action: "hide",
          moderator_id: 20,
          reason: "confirmed spam",
        },
        { transaction: {} }
      );
      expect(CommunityReport.update).toHaveBeenCalledWith(
        {
          status: "resolved",
          resolved_by: 20,
          resolved_at: expect.any(Date),
        },
        {
          where: { post_id: 1, status: "open" },
          transaction: {},
        }
      );
      expect(result).toEqual({
        target_type: "post",
        changed: true,
        target: { dto_type: "post", id: 1 },
      });
    });

    test("hide without a reason uses the moderator default but keeps audit reason null", async () => {
      CommunityPost.findByPk.mockResolvedValue(makePost());

      await service.hideTarget("post", 1, makeUser({ id: 20 }));

      expect(CommunityPost.update).toHaveBeenCalledWith(
        expect.objectContaining({ hidden_reason: "removed_by_moderator" }),
        expect.anything()
      );
      expect(CommunityModerationAction.create).toHaveBeenCalledWith(
        expect.objectContaining({ reason: null }),
        expect.anything()
      );
    });

    test("hiding a comment also clears pinned", async () => {
      CommunityComment.findByPk.mockResolvedValue(
        makeComment({ pinned: true })
      );

      await service.hideTarget("comment", 7, makeUser({ id: 20 }), "abuse");

      expect(CommunityComment.update).toHaveBeenCalledWith(
        expect.objectContaining({ status: "hidden", pinned: false }),
        { where: { id: 7 }, transaction: {} }
      );
    });

    test("an already hidden target is a 200-style no-op with no duplicate audit", async () => {
      CommunityPost.findByPk.mockResolvedValue(makePost({ status: "hidden" }));

      const result = await service.hideTarget("post", 1, makeUser({ id: 20 }));

      expect(result.changed).toBe(false);
      expect(CommunityPost.update).not.toHaveBeenCalled();
      expect(CommunityModerationAction.create).not.toHaveBeenCalled();
      expect(CommunityReport.update).not.toHaveBeenCalled();
    });

    test("missing target -> 404", async () => {
      CommunityPost.findByPk.mockResolvedValue(null);

      await expect(
        service.hideTarget("post", 99, makeUser({ id: 20 }))
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });

  describe("unhideTarget", () => {
    test("unhides hidden content, clears moderation fields, audits, and keeps reports resolved", async () => {
      CommunityPost.findByPk.mockResolvedValue(makePost({ status: "hidden" }));

      const result = await service.unhideTarget(
        "post",
        1,
        makeUser({ id: 20 })
      );

      expect(CommunityPost.update).toHaveBeenCalledWith(
        {
          status: "visible",
          hidden_by: null,
          hidden_at: null,
          hidden_reason: null,
        },
        { where: { id: 1 }, transaction: {} }
      );
      expect(CommunityModerationAction.create).toHaveBeenCalledWith(
        {
          post_id: 1,
          comment_id: null,
          action: "unhide",
          moderator_id: 20,
          reason: null,
        },
        { transaction: {} }
      );
      expect(CommunityReport.update).toHaveBeenCalledWith(
        expect.objectContaining({ status: "resolved" }),
        expect.objectContaining({ where: { post_id: 1, status: "open" } })
      );
      expect(result.changed).toBe(true);
    });

    test("unhide approves pending_review content", async () => {
      CommunityComment.findByPk.mockResolvedValue(
        makeComment({ status: "pending_review" })
      );

      await service.unhideTarget("comment", 7, makeUser({ id: 20 }));

      expect(CommunityComment.update).toHaveBeenCalledWith(
        expect.objectContaining({ status: "visible", hidden_reason: null }),
        { where: { id: 7 }, transaction: {} }
      );
      expect(CommunityModerationAction.create).toHaveBeenCalledWith(
        expect.objectContaining({ action: "unhide" }),
        expect.anything()
      );
    });

    test("visible content with open reports is approved by resolving those reports", async () => {
      CommunityPost.findByPk.mockResolvedValue(makePost());
      CommunityReport.count.mockResolvedValue(2);

      const result = await service.unhideTarget(
        "post",
        1,
        makeUser({ id: 20 })
      );

      expect(CommunityPost.update).not.toHaveBeenCalled();
      expect(CommunityModerationAction.create).toHaveBeenCalledWith(
        expect.objectContaining({ action: "unhide" }),
        expect.anything()
      );
      expect(CommunityReport.update).toHaveBeenCalledWith(
        expect.objectContaining({ status: "resolved" }),
        expect.objectContaining({ where: { post_id: 1, status: "open" } })
      );
      expect(result.changed).toBe(true);
    });

    test("visible content with no open reports is an idempotent no-op", async () => {
      CommunityPost.findByPk.mockResolvedValue(makePost());
      CommunityReport.count.mockResolvedValue(0);

      const result = await service.unhideTarget(
        "post",
        1,
        makeUser({ id: 20 })
      );

      expect(result.changed).toBe(false);
      expect(CommunityPost.update).not.toHaveBeenCalled();
      expect(CommunityModerationAction.create).not.toHaveBeenCalled();
      expect(CommunityReport.update).not.toHaveBeenCalled();
    });
  });

  describe("getModerationQueue", () => {
    function mockQueueData() {
      const pendingPost = makePost({
        id: 1,
        status: "pending_review",
        creado: new Date("2026-12-20T10:00:00Z"),
      });
      const visiblePost = makePost({
        id: 2,
        status: "visible",
        creado: new Date("2026-12-21T10:00:00Z"),
      });
      const pendingComment = makeComment({
        id: 7,
        status: "pending_review",
        creado: new Date("2026-12-20T12:00:00Z"),
      });
      const visibleComment = makeComment({
        id: 8,
        status: "visible",
        creado: new Date("2026-12-21T12:00:00Z"),
      });

      CommunityReport.findAll.mockImplementation((query) => {
        if (query.group) {
          return Promise.resolve([
            { post_id: 1, comment_id: null, open_report_count: 1 },
            { post_id: 2, comment_id: null, open_report_count: 10 },
            { post_id: null, comment_id: 8, open_report_count: 9 },
          ]);
        }
        return Promise.resolve([
          makeReport({
            id: 60,
            post_id: 2,
            reporter: { id: 31, nickname: "reporter-one" },
            reason: "spam",
            note: "newest",
            creado: new Date("2026-12-22T10:00:00Z"),
          }),
          makeReport({
            id: 59,
            post_id: 2,
            reporter: { id: 32, nickname: "reporter-two" },
            reason: "other",
            note: null,
            creado: new Date("2026-12-22T09:00:00Z"),
          }),
        ]);
      });
      CommunityPost.findAll.mockResolvedValue([pendingPost, visiblePost]);
      CommunityComment.findAll.mockResolvedValue([
        pendingComment,
        visibleComment,
      ]);
    }

    test("merges both target types, sorts pending first then report count, and shapes previews", async () => {
      mockQueueData();

      const result = await service.getModerationQueue(makeUser({ id: 20 }), {
        page: 1,
        limit: 10,
      });

      expect(result).toMatchObject({ total: 4, page: 1, limit: 10, pages: 1 });
      expect(result.items.map((item) => item.target_type)).toEqual([
        "post",
        "comment",
        "post",
        "comment",
      ]);
      expect(result.items.map((item) => item.target.id)).toEqual([1, 7, 2, 8]);
      expect(result.items.map((item) => item.open_report_count)).toEqual([
        1, 0, 10, 9,
      ]);
      expect(result.items[0].target).toMatchObject({
        dto_type: "post",
        id: 1,
        author: expect.objectContaining({ nickname: "author" }),
      });
      expect(result.items[2].reports).toEqual([
        expect.objectContaining({
          id: 60,
          reason: "spam",
          note: "newest",
          reporter: { id: 31, nickname: "reporter-one" },
        }),
        expect.objectContaining({
          id: 59,
          reason: "other",
          note: null,
          reporter: { id: 32, nickname: "reporter-two" },
        }),
      ]);
    });

    test("paginates after merging posts and comments", async () => {
      mockQueueData();

      const result = await service.getModerationQueue(makeUser({ id: 20 }), {
        page: 2,
        limit: 2,
      });

      expect(result).toMatchObject({ total: 4, page: 2, limit: 2, pages: 2 });
      expect(result.items.map((item) => item.target.id)).toEqual([2, 8]);
    });

    test("report previews are limited to the newest three", async () => {
      mockQueueData();
      CommunityReport.findAll.mockImplementation((query) => {
        if (query.group) {
          return Promise.resolve([
            { post_id: 2, comment_id: null, open_report_count: 4 },
          ]);
        }
        return Promise.resolve(
          [4, 3, 2, 1].map((offset) =>
            makeReport({
              id: 70 + offset,
              post_id: 2,
              reporter: { id: 30 + offset, nickname: `reporter-${offset}` },
              creado: new Date(`2026-12-22T1${offset}:00:00Z`),
            })
          )
        );
      });
      CommunityPost.findAll.mockResolvedValue([makePost({ id: 2 })]);
      CommunityComment.findAll.mockResolvedValue([]);

      const result = await service.getModerationQueue(makeUser({ id: 20 }), {
        page: 1,
        limit: 10,
      });

      expect(result.items).toHaveLength(1);
      expect(result.items[0].reports.map((report) => report.id)).toEqual([
        74, 73, 72,
      ]);
    });
  });
});
