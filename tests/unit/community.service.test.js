const mockRedisSet = jest.fn();
const mockRedisDel = jest.fn();

jest.mock("../../src/models", () => ({
  CommunityPost: {
    findAll: jest.fn(),
    findByPk: jest.fn(),
    count: jest.fn(),
    create: jest.fn(),
    increment: jest.fn(),
  },
  CommunityComment: {
    findAll: jest.fn(),
    findByPk: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
  },
  CommunityLike: {
    findAll: jest.fn(),
    findOne: jest.fn(),
    create: jest.fn(),
    destroy: jest.fn(),
    count: jest.fn(),
  },
  CommunitySave: {
    findAll: jest.fn(),
    create: jest.fn(),
    destroy: jest.fn(),
    count: jest.fn(),
  },
  CommunityPoll: {
    findAll: jest.fn(),
    create: jest.fn(),
  },
  CommunityPollOption: {
    bulkCreate: jest.fn(),
  },
  CommunityPollVote: {
    findAll: jest.fn(),
    findOne: jest.fn(),
    create: jest.fn(),
  },
  Usuario: { findByPk: jest.fn() },
  Producto: {},
  Rol: {},
  Permiso: { findAll: jest.fn() },
  RolPermiso: {},
}));

jest.mock("../../src/config/redis.config", () => ({
  getRedisClient: jest.fn(() => ({ set: mockRedisSet, del: mockRedisDel })),
}));

jest.mock("../../src/services/notificacion.service", () => ({
  crear: jest.fn(),
}));

jest.mock("../../src/services/communityModerationScan.service", () => ({
  scanCreatedPost: jest.fn(),
  scanCreatedComment: jest.fn(),
}));

jest.mock("../../src/utils/logger", () => ({
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
}));

const {
  CommunityPost,
  CommunityComment,
  CommunityLike,
  CommunitySave,
  CommunityPoll,
  CommunityPollOption,
  CommunityPollVote,
  Permiso,
} = require("../../src/models");
const NotificacionService = require("../../src/services/notificacion.service");
const ScanService = require("../../src/services/communityModerationScan.service");
const service = require("../../src/services/community.service");
const { sequelize } = require("../../src/models/database");
const AppError = require("../../src/utils/AppError");
const { Op, UniqueConstraintError } = require("sequelize");

// Service transactions are unit-tested by the writes inside their callbacks;
// no test should open a real database transaction.
jest.spyOn(sequelize, "transaction").mockImplementation(async (cb) => cb({}));

function makePost(overrides = {}) {
  return {
    id: 1,
    usuario_id: 9,
    kind: "user",
    product: null,
    title: "A great post",
    body: "body",
    media: null,
    pinned: false,
    status: "visible",
    view_count: 3,
    like_count: 5,
    comment_count: 2,
    hidden_by: null,
    hidden_at: null,
    hidden_reason: null,
    creado: new Date("2026-09-28T10:00:00Z"),
    actualizado: new Date("2026-09-28T10:00:00Z"),
    edited_at: null,
    author: {
      id: 9,
      nickname: "author",
      kick_data: { avatar_url: "https://img/avatar.png" },
    },
    update: jest.fn(async function (values) {
      Object.assign(this, values);
    }),
    destroy: jest.fn(),
    ...overrides,
  };
}

function makeComment(overrides = {}) {
  return {
    id: 7,
    post_id: 1,
    parent_id: null,
    usuario_id: 9,
    body: "nice",
    status: "visible",
    pinned: false,
    like_count: 0,
    hidden_by: null,
    hidden_at: null,
    hidden_reason: null,
    creado: new Date("2026-09-28T11:00:00Z"),
    actualizado: new Date("2026-09-28T11:00:00Z"),
    edited_at: null,
    author: { id: 9, nickname: "author", kick_data: null },
    update: jest.fn(async function (values) {
      Object.assign(this, values);
    }),
    destroy: jest.fn(),
    ...overrides,
  };
}

function makeUser(overrides = {}) {
  return {
    id: 2,
    nickname: "viewer",
    rol_id: 1,
    kick_data: null,
    ...overrides,
  };
}

function makePollOption(overrides = {}) {
  return {
    id: 11,
    poll_id: 30,
    label: "Yes",
    position: 1,
    creado: new Date("2026-09-28T10:00:00Z"),
    actualizado: new Date("2026-09-28T10:00:00Z"),
    ...overrides,
  };
}

function makePoll(overrides = {}) {
  return {
    id: 30,
    post_id: 1,
    ends_at: new Date("2099-01-01T00:00:00Z"),
    creado: new Date("2026-09-28T10:00:00Z"),
    actualizado: new Date("2026-09-28T10:00:00Z"),
    options: [
      makePollOption(),
      makePollOption({ id: 12, label: "No", position: 2 }),
    ],
    ...overrides,
  };
}

