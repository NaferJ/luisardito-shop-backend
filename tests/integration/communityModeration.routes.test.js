process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret";

const request = require("supertest");
const jwt = require("jsonwebtoken");

// View tracking and moderation scans must never leave the test process.
jest.mock("../../src/config/redis.config", () => ({
  getRedisClient: jest.fn(() => ({ set: jest.fn().mockResolvedValue("OK") })),
}));
jest.mock("../../src/services/communityModerationScan.service", () => ({
  scanCreatedPost: jest.fn(),
  scanCreatedComment: jest.fn(),
}));

const app = require("../../app");
const {
  CommunityPost,
  CommunityComment,
  CommunityLike,
  CommunitySave,
  CommunityPoll,
  CommunityPollVote,
  CommunityReport,
  CommunityModerationAction,
  Usuario,
  Permiso,
} = require("../../src/models");
const { sequelize } = require("../../src/models/database");
const { UniqueConstraintError } = require("sequelize");

function authToken(userId) {
  return jwt.sign({ userId }, process.env.JWT_SECRET);
}

function mockAuthUser(userId, overrides = {}) {
  jest.spyOn(Usuario, "findByPk").mockResolvedValue({
    id: userId,
    nickname: `user-${userId}`,
    rol_id: 1,
    kick_data: null,
    ...overrides,
  });
}

function mockModerationPermission(allowed = true) {
  jest
    .spyOn(Permiso, "findAll")
    .mockResolvedValue(allowed ? [{ nombre: "moderar_comunidad" }] : []);
}

function makePostRow(overrides = {}) {
  return {
    id: 1,
    usuario_id: 9,
    kind: "user",
    product: null,
    title: "A post",
    body: "post body",
    media: null,
    pinned: false,
    status: "visible",
    view_count: 0,
    like_count: 0,
    comment_count: 0,
    creado: new Date("2026-12-20T10:00:00Z"),
    actualizado: new Date("2026-12-20T10:00:00Z"),
    edited_at: null,
    hidden_by: null,
    hidden_at: null,
    hidden_reason: null,
    author: { id: 9, nickname: "author", kick_data: null },
    ...overrides,
  };
}

function makeCommentRow(overrides = {}) {
  return {
    id: 7,
    post_id: 1,
    parent_id: null,
    usuario_id: 8,
    body: "comment body",
    pinned: false,
    status: "visible",
    like_count: 0,
    creado: new Date("2026-12-20T11:00:00Z"),
    actualizado: new Date("2026-12-20T11:00:00Z"),
    edited_at: null,
    hidden_by: null,
    hidden_at: null,
    hidden_reason: null,
    author: { id: 8, nickname: "commenter", kick_data: null },
    ...overrides,
  };
}