describe("community.service", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRedisSet.mockResolvedValue("OK");
    mockRedisDel.mockResolvedValue(1);
    CommunityPoll.findAll.mockResolvedValue([]);
    CommunityPollVote.findAll.mockResolvedValue([]);
    CommunityLike.findAll.mockResolvedValue([]);
    CommunitySave.findAll.mockResolvedValue([]);
  });

  // ---------- buildFeedOrder ----------
  describe("buildFeedOrder", () => {
    test.each(["new", "top", "hot"])("%s: pinned DESC comes first", (sort) => {
      const order = service.buildFeedOrder(sort);
      expect(order[0]).toEqual(["pinned", "DESC"]);
    });

    test("new: second key is creado DESC", () => {
      const order = service.buildFeedOrder("new");
      expect(order).toHaveLength(2);
      expect(order[1]).toEqual(["creado", "DESC"]);
    });

    test("top: second key is like_count literal DESC, then creado DESC", () => {
      const order = service.buildFeedOrder("top");
      expect(order).toHaveLength(3);
      expect(order[1][0]).toHaveProperty("val", "like_count");
      expect(order[1][1]).toBe("DESC");
      expect(order[2]).toEqual(["creado", "DESC"]);
    });

    test("hot: second key is the HN-style literal DESC, then creado DESC", () => {
      const order = service.buildFeedOrder("hot");
      expect(order).toHaveLength(3);
      expect(order[1][0].val).toContain("TIMESTAMPDIFF(HOUR");
      expect(order[1][0].val).toContain("POW(");
      expect(order[1][1]).toBe("DESC");
      expect(order[2]).toEqual(["creado", "DESC"]);
    });
  });

  // ---------- toggleLike ----------
  describe("toggleLike", () => {
    test("creates the like when absent -> liked true", async () => {
      CommunityPost.findByPk.mockResolvedValue(makePost());
      CommunityLike.destroy.mockResolvedValue(0);
      CommunityLike.create.mockResolvedValue({});
      CommunityLike.count.mockResolvedValue(4);

      const result = await service.toggleLike(2, "post", 1);

      expect(CommunityLike.create).toHaveBeenCalledWith({
        usuario_id: 2,
        target_type: "post",
        target_id: 1,
      });
      expect(result).toEqual({ liked: true, like_count: 4 });
    });

    test("destroys the like when present -> liked false", async () => {
      CommunityPost.findByPk.mockResolvedValue(makePost());
      CommunityLike.destroy.mockResolvedValue(1);
      CommunityLike.count.mockResolvedValue(3);

      const result = await service.toggleLike(2, "post", 1);

      expect(CommunityLike.destroy).toHaveBeenCalledTimes(1);
      expect(CommunityLike.destroy).toHaveBeenCalledWith({
        where: { usuario_id: 2, target_type: "post", target_id: 1 },
      });
      expect(CommunityLike.create).not.toHaveBeenCalled();
      expect(result).toEqual({ liked: false, like_count: 3 });
    });

    test("unique-constraint race on create -> this toggle unlikes", async () => {
      CommunityPost.findByPk.mockResolvedValue(makePost());
      CommunityLike.destroy.mockResolvedValueOnce(0).mockResolvedValueOnce(1);
      CommunityLike.create.mockRejectedValue(
        new UniqueConstraintError({ message: "dup", errors: [] })
      );
      CommunityLike.count.mockResolvedValue(0);

      const result = await service.toggleLike(2, "post", 1);

      expect(CommunityLike.destroy).toHaveBeenCalledTimes(2);
      expect(result).toEqual({ liked: false, like_count: 0 });
    });

    test("missing target -> 404", async () => {
      CommunityPost.findByPk.mockResolvedValue(null);
      await expect(service.toggleLike(2, "post", 99)).rejects.toMatchObject({
        statusCode: 404,
      });
      expect(CommunityLike.destroy).not.toHaveBeenCalled();
    });

    test("hidden target -> 404", async () => {
      CommunityPost.findByPk.mockResolvedValue(makePost({ status: "hidden" }));
      await expect(service.toggleLike(2, "post", 1)).rejects.toMatchObject({
        statusCode: 404,
      });
    });

    test("comment target resolves via CommunityComment", async () => {
      CommunityComment.findByPk.mockResolvedValue(makeComment());
      CommunityPost.findByPk.mockResolvedValue(makePost());
      CommunityLike.destroy.mockResolvedValue(0);
      CommunityLike.create.mockResolvedValue({});
      CommunityLike.count.mockResolvedValue(1);

      const result = await service.toggleLike(2, "comment", 7);

      expect(CommunityComment.findByPk).toHaveBeenCalledWith(7);
      expect(CommunityPost.findByPk).toHaveBeenCalledWith(1);
      expect(result).toEqual({ liked: true, like_count: 1 });
    });

    test("comment on a hidden post -> 404", async () => {
      CommunityComment.findByPk.mockResolvedValue(makeComment());
      CommunityPost.findByPk.mockResolvedValue(makePost({ status: "hidden" }));

      await expect(service.toggleLike(2, "comment", 7)).rejects.toMatchObject({
        statusCode: 404,
      });
      expect(CommunityLike.destroy).not.toHaveBeenCalled();
      expect(CommunityLike.create).not.toHaveBeenCalled();
    });
  });

  // ---------- toggleSave ----------
  describe("toggleSave", () => {
    test("creates the save when absent -> saved true", async () => {
      CommunityPost.findByPk.mockResolvedValue(makePost());
      CommunitySave.destroy.mockResolvedValue(0);
      CommunitySave.create.mockResolvedValue({});
      CommunitySave.count.mockResolvedValue(4);

      const result = await service.toggleSave(2, 1);

      expect(CommunitySave.create).toHaveBeenCalledWith({
        post_id: 1,
        usuario_id: 2,
      });
      expect(CommunitySave.count).toHaveBeenCalledWith({
        where: { post_id: 1 },
      });
      expect(result).toEqual({ saved: true, save_count: 4 });
    });

    test("destroys the save when present -> saved false", async () => {
      CommunityPost.findByPk.mockResolvedValue(makePost());
      CommunitySave.destroy.mockResolvedValue(1);
      CommunitySave.count.mockResolvedValue(3);

      const result = await service.toggleSave(2, 1);

      expect(CommunitySave.destroy).toHaveBeenCalledTimes(1);
      expect(CommunitySave.destroy).toHaveBeenCalledWith({
        where: { post_id: 1, usuario_id: 2 },
      });
      expect(CommunitySave.create).not.toHaveBeenCalled();
      expect(result).toEqual({ saved: false, save_count: 3 });
    });

    test("unique-constraint race on create -> this toggle unsaves", async () => {
      CommunityPost.findByPk.mockResolvedValue(makePost());
      CommunitySave.destroy.mockResolvedValueOnce(0).mockResolvedValueOnce(1);
      CommunitySave.create.mockRejectedValue(
        new UniqueConstraintError({ message: "dup", errors: [] })
      );
      CommunitySave.count.mockResolvedValue(0);

      const result = await service.toggleSave(2, 1);

      expect(CommunitySave.destroy).toHaveBeenCalledTimes(2);
      expect(result).toEqual({ saved: false, save_count: 0 });
    });

    test("missing or hidden post -> 404 before any write", async () => {
      CommunityPost.findByPk.mockResolvedValue(null);
      await expect(service.toggleSave(2, 99)).rejects.toMatchObject({
        statusCode: 404,
      });

      CommunityPost.findByPk.mockResolvedValue(makePost({ status: "hidden" }));
      await expect(service.toggleSave(2, 1)).rejects.toMatchObject({
        statusCode: 404,
      });
      expect(CommunitySave.destroy).not.toHaveBeenCalled();
      expect(CommunitySave.create).not.toHaveBeenCalled();
    });
  });

  // ---------- listPosts ----------
  describe("listPosts", () => {
    test("pagination math + only visible posts", async () => {
      CommunityPost.count.mockResolvedValue(25);
      CommunityPost.findAll.mockResolvedValue([
        makePost({ id: 1 }),
        makePost({ id: 2 }),
      ]);
      CommunityComment.findAll.mockResolvedValue([]);

      const result = await service.listPosts({ page: 2, limit: 10 });

      expect(CommunityPost.count).toHaveBeenCalledWith({
        where: { status: "visible" },
      });
      expect(CommunityPost.findAll).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { status: "visible" },
          limit: 10,
          offset: 10,
        })
      );
      expect(result.total).toBe(25);
      expect(result.page).toBe(2);
      expect(result.limit).toBe(10);
      expect(result.pages).toBe(3);
      expect(result.posts).toHaveLength(2);
    });

    test("anonymous viewer gets viewer_liked=false and no like query", async () => {
      CommunityPost.count.mockResolvedValue(1);
      CommunityPost.findAll.mockResolvedValue([makePost()]);
      CommunityComment.findAll.mockResolvedValue([]);

      const result = await service.listPosts({ viewerId: null });

      expect(CommunityLike.findAll).not.toHaveBeenCalled();
      expect(result.posts[0].viewer_liked).toBe(false);
      expect(result.posts[0].viewer_saved).toBe(false);
      expect(result.posts[0].save_count).toBe(0);
      expect(result.posts[0].author).toEqual({
        id: 9,
        nickname: "author",
        avatar: "https://img/avatar.png",
        badge: null,
      });
    });

    test("authenticated viewer gets batched viewer_liked flags", async () => {
      CommunityPost.count.mockResolvedValue(2);
      CommunityPost.findAll.mockResolvedValue([
        makePost({ id: 1 }),
        makePost({ id: 2 }),
      ]);
      CommunityComment.findAll.mockResolvedValue([]);
      CommunityLike.findAll.mockResolvedValue([{ target_id: 1 }]);

      const result = await service.listPosts({ viewerId: 2 });

      expect(CommunityLike.findAll).toHaveBeenCalledTimes(1);
      expect(result.posts[0].viewer_liked).toBe(true);
      expect(result.posts[1].viewer_liked).toBe(false);
    });

    test("authenticated viewer gets batched viewer_saved flags and save_count values", async () => {
      CommunityPost.count.mockResolvedValue(3);
      CommunityPost.findAll.mockResolvedValue([
        makePost({ id: 1 }),
        makePost({ id: 2 }),
        makePost({ id: 3 }),
      ]);
      CommunityComment.findAll.mockResolvedValue([]);
      CommunitySave.findAll.mockImplementation((query) => {
        if (query.group) {
          return Promise.resolve([
            { post_id: 1, save_count: "7" },
            { post_id: 3, save_count: 2 },
          ]);
        }
        return Promise.resolve([{ post_id: 1 }, { post_id: 3 }]);
      });

      const result = await service.listPosts({ viewerId: 2 });

      // Three posts still cost exactly two save queries: one GROUP BY count
      // lookup and one viewer-state lookup.
      expect(CommunitySave.findAll).toHaveBeenCalledTimes(2);
      const countQuery = CommunitySave.findAll.mock.calls.find(
        ([query]) => query.group
      )[0];
      const viewerQuery = CommunitySave.findAll.mock.calls.find(
        ([query]) => !query.group
      )[0];
      expect(countQuery.group).toEqual(["post_id"]);
      expect(countQuery.where.post_id[Op.in]).toEqual([1, 2, 3]);
      expect(viewerQuery.where).toMatchObject({ usuario_id: 2 });
      expect(viewerQuery.where.post_id[Op.in]).toEqual([1, 2, 3]);
      expect(result.posts.map((post) => post.save_count)).toEqual([7, 0, 2]);
      expect(result.posts.map((post) => post.viewer_saved)).toEqual([
        true,
        false,
        true,
      ]);
    });

    test("top_comment is null when no comment has likes", async () => {
      CommunityPost.count.mockResolvedValue(1);
      CommunityPost.findAll.mockResolvedValue([makePost()]);
      CommunityComment.findAll.mockResolvedValue([
        makeComment({ like_count: 0 }),
      ]);

      const result = await service.listPosts({});

      expect(result.posts[0].top_comment).toBeNull();
    });

    test("top_comment picks the highest-liked visible comment", async () => {
      CommunityPost.count.mockResolvedValue(1);
      CommunityPost.findAll.mockResolvedValue([makePost()]);
      CommunityComment.findAll.mockResolvedValue([
        makeComment({ id: 7, post_id: 1, like_count: 4 }),
        makeComment({ id: 8, post_id: 1, like_count: 1 }),
      ]);

      const result = await service.listPosts({});

      expect(result.posts[0].top_comment).toMatchObject({
        id: 7,
        like_count: 4,
        author: { id: 9, nickname: "author", avatar: null },
      });
    });

    test("guest feed includes a poll with counts hidden before voting", async () => {
      CommunityPost.count.mockResolvedValue(1);
      CommunityPost.findAll.mockResolvedValue([makePost()]);
      CommunityComment.findAll.mockResolvedValue([]);
      CommunityPoll.findAll.mockResolvedValue([makePoll()]);

      const result = await service.listPosts({ viewerId: null });

      expect(result.posts[0].poll).toMatchObject({
        id: 30,
        expired: false,
        total_votes: null,
        viewer_vote: null,
      });
      expect(result.posts[0].poll.options).toEqual([
        expect.objectContaining({ id: 11, label: "Yes", votes: null }),
        expect.objectContaining({ id: 12, label: "No", votes: null }),
      ]);
    });

    test("a viewer who voted sees their vote and the aggregated results", async () => {
      CommunityPost.count.mockResolvedValue(1);
      CommunityPost.findAll.mockResolvedValue([makePost()]);
      CommunityComment.findAll.mockResolvedValue([]);
      CommunityPoll.findAll.mockResolvedValue([
        makePoll({
          options: [
            makePollOption({ id: 12, label: "No", position: 2 }),
            makePollOption({ id: 11, label: "Yes", position: 1 }),
          ],
        }),
      ]);
      CommunityPollVote.findAll.mockImplementation((query) => {
        if (query.group) {
          return Promise.resolve([
            { option_id: 11, votes: 3 },
            { option_id: 12, votes: 2 },
          ]);
        }
        return Promise.resolve([{ poll_id: 30, option_id: 12 }]);
      });

      const result = await service.listPosts({ viewerId: 2 });

      expect(result.posts[0].poll.total_votes).toBe(5);
      expect(result.posts[0].poll.viewer_vote).toBe(12);
      expect(result.posts[0].poll.options).toEqual([
        expect.objectContaining({ id: 11, position: 1, votes: 3 }),
        expect.objectContaining({ id: 12, position: 2, votes: 2 }),
      ]);
    });

    test("an expired poll reveals results to a viewer who never voted", async () => {
      CommunityPost.count.mockResolvedValue(1);
      CommunityPost.findAll.mockResolvedValue([makePost()]);
      CommunityComment.findAll.mockResolvedValue([]);
      CommunityPoll.findAll.mockResolvedValue([
        makePoll({ ends_at: new Date("2020-01-01T00:00:00Z") }),
      ]);
      CommunityPollVote.findAll.mockImplementation((query) => {
        if (query.group) {
          return Promise.resolve([{ option_id: 11, votes: "4" }]);
        }
        return Promise.resolve([]);
      });

      const result = await service.listPosts({ viewerId: 2 });

      expect(result.posts[0].poll).toMatchObject({
        expired: true,
        total_votes: 4,
        viewer_vote: null,
      });
      expect(result.posts[0].poll.options).toEqual([
        expect.objectContaining({ id: 11, votes: 4 }),
        expect.objectContaining({ id: 12, votes: 0 }),
      ]);
    });

    test("poll data for a page is fetched in batched queries, not per post", async () => {
      CommunityPost.count.mockResolvedValue(2);
      CommunityPost.findAll.mockResolvedValue([
        makePost({ id: 1 }),
        makePost({ id: 2 }),
      ]);
      CommunityComment.findAll.mockResolvedValue([]);
      CommunityPoll.findAll.mockResolvedValue([
        makePoll({ id: 30, post_id: 1 }),
        makePoll({
          id: 31,
          post_id: 2,
          options: [
            makePollOption({ id: 21, poll_id: 31, position: 1 }),
            makePollOption({ id: 22, poll_id: 31, position: 2 }),
          ],
        }),
      ]);

      await service.listPosts({ viewerId: 2 });

      expect(CommunityPoll.findAll).toHaveBeenCalledTimes(1);
      expect(CommunityPollVote.findAll).toHaveBeenCalledTimes(2);
      const pollWhere = CommunityPoll.findAll.mock.calls[0][0].where;
      expect(pollWhere.post_id[Op.in]).toEqual([1, 2]);
    });
  });

  // ---------- listSavedPosts ----------
  describe("listPosts search", () => {
    test("query filters title/body with escaped LIKE and newest-first order", async () => {
      CommunityPost.count.mockResolvedValue(1);
      CommunityPost.findAll.mockResolvedValue([makePost()]);
      CommunityComment.findAll.mockResolvedValue([]);

      // Backslashes built with fromCharCode so the escaping layers in
      // shells/editors cannot silently eat them: JS treats "\<char>" as
      // the bare character in string literals.
      const bs = String.fromCharCode(92);
      await service.listPosts({ query: `100% real_test${bs}oops` });

      const countWhere = CommunityPost.count.mock.calls[0][0].where;
      const pattern = countWhere[Op.or][0].title[Op.like];
      expect(pattern).toBe(`%100${bs}% real${bs}_test${bs}${bs}oops%`);
      expect(countWhere[Op.or][1].body[Op.like]).toBe(pattern);
      expect(countWhere.status).toBe("visible");

      const order = CommunityPost.findAll.mock.calls[0][0].order;
      expect(order).toEqual([
        ["creado", "DESC"],
        ["id", "DESC"],
      ]);
    });

    test("search ignores the requested feed sort", async () => {
      CommunityPost.count.mockResolvedValue(0);
      CommunityPost.findAll.mockResolvedValue([]);
      CommunityComment.findAll.mockResolvedValue([]);

      await service.listPosts({ query: "kick", sort: "top" });

      const order = CommunityPost.findAll.mock.calls[0][0].order;
      expect(order).toEqual([
        ["creado", "DESC"],
        ["id", "DESC"],
      ]);
    });

    test("no query keeps the feed where/order untouched", async () => {
      CommunityPost.count.mockResolvedValue(0);
      CommunityPost.findAll.mockResolvedValue([]);
      CommunityComment.findAll.mockResolvedValue([]);

      await service.listPosts({ sort: "new" });

      const countWhere = CommunityPost.count.mock.calls[0][0].where;
      expect(countWhere).toEqual({ status: "visible" });
      const order = CommunityPost.findAll.mock.calls[0][0].order;
      expect(order[0]).toEqual(["pinned", "DESC"]);
    });
  });

  describe("listSavedPosts", () => {
    function mockSavedPage() {
      CommunitySave.count.mockResolvedValue(25);
      CommunitySave.findAll.mockImplementation((query) => {
        if (query.order) {
          return Promise.resolve([
            {
              id: 12,
              post_id: 2,
              creado: new Date("2026-12-02T10:00:00Z"),
            },
            {
              id: 11,
              post_id: 1,
              creado: new Date("2026-12-01T10:00:00Z"),
            },
          ]);
        }
        if (query.group) {
          return Promise.resolve([
            { post_id: 1, save_count: 5 },
            { post_id: 2, save_count: 8 },
          ]);
        }
        return Promise.resolve([{ post_id: 1 }, { post_id: 2 }]);
      });
      // Deliberately opposite order: listSavedPosts must restore save order.
      CommunityPost.findAll.mockResolvedValue([
        makePost({ id: 1 }),
        makePost({ id: 2 }),
      ]);
      CommunityComment.findAll.mockResolvedValue([]);
    }

    test("paginates like the feed, excludes hidden posts, and orders newest save first", async () => {
      mockSavedPage();

      const result = await service.listSavedPosts({
        userId: 2,
        page: 2,
        limit: 10,
      });

      expect(CommunitySave.count).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { usuario_id: 2 },
          include: [
            expect.objectContaining({
              as: "post",
              required: true,
              where: { status: "visible" },
            }),
          ],
        })
      );
      const pageQuery = CommunitySave.findAll.mock.calls.find(
        ([query]) => query.order
      )[0];
      expect(pageQuery).toMatchObject({
        where: { usuario_id: 2 },
        limit: 10,
        offset: 10,
      });
      expect(pageQuery.include[0]).toMatchObject({
        as: "post",
        required: true,
        where: { status: "visible" },
      });
      expect(pageQuery.order).toHaveLength(2);
      expect(pageQuery.order[0][1]).toBe("DESC");
      expect(pageQuery.order[1][1]).toBe("DESC");

      expect(result).toMatchObject({
        total: 25,
        page: 2,
        limit: 10,
        pages: 3,
      });
      expect(result.posts.map((post) => post.id)).toEqual([2, 1]);
      expect(result.posts.map((post) => post.viewer_saved)).toEqual([
        true,
        true,
      ]);
      expect(result.posts.map((post) => post.save_count)).toEqual([8, 5]);
    });

    test("save DTO lookups stay batched for a multi-post saved page", async () => {
      mockSavedPage();

      await service.listSavedPosts({ userId: 2, limit: 2 });

      const saveLookups = CommunitySave.findAll.mock.calls.filter(
        ([query]) => !query.order
      );
      // One viewer-state query plus one GROUP BY count query, independent of
      // how many posts are on the page. The ordered page query is excluded.
      expect(saveLookups).toHaveLength(2);
      expect(saveLookups.some(([query]) => Array.isArray(query.group))).toBe(
        true
      );
    });
  });

  // ---------- createPost ----------
  describe("createPost", () => {
    function mockFetchPostDTO(postRow) {
      CommunityPost.findByPk.mockResolvedValue(postRow);
      CommunityLike.findAll.mockResolvedValue([]);
      CommunityComment.findAll.mockResolvedValue([]);
    }

    test("stores a null title when none is provided", async () => {
      CommunityPost.create.mockResolvedValue({ id: 1 });
      mockFetchPostDTO(makePost({ title: null }));

      const result = await service.createPost(9, { body: "hello" });

      expect(CommunityPost.create).toHaveBeenCalledWith({
        usuario_id: 9,
        title: null,
        body: "hello",
        media: null,
        status: "visible",
      });
      expect(result.title).toBeNull();
      expect(result.save_count).toBe(0);
      expect(result.viewer_saved).toBe(false);
    });

    test("stores the provided title", async () => {
      CommunityPost.create.mockResolvedValue({ id: 1 });
      mockFetchPostDTO(makePost());

      await service.createPost(9, { title: "A title", body: "hello" });

      expect(CommunityPost.create).toHaveBeenCalledWith(
        expect.objectContaining({ title: "A title" })
      );
    });

    test("creates a poll and its options in one transaction", async () => {
      jest
        .spyOn(sequelize, "transaction")
        .mockImplementation(async (cb) => cb({}));
      CommunityPost.create.mockResolvedValue({ id: 1 });
      CommunityPoll.create.mockResolvedValue({ id: 30 });
      CommunityPollOption.bulkCreate.mockResolvedValue([]);
      mockFetchPostDTO(makePost());
      CommunityPoll.findAll.mockResolvedValue([makePoll()]);

      const before = Date.now();
      const result = await service.createPost(9, {
        body: "Which reward first?",
        poll: {
          options: ["Emotes", "Sound effects", "Badges"],
          duration_hours: 24,
        },
      });
      const after = Date.now();

      expect(sequelize.transaction).toHaveBeenCalledTimes(1);
      expect(CommunityPost.create).toHaveBeenCalledWith(
        expect.objectContaining({
          usuario_id: 9,
          body: "Which reward first?",
          status: "visible",
        }),
        { transaction: {} }
      );
      expect(CommunityPoll.create).toHaveBeenCalledTimes(1);
      const [pollValues, pollOptions] = CommunityPoll.create.mock.calls[0];
      expect(pollValues.post_id).toBe(1);
      expect(pollValues.ends_at.getTime()).toBeGreaterThanOrEqual(
        before + 24 * 60 * 60 * 1000
      );
      expect(pollValues.ends_at.getTime()).toBeLessThanOrEqual(
        after + 24 * 60 * 60 * 1000
      );
      expect(pollOptions).toEqual({ transaction: {} });
      expect(CommunityPollOption.bulkCreate).toHaveBeenCalledWith(
        [
          { poll_id: 30, label: "Emotes", position: 1 },
          { poll_id: 30, label: "Sound effects", position: 2 },
          { poll_id: 30, label: "Badges", position: 3 },
        ],
        { transaction: {} }
      );
      expect(result.poll).toMatchObject({
        id: 30,
        expired: false,
        total_votes: null,
        viewer_vote: null,
      });
      expect(ScanService.scanCreatedPost).toHaveBeenCalledWith(
        1,
        null,
        "Which reward first?"
      );
    });

    test("a plain post is created without opening a transaction", async () => {
      CommunityPost.create.mockResolvedValue({ id: 1 });
      mockFetchPostDTO(makePost());

      await service.createPost(9, { body: "hello" });

      expect(sequelize.transaction).not.toHaveBeenCalled();
      expect(CommunityPoll.create).not.toHaveBeenCalled();
      expect(CommunityPollOption.bulkCreate).not.toHaveBeenCalled();
    });

    test("starts the post scan without letting it block the create response", async () => {
      CommunityPost.create.mockResolvedValue({ id: 1 });
      mockFetchPostDTO(makePost());
      ScanService.scanCreatedPost.mockReturnValue(new Promise(() => {}));

      const result = await service.createPost(9, {
        title: "A title",
        body: "scan me",
      });

      expect(result.id).toBe(1);
      expect(ScanService.scanCreatedPost).toHaveBeenCalledWith(
        1,
        "A title",
        "scan me"
      );
    });
  });

  // ---------- votePoll ----------
  describe("votePoll", () => {
    function mockPostWithPoll(poll = makePoll()) {
      CommunityPost.findByPk.mockResolvedValue(makePost());
      CommunityPoll.findAll.mockResolvedValue([poll]);
      CommunityComment.findAll.mockResolvedValue([]);
    }

    test("creates the vote and returns the post with revealed results", async () => {
      mockPostWithPoll();
      CommunityPollVote.findOne.mockResolvedValue(null);
      CommunityPollVote.create.mockResolvedValue({ id: 99 });
      CommunityPollVote.findAll.mockImplementation((query) => {
        if (query.group) {
          return Promise.resolve([{ option_id: 11, votes: 1 }]);
        }
        return Promise.resolve([{ poll_id: 30, option_id: 11 }]);
      });

      const result = await service.votePoll(1, 2, 11);

      expect(CommunityPollVote.create).toHaveBeenCalledWith({
        poll_id: 30,
        option_id: 11,
        usuario_id: 2,
      });
      expect(result.poll).toMatchObject({
        id: 30,
        total_votes: 1,
        viewer_vote: 11,
        expired: false,
      });
      expect(result.poll.options).toEqual([
        expect.objectContaining({ id: 11, votes: 1 }),
        expect.objectContaining({ id: 12, votes: 0 }),
      ]);
    });

    test("an existing vote is final -> 409 and no second insert", async () => {
      mockPostWithPoll();
      CommunityPollVote.findOne.mockResolvedValue({
        poll_id: 30,
        option_id: 12,
        usuario_id: 2,
      });

      await expect(service.votePoll(1, 2, 11)).rejects.toMatchObject({
        statusCode: 409,
        message: "User has already voted in this poll",
      });
      expect(CommunityPollVote.create).not.toHaveBeenCalled();
    });

    test("unique-constraint race is converted to a final-vote 409", async () => {
      mockPostWithPoll();
      CommunityPollVote.findOne.mockResolvedValue(null);
      CommunityPollVote.create.mockRejectedValue(
        new UniqueConstraintError({ message: "duplicate", errors: [] })
      );

      await expect(service.votePoll(1, 2, 11)).rejects.toMatchObject({
        statusCode: 409,
        message: "User has already voted in this poll",
      });
    });

    test("non-unique vote insert errors propagate instead of becoming a 409", async () => {
      mockPostWithPoll();
      CommunityPollVote.findOne.mockResolvedValue(null);
      const databaseError = new Error("database unavailable");
      CommunityPollVote.create.mockRejectedValue(databaseError);

      await expect(service.votePoll(1, 2, 11)).rejects.toBe(databaseError);
    });

    test("expired poll rejects the vote -> 409", async () => {
      mockPostWithPoll(makePoll({ ends_at: new Date("2020-01-01T00:00:00Z") }));

      await expect(service.votePoll(1, 2, 11)).rejects.toMatchObject({
        statusCode: 409,
        message: "Poll has expired",
      });
      expect(CommunityPollVote.findOne).not.toHaveBeenCalled();
      expect(CommunityPollVote.create).not.toHaveBeenCalled();
    });

    test("option outside this poll -> 400", async () => {
      mockPostWithPoll();

      await expect(service.votePoll(1, 2, 99)).rejects.toMatchObject({
        statusCode: 400,
        message: "Option does not belong to this poll",
      });
      expect(CommunityPollVote.create).not.toHaveBeenCalled();
    });

    test("missing or hidden post -> 404", async () => {
      CommunityPost.findByPk.mockResolvedValue(null);
      await expect(service.votePoll(99, 2, 11)).rejects.toMatchObject({
        statusCode: 404,
        message: "Post not found",
      });

      CommunityPost.findByPk.mockResolvedValue(makePost({ status: "hidden" }));
      await expect(service.votePoll(1, 2, 11)).rejects.toMatchObject({
        statusCode: 404,
        message: "Post not found",
      });
      expect(CommunityPollVote.create).not.toHaveBeenCalled();
    });

    test("post without a poll -> 404", async () => {
      CommunityPost.findByPk.mockResolvedValue(makePost());
      CommunityPoll.findAll.mockResolvedValue([]);

      await expect(service.votePoll(1, 2, 11)).rejects.toMatchObject({
        statusCode: 404,
        message: "Poll not found",
      });
      expect(CommunityPollVote.create).not.toHaveBeenCalled();
    });
  });

  // ---------- countNewPosts ----------
  describe("countNewPosts", () => {
    test("counts visible posts created after since", async () => {
      CommunityPost.count.mockResolvedValue(4);
      const since = new Date("2026-12-01T00:00:00Z");

      const result = await service.countNewPosts(since);

      expect(CommunityPost.count).toHaveBeenCalledWith({
        where: { status: "visible", creado: { [Op.gt]: since } },
      });
      expect(result).toBe(4);
    });
  });

  // ---------- author badge ----------
  describe("author badge", () => {
    test.each([
      ["streamer", "creator"],
      ["moderador", "mod"],
      ["developer", "dev"],
      ["usuario", null],
      ["suscriptor", null],
      ["unknown-role", null],
    ])("role %s maps to badge %s", async (nombre, badge) => {
      CommunityPost.count.mockResolvedValue(1);
      CommunityPost.findAll.mockResolvedValue([
        makePost({
          author: {
            id: 9,
            nickname: "author",
            kick_data: null,
            Rol: { nombre },
          },
        }),
      ]);
      CommunityComment.findAll.mockResolvedValue([]);

      const result = await service.listPosts({});

      expect(result.posts[0].author.badge).toBe(badge);
    });

    test("author without a loaded role gets badge null", async () => {
      CommunityPost.count.mockResolvedValue(1);
      CommunityPost.findAll.mockResolvedValue([makePost()]);
      CommunityComment.findAll.mockResolvedValue([]);

      const result = await service.listPosts({});

      expect(result.posts[0].author.badge).toBeNull();
    });

    test("createComment response badge comes from req.user's role", async () => {
      CommunityPost.findByPk.mockResolvedValue(makePost({ usuario_id: 2 }));
      CommunityComment.create.mockResolvedValue(makeComment({ id: 5 }));

      const result = await service.createComment(
        1,
        makeUser({ id: 2, Rol: { nombre: "moderador" } }),
        "hi"
      );

      expect(result.author.badge).toBe("mod");
    });
  });

  // ---------- getPost ----------
  describe("getPost", () => {
    test("missing post -> 404", async () => {
      CommunityPost.findByPk.mockResolvedValue(null);
      await expect(service.getPost(99, null)).rejects.toMatchObject({
        statusCode: 404,
      });
    });

    test("hidden post -> 404 for anonymous viewer", async () => {
      CommunityPost.findByPk.mockResolvedValue(makePost({ status: "hidden" }));
      await expect(service.getPost(1, null)).rejects.toMatchObject({
        statusCode: 404,
        message: "Post not found",
      });
    });

    test("pending_review post -> 404 for anonymous viewer", async () => {
      CommunityPost.findByPk.mockResolvedValue(
        makePost({ status: "pending_review" })
      );
      await expect(service.getPost(1, null)).rejects.toMatchObject({
        statusCode: 404,
        message: "Post not found",
      });
    });

    test("hidden post -> 200 for the author", async () => {
      const post = makePost({ status: "hidden", usuario_id: 2 });
      CommunityPost.findByPk.mockResolvedValue(post);
      CommunityComment.findAll.mockResolvedValue([]);
      CommunityLike.findAll.mockResolvedValue([]);

      const result = await service.getPost(1, makeUser({ id: 2 }), "1.2.3.4");

      expect(result.id).toBe(1);
      expect(result.comments).toEqual([]);
    });

    test("hidden post -> 200 for a moderator", async () => {
      CommunityPost.findByPk.mockResolvedValue(makePost({ status: "hidden" }));
      CommunityComment.findAll.mockResolvedValue([]);
      CommunityLike.findAll.mockResolvedValue([]);
      Permiso.findAll.mockResolvedValue([{ nombre: "moderar_comunidad" }]);

      const result = await service.getPost(
        1,
        makeUser({ id: 3, rol_id: 4 }),
        "1.2.3.4"
      );

      expect(result.id).toBe(1);
    });

    test("hidden post -> 404 for a stranger", async () => {
      CommunityPost.findByPk.mockResolvedValue(makePost({ status: "hidden" }));
      Permiso.findAll.mockResolvedValue([]);

      await expect(
        service.getPost(1, makeUser({ id: 3, rol_id: 1 }), "1.2.3.4")
      ).rejects.toMatchObject({ statusCode: 404 });
    });

    test("pending_review post -> 404 for a stranger", async () => {
      CommunityPost.findByPk.mockResolvedValue(
        makePost({ status: "pending_review" })
      );
      Permiso.findAll.mockResolvedValue([]);

      await expect(
        service.getPost(1, makeUser({ id: 3, rol_id: 1 }), "1.2.3.4")
      ).rejects.toMatchObject({ statusCode: 404 });
    });

    test("Redis NX success increments view_count and reflects +1", async () => {
      CommunityPost.findByPk.mockResolvedValue(makePost({ view_count: 10 }));
      CommunityComment.findAll.mockResolvedValue([]);
      CommunityLike.findAll.mockResolvedValue([]);
      CommunityPost.increment.mockResolvedValue([]);
      mockRedisSet.mockResolvedValue("OK");

      const result = await service.getPost(1, null, "5.6.7.8");

      expect(mockRedisSet).toHaveBeenCalledWith(
        "community:viewed:post:1:5.6.7.8",
        "1",
        "EX",
        86400,
        "NX"
      );
      expect(CommunityPost.increment).toHaveBeenCalledWith("view_count", {
        where: { id: 1 },
      });
      expect(result.view_count).toBe(11);
    });

    test("Redis NX null (already viewed) does not increment", async () => {
      CommunityPost.findByPk.mockResolvedValue(makePost({ view_count: 10 }));
      CommunityComment.findAll.mockResolvedValue([]);
      CommunityLike.findAll.mockResolvedValue([]);
      mockRedisSet.mockResolvedValue(null);

      const result = await service.getPost(1, null, "5.6.7.8");

      expect(CommunityPost.increment).not.toHaveBeenCalled();
      expect(result.view_count).toBe(10);
    });

    test("DB increment failure releases the dedup key for retries", async () => {
      CommunityPost.findByPk.mockResolvedValue(makePost({ view_count: 10 }));
      CommunityComment.findAll.mockResolvedValue([]);
      CommunityLike.findAll.mockResolvedValue([]);
      CommunityPost.increment.mockRejectedValue(new Error("db down"));
      mockRedisSet.mockResolvedValue("OK");

      const result = await service.getPost(1, null, "5.6.7.8");

      expect(mockRedisDel).toHaveBeenCalledWith(
        "community:viewed:post:1:5.6.7.8"
      );
      expect(result.view_count).toBe(10);
    });

    test("Redis failure does not fail the request", async () => {
      CommunityPost.findByPk.mockResolvedValue(makePost({ view_count: 10 }));
      CommunityComment.findAll.mockResolvedValue([]);
      CommunityLike.findAll.mockResolvedValue([]);
      mockRedisSet.mockRejectedValue(new Error("redis down"));

      const result = await service.getPost(1, null, "5.6.7.8");

      expect(result.id).toBe(1);
      expect(result.view_count).toBe(10);
      expect(CommunityPost.increment).not.toHaveBeenCalled();
    });

    test("returns comments creado ASC with like_count and viewer_liked", async () => {
      CommunityPost.findByPk.mockResolvedValue(makePost());
      CommunityComment.findAll.mockResolvedValue([
        makeComment({ id: 5 }),
        makeComment({ id: 6 }),
      ]);
      CommunityLike.findAll
        .mockResolvedValueOnce([{ target_id: 1 }]) // post like lookup
        .mockResolvedValueOnce([{ target_id: 6 }]); // comment like lookup

      const result = await service.getPost(1, makeUser(), "5.6.7.8");

      expect(result.viewer_liked).toBe(true);
      expect(result.comments).toHaveLength(2);
      expect(result.comments[0].viewer_liked).toBe(false);
      expect(result.comments[1].viewer_liked).toBe(true);
    });

    test("detail includes batched save_count and viewer_saved fields", async () => {
      CommunityPost.findByPk.mockResolvedValue(makePost());
      CommunityComment.findAll.mockResolvedValue([]);
      CommunitySave.findAll.mockImplementation((query) => {
        if (query.group) {
          return Promise.resolve([{ post_id: 1, save_count: "6" }]);
        }
        return Promise.resolve([{ post_id: 1 }]);
      });

      const result = await service.getPost(1, makeUser(), "5.6.7.8");

      expect(CommunitySave.findAll).toHaveBeenCalledTimes(2);
      expect(result.save_count).toBe(6);
      expect(result.viewer_saved).toBe(true);
    });

    test("detail comment loading asks only for visible or hidden rows, never pending_review", async () => {
      CommunityPost.findByPk.mockResolvedValue(makePost());
      CommunityComment.findAll.mockResolvedValue([]);
      CommunityLike.findAll.mockResolvedValue([]);

      await service.getPost(1, null, "5.6.7.8");

      const commentQuery = CommunityComment.findAll.mock.calls[0][0];
      expect(commentQuery.where).toMatchObject({ post_id: 1 });
      expect(commentQuery.where.status[Op.in]).toEqual(["visible", "hidden"]);
    });

    test("comments come back as a nested tree; hidden leaves are pruned", async () => {
      CommunityPost.findByPk.mockResolvedValue(makePost());
      CommunityComment.findAll.mockResolvedValue([
        makeComment({ id: 5 }),
        makeComment({ id: 6, parent_id: 5 }),
        makeComment({ id: 8, status: "hidden" }),
        makeComment({ id: 9, status: "hidden" }),
        makeComment({ id: 10, parent_id: 9 }),
      ]);
      CommunityLike.findAll.mockResolvedValue([]);

      const result = await service.getPost(1, null, "5.6.7.8");

      expect(result.comments.map((c) => c.id)).toEqual([5, 9]);
      expect(result.comments[0].replies.map((c) => c.id)).toEqual([6]);
      expect(result.comments[1]).toMatchObject({
        status: "hidden",
        body: null,
        author: null,
      });
      expect(result.comments[1].replies.map((c) => c.id)).toEqual([10]);
    });

    test("top_comment ignores hidden comments", async () => {
      CommunityPost.findByPk.mockResolvedValue(makePost());
      CommunityComment.findAll.mockResolvedValue([
        makeComment({ id: 5, like_count: 1 }),
        makeComment({ id: 6, status: "hidden", like_count: 99 }),
      ]);
      CommunityLike.findAll.mockResolvedValue([]);

      const result = await service.getPost(1, null, "5.6.7.8");

      expect(result.top_comment.id).toBe(5);
    });

    test("post detail includes the poll shape", async () => {
      CommunityPost.findByPk.mockResolvedValue(makePost());
      CommunityComment.findAll.mockResolvedValue([]);
      CommunityPoll.findAll.mockResolvedValue([makePoll()]);

      const result = await service.getPost(1, null, "5.6.7.8");

      expect(result.poll).toMatchObject({
        id: 30,
        ends_at: new Date("2099-01-01T00:00:00Z"),
        expired: false,
        total_votes: null,
        viewer_vote: null,
      });
      expect(result.poll.options).toHaveLength(2);
    });
  });

  // ---------- createComment ----------
  describe("createComment", () => {
    test("notifies the post author when someone else comments", async () => {
      CommunityPost.findByPk.mockResolvedValue(
        makePost({ usuario_id: 9, title: "My post" })
      );
      CommunityComment.create.mockResolvedValue(
        makeComment({ id: 5, usuario_id: 2, body: "hi" })
      );
      NotificacionService.crear.mockResolvedValue({});

      const user = makeUser({ id: 2, nickname: "viewer" });
      const result = await service.createComment(1, user, "hi");

      expect(NotificacionService.crear).toHaveBeenCalledWith(
        9,
        "Nueva respuesta en tu post",
        'viewer comentó en "My post"',
        "comunidad_respuesta",
        {
          post_id: 1,
          comment_id: 5,
          actor_id: 2,
          actor_nickname: "viewer",
        },
        "/comunidad/1"
      );
      expect(result).toMatchObject({
        id: 5,
        post_id: 1,
        body: "hi",
        like_count: 0,
        viewer_liked: false,
      });
    });

    test("skips notification on self-comment", async () => {
      CommunityPost.findByPk.mockResolvedValue(makePost({ usuario_id: 2 }));
      CommunityComment.create.mockResolvedValue(makeComment({ usuario_id: 2 }));

      await service.createComment(1, makeUser({ id: 2 }), "hi");

      expect(NotificacionService.crear).not.toHaveBeenCalled();
    });

    test("notification failure still returns the comment", async () => {
      CommunityPost.findByPk.mockResolvedValue(makePost({ usuario_id: 9 }));
      CommunityComment.create.mockResolvedValue(makeComment({ id: 5 }));
      NotificacionService.crear.mockRejectedValue(new Error("db down"));

      const result = await service.createComment(1, makeUser({ id: 2 }), "hi");

      expect(result.id).toBe(5);
    });

    test("starts the comment scan without letting it block the create response", async () => {
      CommunityPost.findByPk.mockResolvedValue(makePost({ usuario_id: 2 }));
      CommunityComment.create.mockResolvedValue(makeComment({ id: 5 }));
      ScanService.scanCreatedComment.mockReturnValue(new Promise(() => {}));

      const result = await service.createComment(
        1,
        makeUser({ id: 2 }),
        "scan this comment"
      );

      expect(result.id).toBe(5);
      expect(ScanService.scanCreatedComment).toHaveBeenCalledWith(
        5,
        "scan this comment"
      );
    });

    test("missing or hidden post -> 404", async () => {
      CommunityPost.findByPk.mockResolvedValue(null);
      await expect(
        service.createComment(99, makeUser(), "hi")
      ).rejects.toMatchObject({ statusCode: 404 });
      expect(CommunityComment.create).not.toHaveBeenCalled();

      CommunityPost.findByPk.mockResolvedValue(makePost({ status: "hidden" }));
      await expect(
        service.createComment(1, makeUser(), "hi")
      ).rejects.toMatchObject({ statusCode: 404 });
    });

    test("reply stores parent_id and notifies the parent author", async () => {
      CommunityPost.findByPk.mockResolvedValue(
        makePost({ usuario_id: 9, title: "My post" })
      );
      CommunityComment.findByPk.mockResolvedValue(
        makeComment({ id: 4, usuario_id: 5 })
      );
      CommunityComment.create.mockResolvedValue(
        makeComment({ id: 5, usuario_id: 2, parent_id: 4 })
      );

      const result = await service.createComment(
        1,
        makeUser({ id: 2 }),
        "hi",
        4
      );

      expect(CommunityComment.create).toHaveBeenCalledWith(
        expect.objectContaining({ parent_id: 4 })
      );
      expect(result.parent_id).toBe(4);
      expect(result.replies).toEqual([]);
      // Two notifications: the post author and the parent comment author.
      expect(NotificacionService.crear).toHaveBeenCalledTimes(2);
      expect(NotificacionService.crear).toHaveBeenCalledWith(
        5,
        "Nueva respuesta a tu comentario",
        'viewer respondió a tu comentario en "My post"',
        "comunidad_respuesta",
        {
          post_id: 1,
          comment_id: 5,
          parent_comment_id: 4,
          actor_id: 2,
          actor_nickname: "viewer",
        },
        "/comunidad/1"
      );
    });

    test("reply to a reply is stored under the top-level comment", async () => {
      CommunityPost.findByPk.mockResolvedValue(
        makePost({ usuario_id: 9, title: "My post" })
      );
      CommunityComment.findByPk.mockResolvedValue(
        makeComment({ id: 6, usuario_id: 5, parent_id: 4 })
      );
      CommunityComment.create.mockResolvedValue(
        makeComment({ id: 7, usuario_id: 2, parent_id: 4 })
      );

      await service.createComment(1, makeUser({ id: 2 }), "hi", 6);

      expect(CommunityComment.create).toHaveBeenCalledWith(
        expect.objectContaining({ parent_id: 4 })
      );
      // The replied-to author (comment 6) is still the one notified.
      expect(NotificacionService.crear).toHaveBeenCalledWith(
        5,
        "Nueva respuesta a tu comentario",
        expect.any(String),
        "comunidad_respuesta",
        expect.objectContaining({ comment_id: 7, parent_comment_id: 6 }),
        "/comunidad/1"
      );
    });

    test("missing or hidden parent comment -> 404", async () => {
      CommunityPost.findByPk.mockResolvedValue(makePost());
      CommunityComment.findByPk.mockResolvedValue(null);
      await expect(
        service.createComment(1, makeUser(), "hi", 99)
      ).rejects.toMatchObject({
        statusCode: 404,
        message: "Comment not found",
      });

      CommunityComment.findByPk.mockResolvedValue(
        makeComment({ status: "hidden" })
      );
      await expect(
        service.createComment(1, makeUser(), "hi", 7)
      ).rejects.toMatchObject({ statusCode: 404 });
      expect(CommunityComment.create).not.toHaveBeenCalled();
    });

    test("parent on a different post -> 400", async () => {
      CommunityPost.findByPk.mockResolvedValue(makePost({ id: 1 }));
      CommunityComment.findByPk.mockResolvedValue(makeComment({ post_id: 2 }));

      await expect(
        service.createComment(1, makeUser(), "hi", 7)
      ).rejects.toMatchObject({ statusCode: 400 });
      expect(CommunityComment.create).not.toHaveBeenCalled();
    });

    test("parent author is the post author -> only one notification", async () => {
      CommunityPost.findByPk.mockResolvedValue(makePost({ usuario_id: 9 }));
      CommunityComment.findByPk.mockResolvedValue(
        makeComment({ id: 4, usuario_id: 9 })
      );
      CommunityComment.create.mockResolvedValue(
        makeComment({ id: 5, usuario_id: 2, parent_id: 4 })
      );

      await service.createComment(1, makeUser({ id: 2 }), "hi", 4);

      expect(NotificacionService.crear).toHaveBeenCalledTimes(1);
      expect(NotificacionService.crear).toHaveBeenCalledWith(
        9,
        "Nueva respuesta en tu post",
        'viewer comentó en "A great post"',
        "comunidad_respuesta",
        expect.objectContaining({ comment_id: 5 }),
        "/comunidad/1"
      );
    });

    test("self-reply skips the parent notification", async () => {
      CommunityPost.findByPk.mockResolvedValue(makePost({ usuario_id: 9 }));
      CommunityComment.findByPk.mockResolvedValue(
        makeComment({ id: 4, usuario_id: 2 })
      );
      CommunityComment.create.mockResolvedValue(
        makeComment({ id: 5, usuario_id: 2, parent_id: 4 })
      );

      await service.createComment(1, makeUser({ id: 2 }), "hi", 4);

      // Only the post-author notification fires; the parent author is the
      // replier, so no second notification goes out.
      expect(NotificacionService.crear).toHaveBeenCalledTimes(1);
      expect(NotificacionService.crear).toHaveBeenCalledWith(
        9,
        expect.any(String),
        expect.any(String),
        "comunidad_respuesta",
        expect.any(Object),
        "/comunidad/1"
      );
    });
  });

  // ---------- removePost ----------
  describe("removePost", () => {
    async function runRemove(postOverrides, userOverrides, permisos = []) {
      const post = makePost(postOverrides);
      CommunityPost.findByPk.mockResolvedValue(post);
      Permiso.findAll.mockResolvedValue(permisos);
      CommunityLike.findAll.mockResolvedValue([]);
      CommunityComment.findAll.mockResolvedValue([]);
      const user = makeUser(userOverrides);
      return { post, result: await service.removePost(post.id, user) };
    }

    test("owner can hide own post with reason deleted_by_author", async () => {
      const { post, result } = await runRemove(
        { usuario_id: 2 },
        { id: 2, rol_id: 1 }
      );

      expect(post.update).toHaveBeenCalledWith(
        expect.objectContaining({
          status: "hidden",
          hidden_by: 2,
          hidden_reason: "deleted_by_author",
          hidden_at: expect.any(Date),
        })
      );
      expect(post.destroy).not.toHaveBeenCalled();
      expect(result.status).toBe("hidden");
    });

    test("moderator can hide someone else's post", async () => {
      const { post } = await runRemove(
        { usuario_id: 9 },
        { id: 2, rol_id: 4 },
        [{ nombre: "moderar_comunidad" }]
      );

      expect(post.update).toHaveBeenCalledWith(
        expect.objectContaining({ hidden_reason: "removed_by_moderator" })
      );
    });

    test("stranger without permission -> 403, row untouched", async () => {
      const post = makePost({ usuario_id: 9 });
      CommunityPost.findByPk.mockResolvedValue(post);
      Permiso.findAll.mockResolvedValue([]);

      await expect(
        service.removePost(1, makeUser({ id: 2, rol_id: 1 }))
      ).rejects.toMatchObject({ statusCode: 403 });
      expect(post.update).not.toHaveBeenCalled();
      expect(post.destroy).not.toHaveBeenCalled();
    });

    test("missing or already hidden post -> 404", async () => {
      CommunityPost.findByPk.mockResolvedValue(null);
      await expect(service.removePost(99, makeUser())).rejects.toMatchObject({
        statusCode: 404,
      });

      CommunityPost.findByPk.mockResolvedValue(makePost({ status: "hidden" }));
      await expect(service.removePost(1, makeUser())).rejects.toMatchObject({
        statusCode: 404,
      });
    });
  });

  // ---------- removeComment ----------
  describe("removeComment", () => {
    test("owner hides own comment, row never destroyed", async () => {
      const comment = makeComment({ usuario_id: 2 });
      CommunityComment.findByPk.mockResolvedValue(comment);
      CommunityLike.findAll.mockResolvedValue([]);
      CommunityLike.count.mockResolvedValue(0);

      const result = await service.removeComment(7, makeUser({ id: 2 }));

      expect(comment.update).toHaveBeenCalledWith(
        expect.objectContaining({
          status: "hidden",
          hidden_reason: "deleted_by_author",
        })
      );
      expect(comment.destroy).not.toHaveBeenCalled();
      expect(result.status).toBe("hidden");
    });

    test("hiding a pinned comment clears its pin", async () => {
      const comment = makeComment({ usuario_id: 2, pinned: true });
      CommunityComment.findByPk.mockResolvedValue(comment);
      CommunityLike.findAll.mockResolvedValue([]);
      CommunityLike.count.mockResolvedValue(0);

      const result = await service.removeComment(7, makeUser({ id: 2 }));

      expect(comment.update).toHaveBeenCalledWith(
        expect.objectContaining({ status: "hidden", pinned: false })
      );
      expect(result.pinned).toBe(false);
    });
  });

  // ---------- setPinned ----------
  describe("setPinned", () => {
    test("missing post -> 404", async () => {
      CommunityPost.findByPk.mockResolvedValue(null);
      await expect(service.setPinned(99, true)).rejects.toMatchObject({
        statusCode: 404,
      });
    });

    test("updates pinned flag and returns DTO", async () => {
      const post = makePost();
      CommunityPost.findByPk.mockResolvedValue(post);
      CommunityLike.findAll.mockResolvedValue([]);
      CommunityComment.findAll.mockResolvedValue([]);

      const result = await service.setPinned(1, true);

      expect(post.update).toHaveBeenCalledWith({ pinned: true });
      expect(result.pinned).toBe(true);
    });
  });

  // ---------- buildCommentTree ----------
  describe("buildCommentTree", () => {
    function makeDTO(overrides = {}) {
      return {
        id: 1,
        post_id: 1,
        parent_id: null,
        body: "text",
        status: "visible",
        pinned: false,
        like_count: 0,
        viewer_liked: false,
        author: { id: 9, nickname: "author", avatar: null },
        creado: new Date("2026-09-28T11:00:00Z"),
        actualizado: new Date("2026-09-28T11:00:00Z"),
        edited_at: null,
        replies: [],
        ...overrides,
      };
    }

    test("flattens deeper replies onto their top-level ancestor", () => {
      const tree = service.buildCommentTree([
        makeDTO({ id: 1 }),
        makeDTO({ id: 2, parent_id: 1 }),
        makeDTO({ id: 3, parent_id: 2 }),
        makeDTO({ id: 4, parent_id: 3 }),
        makeDTO({ id: 5 }),
      ]);

      expect(tree.map((c) => c.id)).toEqual([1, 5]);
      expect(tree[0].replies.map((c) => c.id)).toEqual([2, 3, 4]);
      expect(tree[0].replies.every((c) => c.replies.length === 0)).toBe(true);
    });

    test("top level is pinned first then creado ASC; replies keep input order", () => {
      const tree = service.buildCommentTree([
        makeDTO({ id: 1, creado: new Date("2026-09-28T10:00:00Z") }),
        makeDTO({
          id: 2,
          creado: new Date("2026-09-28T11:00:00Z"),
          pinned: true,
        }),
        makeDTO({ id: 3, creado: new Date("2026-09-28T12:00:00Z") }),
        makeDTO({ id: 4, parent_id: 1 }),
        makeDTO({ id: 5, parent_id: 1 }),
      ]);

      expect(tree.map((c) => c.id)).toEqual([2, 1, 3]);
      expect(tree[1].replies.map((c) => c.id)).toEqual([4, 5]);
    });

    test("pinned hidden placeholder is not pinned or sorted first", () => {
      const tree = service.buildCommentTree([
        makeDTO({ id: 1 }),
        makeDTO({ id: 2, status: "hidden", pinned: true }),
        makeDTO({ id: 3, parent_id: 2 }),
      ]);

      expect(tree.map((c) => c.id)).toEqual([1, 2]);
      expect(tree[1]).toMatchObject({ status: "hidden", pinned: false });
    });

    test("hidden parent with a visible child becomes a placeholder", () => {
      const tree = service.buildCommentTree([
        makeDTO({ id: 1, status: "hidden", body: "gone", like_count: 9 }),
        makeDTO({ id: 2, parent_id: 1 }),
      ]);

      expect(tree).toHaveLength(1);
      expect(tree[0]).toMatchObject({
        id: 1,
        status: "hidden",
        body: null,
        author: null,
        like_count: 0,
        viewer_liked: false,
      });
      expect(tree[0].replies.map((c) => c.id)).toEqual([2]);
      expect(tree[0].replies[0].body).toBe("text");
    });

    test("hidden leaf comments are pruned", () => {
      const tree = service.buildCommentTree([
        makeDTO({ id: 1 }),
        makeDTO({ id: 2, status: "hidden" }),
      ]);

      expect(tree.map((c) => c.id)).toEqual([1]);
    });

    test("hidden chain with no visible descendant is pruned entirely", () => {
      const tree = service.buildCommentTree([
        makeDTO({ id: 1 }),
        makeDTO({ id: 2, status: "hidden" }),
        makeDTO({ id: 3, status: "hidden", parent_id: 2 }),
      ]);

      expect(tree.map((c) => c.id)).toEqual([1]);
    });

    test("hidden root with a visible deeper reply keeps only the visible reply", () => {
      const tree = service.buildCommentTree([
        makeDTO({ id: 1, status: "hidden" }),
        makeDTO({ id: 2, status: "hidden", parent_id: 1 }),
        makeDTO({ id: 3, parent_id: 2 }),
      ]);

      expect(tree).toHaveLength(1);
      expect(tree[0].status).toBe("hidden");
      expect(tree[0].body).toBeNull();
      expect(tree[0].replies.map((c) => c.id)).toEqual([3]);
    });

    test("comment whose parent is missing is treated as a root", () => {
      const tree = service.buildCommentTree([
        makeDTO({ id: 1 }),
        makeDTO({ id: 2, parent_id: 999 }),
      ]);

      expect(tree.map((c) => c.id)).toEqual([1, 2]);
    });
  });

  // ---------- updatePost ----------
  describe("updatePost", () => {
    test("author edits title/body and edited_at is set", async () => {
      const post = makePost({ usuario_id: 2 });
      CommunityPost.findByPk.mockResolvedValue(post);
      CommunityLike.findAll.mockResolvedValue([]);
      CommunityComment.findAll.mockResolvedValue([]);
      CommunitySave.findAll.mockImplementation((query) => {
        if (query.group) {
          return Promise.resolve([{ post_id: 1, save_count: 4 }]);
        }
        return Promise.resolve([{ post_id: 1 }]);
      });

      const result = await service.updatePost(1, makeUser({ id: 2 }), {
        title: "New title",
        body: "New body",
      });

      expect(post.update).toHaveBeenCalledWith({
        title: "New title",
        body: "New body",
        edited_at: expect.any(Date),
      });
      expect(result.title).toBe("New title");
      expect(result.save_count).toBe(4);
      expect(result.viewer_saved).toBe(true);
      expect(result.edited_at).toBeInstanceOf(Date);
    });

    test("partial update only touches the provided fields", async () => {
      const post = makePost({ usuario_id: 2 });
      CommunityPost.findByPk.mockResolvedValue(post);
      CommunityLike.findAll.mockResolvedValue([]);
      CommunityComment.findAll.mockResolvedValue([]);

      await service.updatePost(1, makeUser({ id: 2 }), { body: "New body" });

      expect(post.update).toHaveBeenCalledWith({
        body: "New body",
        edited_at: expect.any(Date),
      });
    });

    test("non-author -> 403, row untouched", async () => {
      const post = makePost({ usuario_id: 9 });
      CommunityPost.findByPk.mockResolvedValue(post);

      await expect(
        service.updatePost(1, makeUser({ id: 2 }), { body: "x" })
      ).rejects.toMatchObject({ statusCode: 403 });
      expect(post.update).not.toHaveBeenCalled();
    });

    test("missing or hidden post -> 404 even for the author", async () => {
      CommunityPost.findByPk.mockResolvedValue(null);
      await expect(
        service.updatePost(99, makeUser(), { body: "x" })
      ).rejects.toMatchObject({ statusCode: 404 });

      CommunityPost.findByPk.mockResolvedValue(makePost({ status: "hidden" }));
      await expect(
        service.updatePost(1, makeUser({ id: 9 }), { body: "x" })
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });

  // ---------- updateComment ----------
  describe("updateComment", () => {
    test("author edits body and edited_at is set", async () => {
      const comment = makeComment({ usuario_id: 2 });
      CommunityComment.findByPk.mockResolvedValue(comment);
      CommunityPost.findByPk.mockResolvedValue(makePost());
      CommunityLike.findAll.mockResolvedValue([{ target_id: 7 }]);
      CommunityLike.count.mockResolvedValue(3);

      const result = await service.updateComment(
        7,
        makeUser({ id: 2 }),
        "edited"
      );

      expect(comment.update).toHaveBeenCalledWith({
        body: "edited",
        edited_at: expect.any(Date),
      });
      expect(result).toMatchObject({
        id: 7,
        body: "edited",
        like_count: 3,
        viewer_liked: true,
        replies: [],
      });
      expect(result.edited_at).toBeInstanceOf(Date);
    });

    test("non-author -> 403, row untouched", async () => {
      const comment = makeComment({ usuario_id: 9 });
      CommunityComment.findByPk.mockResolvedValue(comment);
      CommunityPost.findByPk.mockResolvedValue(makePost());

      await expect(
        service.updateComment(7, makeUser({ id: 2 }), "edited")
      ).rejects.toMatchObject({ statusCode: 403 });
      expect(comment.update).not.toHaveBeenCalled();
    });

    test("missing, hidden, or on a hidden post -> 404", async () => {
      CommunityComment.findByPk.mockResolvedValue(null);
      await expect(
        service.updateComment(99, makeUser(), "x")
      ).rejects.toMatchObject({ statusCode: 404 });

      CommunityComment.findByPk.mockResolvedValue(
        makeComment({ status: "hidden" })
      );
      await expect(
        service.updateComment(7, makeUser(), "x")
      ).rejects.toMatchObject({ statusCode: 404 });

      CommunityComment.findByPk.mockResolvedValue(
        makeComment({ usuario_id: 2 })
      );
      CommunityPost.findByPk.mockResolvedValue(makePost({ status: "hidden" }));
      await expect(
        service.updateComment(7, makeUser({ id: 2 }), "x")
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });

  // ---------- setCommentPinned ----------
  describe("setCommentPinned", () => {
    function mockTransaction() {
      jest
        .spyOn(sequelize, "transaction")
        .mockImplementation(async (cb) => cb({}));
    }

    test("post author pins; previous pin is cleared in the same transaction", async () => {
      mockTransaction();
      const comment = makeComment({ usuario_id: 4 });
      CommunityComment.findByPk.mockResolvedValue(comment);
      CommunityPost.findByPk.mockResolvedValue(makePost({ usuario_id: 2 }));
      CommunityComment.update.mockResolvedValue([1]);
      CommunityLike.findAll.mockResolvedValue([]);
      CommunityLike.count.mockResolvedValue(0);

      const result = await service.setCommentPinned(
        7,
        true,
        makeUser({ id: 2 })
      );

      expect(CommunityComment.update).toHaveBeenCalledWith(
        { pinned: false },
        expect.objectContaining({
          where: { post_id: 1, pinned: true, id: { [Op.ne]: 7 } },
        })
      );
      expect(comment.update).toHaveBeenCalledWith(
        { pinned: true },
        expect.objectContaining({ transaction: {} })
      );
      expect(result.pinned).toBe(true);
    });

    test("re-pinning an already pinned comment keeps its pin", async () => {
      mockTransaction();
      const comment = makeComment({ pinned: true });
      CommunityComment.findByPk.mockResolvedValue(comment);
      CommunityPost.findByPk.mockResolvedValue(makePost({ usuario_id: 2 }));
      CommunityComment.update.mockResolvedValue([0]);
      CommunityLike.findAll.mockResolvedValue([]);
      CommunityLike.count.mockResolvedValue(0);

      const result = await service.setCommentPinned(
        7,
        true,
        makeUser({ id: 2 })
      );

      // The bulk unpin must never target the comment being pinned.
      const [, options] = CommunityComment.update.mock.calls[0];
      expect(options.where.id).toEqual({ [Op.ne]: comment.id });
      expect(result.pinned).toBe(true);
    });

    test("moderator with moderar_comunidad can pin", async () => {
      mockTransaction();
      const comment = makeComment();
      CommunityComment.findByPk.mockResolvedValue(comment);
      CommunityPost.findByPk.mockResolvedValue(makePost({ usuario_id: 9 }));
      Permiso.findAll.mockResolvedValue([{ nombre: "moderar_comunidad" }]);
      CommunityComment.update.mockResolvedValue([1]);
      CommunityLike.findAll.mockResolvedValue([]);
      CommunityLike.count.mockResolvedValue(0);

      const result = await service.setCommentPinned(
        7,
        true,
        makeUser({ id: 2, rol_id: 4 })
      );

      expect(comment.update).toHaveBeenCalledWith(
        { pinned: true },
        expect.anything()
      );
      expect(result.pinned).toBe(true);
    });

    test("other user -> 403", async () => {
      const comment = makeComment();
      CommunityComment.findByPk.mockResolvedValue(comment);
      CommunityPost.findByPk.mockResolvedValue(makePost({ usuario_id: 9 }));
      Permiso.findAll.mockResolvedValue([]);

      await expect(
        service.setCommentPinned(7, true, makeUser({ id: 2, rol_id: 1 }))
      ).rejects.toMatchObject({ statusCode: 403 });
      expect(comment.update).not.toHaveBeenCalled();
      expect(CommunityComment.update).not.toHaveBeenCalled();
    });

    test("reply comment -> 400 (top-level only)", async () => {
      const comment = makeComment({ parent_id: 5 });
      CommunityComment.findByPk.mockResolvedValue(comment);
      CommunityPost.findByPk.mockResolvedValue(makePost({ usuario_id: 2 }));

      await expect(
        service.setCommentPinned(7, true, makeUser({ id: 2 }))
      ).rejects.toMatchObject({ statusCode: 400 });
      expect(comment.update).not.toHaveBeenCalled();
    });

    test("unpin sets pinned=false without touching other comments", async () => {
      const comment = makeComment({ pinned: true });
      CommunityComment.findByPk.mockResolvedValue(comment);
      CommunityPost.findByPk.mockResolvedValue(makePost({ usuario_id: 2 }));
      CommunityLike.findAll.mockResolvedValue([]);
      CommunityLike.count.mockResolvedValue(0);

      const result = await service.setCommentPinned(
        7,
        false,
        makeUser({ id: 2 })
      );

      expect(comment.update).toHaveBeenCalledWith({ pinned: false });
      expect(CommunityComment.update).not.toHaveBeenCalled();
      expect(result.pinned).toBe(false);
    });

    test("missing, hidden, or on a hidden post -> 404", async () => {
      CommunityComment.findByPk.mockResolvedValue(null);
      await expect(
        service.setCommentPinned(99, true, makeUser())
      ).rejects.toMatchObject({ statusCode: 404 });

      CommunityComment.findByPk.mockResolvedValue(
        makeComment({ status: "hidden" })
      );
      await expect(
        service.setCommentPinned(7, true, makeUser())
      ).rejects.toMatchObject({ statusCode: 404 });

      CommunityComment.findByPk.mockResolvedValue(makeComment());
      CommunityPost.findByPk.mockResolvedValue(makePost({ status: "hidden" }));
      await expect(
        service.setCommentPinned(7, true, makeUser())
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });

  // ---------- error type sanity ----------
  test("AppError instances carry HTTP status codes", async () => {
    CommunityPost.findByPk.mockResolvedValue(null);
    try {
      await service.getPost(1, null);
      throw new Error("should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(AppError);
      expect(err.statusCode).toBe(404);
    }
  });

  describe("system post DTOs", () => {
    test("user posts report kind 'user' and a null product", async () => {
      CommunityPost.findAll.mockResolvedValue([makePost()]);
      CommunityComment.findAll.mockResolvedValue([]);

      const result = await service.listPosts({ viewerId: null });

      expect(result.posts[0].kind).toBe("user");
      expect(result.posts[0].product).toBeNull();
    });

    test("a redemption post serializes kind and its product", async () => {
      CommunityPost.findAll.mockResolvedValue([
        makePost({
          kind: "redemption",
          product: {
            id: 7,
            slug: "vip",
            nombre: "VIP",
            imagen_url: "https://img/vip.png",
            precio: 100,
            stock: 3,
            estado: "publicado",
          },
        }),
      ]);
      CommunityComment.findAll.mockResolvedValue([]);

      const result = await service.listPosts({ viewerId: null });

      expect(result.posts[0].kind).toBe("redemption");
      expect(result.posts[0].product).toEqual({
        id: 7,
        slug: "vip",
        name: "VIP",
        image: "https://img/vip.png",
        price: 100,
        stock: 3,
      });
    });

    test("an eliminated product serializes as null", async () => {
      CommunityPost.findAll.mockResolvedValue([
        makePost({
          kind: "redemption",
          product: {
            id: 7,
            slug: "vip",
            nombre: "VIP",
            imagen_url: "https://img/vip.png",
            precio: 100,
            stock: 3,
            estado: "eliminado",
          },
        }),
      ]);
      CommunityComment.findAll.mockResolvedValue([]);

      const result = await service.listPosts({ viewerId: null });

      expect(result.posts[0].product).toBeNull();
    });

    test("a restock post serializes with a null author", async () => {
      CommunityPost.findAll.mockResolvedValue([
        makePost({
          kind: "restock",
          usuario_id: null,
          author: null,
          title: null,
          body: "",
        }),
      ]);
      CommunityComment.findAll.mockResolvedValue([]);

      const result = await service.listPosts({ viewerId: null });

      expect(result.posts[0].kind).toBe("restock");
      expect(result.posts[0].author).toBeNull();
    });

    test("commenting on an authorless post sends no reply notification", async () => {
      CommunityPost.findByPk.mockResolvedValue(
        makePost({ usuario_id: null, author: null })
      );
      CommunityComment.create.mockResolvedValue(makeComment({ usuario_id: 2 }));

      await service.createComment(1, makeUser({ id: 2 }), "nice");

      expect(NotificacionService.crear).not.toHaveBeenCalled();
    });
  });
});