function makeReportRow(overrides = {}) {
  return {
    id: 50,
    post_id: 1,
    comment_id: null,
    reporter_id: 101,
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

describe("community moderation routes", () => {
  beforeEach(() => {
    jest
      .spyOn(sequelize, "transaction")
      .mockImplementation(async (cb) => cb({}));
    jest.spyOn(CommunityPoll, "findAll").mockResolvedValue([]);
    jest.spyOn(CommunityPollVote, "findAll").mockResolvedValue([]);
    jest.spyOn(CommunityLike, "findAll").mockResolvedValue([]);
    jest.spyOn(CommunitySave, "findAll").mockResolvedValue([]);
    jest.spyOn(CommunityComment, "findAll").mockResolvedValue([]);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe("report endpoints", () => {
    test("POST /posts/:id/report creates a report", async () => {
      mockAuthUser(101);
      jest.spyOn(CommunityPost, "findByPk").mockResolvedValue(makePostRow());
      jest.spyOn(CommunityReport, "create").mockResolvedValue(makeReportRow());
      jest.spyOn(CommunityReport, "count").mockResolvedValue(1);

      const res = await request(app)
        .post("/api/community/posts/1/report")
        .set("Authorization", `Bearer ${authToken(101)}`)
        .send({ reason: "spam", note: "report note" });

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        id: 50,
        target_type: "post",
        target_id: 1,
        reason: "spam",
        note: "report note",
        status: "open",
      });
      expect(CommunityReport.create).toHaveBeenCalledWith(
        {
          post_id: 1,
          comment_id: null,
          reporter_id: 101,
          reason: "spam",
          note: "report note",
        },
        { transaction: {} }
      );
    });

    test("POST /comments/:id/report creates a comment report", async () => {
      mockAuthUser(102);
      jest
        .spyOn(CommunityComment, "findByPk")
        .mockResolvedValue(makeCommentRow());
      jest.spyOn(CommunityPost, "findByPk").mockResolvedValue(makePostRow());
      jest.spyOn(CommunityReport, "create").mockResolvedValue(
        makeReportRow({
          post_id: null,
          comment_id: 7,
          reporter_id: 102,
          reason: "harassment",
          note: null,
        })
      );
      jest.spyOn(CommunityReport, "count").mockResolvedValue(1);

      const res = await request(app)
        .post("/api/community/comments/7/report")
        .set("Authorization", `Bearer ${authToken(102)}`)
        .send({ reason: "harassment" });

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        target_type: "comment",
        target_id: 7,
        reason: "harassment",
      });
      expect(CommunityReport.create).toHaveBeenCalledWith(
        expect.objectContaining({
          post_id: null,
          comment_id: 7,
          reporter_id: 102,
          note: null,
        }),
        { transaction: {} }
      );
    });

    test("report endpoint rejects an invalid reason with 400", async () => {
      mockAuthUser(103);
      const createSpy = jest.spyOn(CommunityReport, "create");

      const res = await request(app)
        .post("/api/community/posts/1/report")
        .set("Authorization", `Bearer ${authToken(103)}`)
        .send({ reason: "rude" });

      expect(res.status).toBe(400);
      expect(createSpy).not.toHaveBeenCalled();
    });

    test("report endpoint rejects an empty note with 400", async () => {
      mockAuthUser(104);

      const res = await request(app)
        .post("/api/community/posts/1/report")
        .set("Authorization", `Bearer ${authToken(104)}`)
        .send({ reason: "other", note: "   " });

      expect(res.status).toBe(400);
    });

    test("report endpoint requires authentication", async () => {
      const res = await request(app)
        .post("/api/community/posts/1/report")
        .send({ reason: "spam" });

      expect(res.status).toBe(401);
      expect(res.body.code).toBe("TOKEN_MISSING");
    });

    test("duplicate report returns a clear 409", async () => {
      mockAuthUser(105);
      jest.spyOn(CommunityPost, "findByPk").mockResolvedValue(makePostRow());
      jest
        .spyOn(CommunityReport, "create")
        .mockRejectedValue(
          new UniqueConstraintError({ message: "duplicate", errors: [] })
        );

      const res = await request(app)
        .post("/api/community/posts/1/report")
        .set("Authorization", `Bearer ${authToken(105)}`)
        .send({ reason: "spam" });

      expect(res.status).toBe(409);
      expect(res.body.error).toBe("You have already reported this content");
    });

    test("hidden target returns 404", async () => {
      mockAuthUser(106);
      jest
        .spyOn(CommunityPost, "findByPk")
        .mockResolvedValue(makePostRow({ status: "hidden" }));
      const createSpy = jest.spyOn(CommunityReport, "create");

      const res = await request(app)
        .post("/api/community/posts/1/report")
        .set("Authorization", `Bearer ${authToken(106)}`)
        .send({ reason: "spam" });

      expect(res.status).toBe(404);
      expect(createSpy).not.toHaveBeenCalled();
    });

    test("own content returns 400", async () => {
      mockAuthUser(107);
      jest
        .spyOn(CommunityPost, "findByPk")
        .mockResolvedValue(makePostRow({ usuario_id: 107 }));
      const createSpy = jest.spyOn(CommunityReport, "create");

      const res = await request(app)
        .post("/api/community/posts/1/report")
        .set("Authorization", `Bearer ${authToken(107)}`)
        .send({ reason: "spam" });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe("You cannot report your own content");
      expect(createSpy).not.toHaveBeenCalled();
    });

    test("the threshold report transitions the target to pending_review", async () => {
      mockAuthUser(108);
      jest.spyOn(CommunityPost, "findByPk").mockResolvedValue(makePostRow());
      jest.spyOn(CommunityReport, "create").mockResolvedValue(makeReportRow());
      jest.spyOn(CommunityReport, "count").mockResolvedValue(3);
      const updateSpy = jest
        .spyOn(CommunityPost, "update")
        .mockResolvedValue([1]);

      const res = await request(app)
        .post("/api/community/posts/1/report")
        .set("Authorization", `Bearer ${authToken(108)}`)
        .send({ reason: "nsfw" });

      expect(res.status).toBe(201);
      expect(updateSpy).toHaveBeenCalledWith(
        { status: "pending_review" },
        {
          where: { id: 1, status: "visible" },
          transaction: {},
        }
      );
    });
  });

  describe("GET /moderation/queue", () => {
    function mockQueueData() {
      jest.spyOn(CommunityReport, "findAll").mockImplementation((query) => {
        if (query.group) {
          return Promise.resolve([
            { post_id: 1, comment_id: null, open_report_count: 2 },
          ]);
        }
        return Promise.resolve([
          makeReportRow({
            reporter: { id: 30, nickname: "reporter" },
            reason: "spam",
            note: "please review",
          }),
        ]);
      });
      jest.spyOn(CommunityPost, "findAll").mockResolvedValue([
        makePostRow({
          status: "pending_review",
          like_count: 4,
          comment_count: 1,
        }),
      ]);
      jest.spyOn(CommunityComment, "findAll").mockResolvedValue([]);
      jest.spyOn(CommunitySave, "count").mockResolvedValue(0);
    }

    test("guest -> 401", async () => {
      const res = await request(app).get("/api/community/moderation/queue");

      expect(res.status).toBe(401);
      expect(res.body.code).toBe("TOKEN_MISSING");
    });

    test("authenticated user without moderar_comunidad -> 403", async () => {
      mockAuthUser(120);
      mockModerationPermission(false);

      const res = await request(app)
        .get("/api/community/moderation/queue")
        .set("Authorization", `Bearer ${authToken(120)}`);

      expect(res.status).toBe(403);
      expect(res.body.code).toBe("PERMISSION_DENIED");
    });

    test("moderator receives the documented unified queue shape", async () => {
      mockAuthUser(121);
      mockModerationPermission(true);
      mockQueueData();

      const res = await request(app)
        .get("/api/community/moderation/queue?page=1&limit=10")
        .set("Authorization", `Bearer ${authToken(121)}`);

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        total: 1,
        page: 1,
        limit: 10,
        pages: 1,
      });
      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0]).toMatchObject({
        target_type: "post",
        open_report_count: 2,
        target: {
          id: 1,
          status: "pending_review",
          author: {
            id: 9,
            nickname: "author",
            avatar: null,
            badge: null,
          },
        },
        reports: [
          {
            reason: "spam",
            note: "please review",
            reporter: { id: 30, nickname: "reporter" },
          },
        ],
      });
      expect(res.body.items[0].target).not.toHaveProperty("hidden_by");
      expect(res.body.items[0].target).not.toHaveProperty("hidden_reason");
    });

    test("invalid queue pagination -> 400", async () => {
      mockAuthUser(122);
      mockModerationPermission(true);

      const res = await request(app)
        .get("/api/community/moderation/queue?page=0")
        .set("Authorization", `Bearer ${authToken(122)}`);

      expect(res.status).toBe(400);
    });
  });

  describe("hide/unhide endpoints", () => {
    test("POST hide hides a post, writes audit, resolves reports, and returns the target", async () => {
      mockAuthUser(130);
      mockModerationPermission(true);
      const post = makePostRow();
      jest.spyOn(CommunityPost, "findByPk").mockResolvedValue(post);
      const updateSpy = jest
        .spyOn(CommunityPost, "update")
        .mockResolvedValue([1]);
      const auditSpy = jest
        .spyOn(CommunityModerationAction, "create")
        .mockResolvedValue({});
      const resolveSpy = jest
        .spyOn(CommunityReport, "update")
        .mockResolvedValue([1]);

      const res = await request(app)
        .post("/api/community/moderation/posts/1/hide")
        .set("Authorization", `Bearer ${authToken(130)}`)
        .send({ reason: "confirmed spam" });

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        target_type: "post",
        changed: true,
        target: { id: 1, status: "visible" },
      });
      expect(updateSpy).toHaveBeenCalledWith(
        {
          status: "hidden",
          hidden_by: 130,
          hidden_at: expect.any(Date),
          hidden_reason: "confirmed spam",
        },
        { where: { id: 1 }, transaction: {} }
      );
      expect(auditSpy).toHaveBeenCalledWith(
        {
          post_id: 1,
          comment_id: null,
          action: "hide",
          moderator_id: 130,
          reason: "confirmed spam",
        },
        { transaction: {} }
      );
      expect(resolveSpy).toHaveBeenCalledWith(
        expect.objectContaining({ status: "resolved", resolved_by: 130 }),
        {
          where: { post_id: 1, status: "open" },
          transaction: {},
        }
      );
    });

    test("POST hide accepts no JSON body because reason is optional", async () => {
      mockAuthUser(136);
      mockModerationPermission(true);
      jest.spyOn(CommunityPost, "findByPk").mockResolvedValue(makePostRow());
      const updateSpy = jest
        .spyOn(CommunityPost, "update")
        .mockResolvedValue([1]);
      const auditSpy = jest
        .spyOn(CommunityModerationAction, "create")
        .mockResolvedValue({});
      jest.spyOn(CommunityReport, "update").mockResolvedValue([0]);

      const res = await request(app)
        .post("/api/community/moderation/posts/1/hide")
        .set("Authorization", `Bearer ${authToken(136)}`);

      expect(res.status).toBe(200);
      expect(updateSpy).toHaveBeenCalledWith(
        expect.objectContaining({ hidden_reason: "removed_by_moderator" }),
        expect.anything()
      );
      expect(auditSpy).toHaveBeenCalledWith(
        expect.objectContaining({ reason: null }),
        expect.anything()
      );
    });

    test("repeat hide is the documented 200 no-op", async () => {
      mockAuthUser(131);
      mockModerationPermission(true);
      jest
        .spyOn(CommunityPost, "findByPk")
        .mockResolvedValue(makePostRow({ status: "hidden" }));
      const updateSpy = jest.spyOn(CommunityPost, "update");
      const auditSpy = jest.spyOn(CommunityModerationAction, "create");

      const res = await request(app)
        .post("/api/community/moderation/posts/1/hide")
        .set("Authorization", `Bearer ${authToken(131)}`)
        .send({ reason: "duplicate click" });

      expect(res.status).toBe(200);
      expect(res.body.changed).toBe(false);
      expect(updateSpy).not.toHaveBeenCalled();
      expect(auditSpy).not.toHaveBeenCalled();
    });

    test("POST unhide restores hidden content and writes an audit row", async () => {
      mockAuthUser(132);
      mockModerationPermission(true);
      jest
        .spyOn(CommunityPost, "findByPk")
        .mockResolvedValue(makePostRow({ status: "hidden" }));
      const updateSpy = jest
        .spyOn(CommunityPost, "update")
        .mockResolvedValue([1]);
      const auditSpy = jest
        .spyOn(CommunityModerationAction, "create")
        .mockResolvedValue({});
      jest.spyOn(CommunityReport, "update").mockResolvedValue([0]);

      const res = await request(app)
        .post("/api/community/moderation/posts/1/unhide")
        .set("Authorization", `Bearer ${authToken(132)}`);

      expect(res.status).toBe(200);
      expect(res.body.changed).toBe(true);
      expect(updateSpy).toHaveBeenCalledWith(
        {
          status: "visible",
          hidden_by: null,
          hidden_at: null,
          hidden_reason: null,
        },
        { where: { id: 1 }, transaction: {} }
      );
      expect(auditSpy).toHaveBeenCalledWith(
        expect.objectContaining({ action: "unhide", moderator_id: 132 }),
        { transaction: {} }
      );
    });

    test("POST hide comment clears pinned and returns the comment target", async () => {
      mockAuthUser(133);
      mockModerationPermission(true);
      const comment = makeCommentRow({ pinned: true });
      jest.spyOn(CommunityComment, "findByPk").mockResolvedValue(comment);
      const updateSpy = jest
        .spyOn(CommunityComment, "update")
        .mockResolvedValue([1]);
      jest.spyOn(CommunityModerationAction, "create").mockResolvedValue({});
      jest.spyOn(CommunityReport, "update").mockResolvedValue([0]);
      jest.spyOn(CommunityLike, "count").mockResolvedValue(0);

      const res = await request(app)
        .post("/api/community/moderation/comments/7/hide")
        .set("Authorization", `Bearer ${authToken(133)}`)
        .send({ reason: "abuse" });

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        target_type: "comment",
        changed: true,
        target: { id: 7 },
      });
      expect(updateSpy).toHaveBeenCalledWith(
        expect.objectContaining({ status: "hidden", pinned: false }),
        { where: { id: 7 }, transaction: {} }
      );
    });

    test("hide endpoint rejects a user without moderar_comunidad with 403", async () => {
      mockAuthUser(134);
      mockModerationPermission(false);
      const lookupSpy = jest.spyOn(CommunityPost, "findByPk");

      const res = await request(app)
        .post("/api/community/moderation/posts/1/hide")
        .set("Authorization", `Bearer ${authToken(134)}`)
        .send({ reason: "spam" });

      expect(res.status).toBe(403);
      expect(res.body.code).toBe("PERMISSION_DENIED");
      expect(lookupSpy).not.toHaveBeenCalled();
    });

    test("unhide endpoint requires authentication", async () => {
      const res = await request(app).post(
        "/api/community/moderation/posts/1/unhide"
      );

      expect(res.status).toBe(401);
      expect(res.body.code).toBe("TOKEN_MISSING");
    });

    test("hide reason cannot be empty", async () => {
      mockAuthUser(135);
      mockModerationPermission(true);

      const res = await request(app)
        .post("/api/community/moderation/posts/1/hide")
        .set("Authorization", `Bearer ${authToken(135)}`)
        .send({ reason: "   " });

      expect(res.status).toBe(400);
    });
  });
});
