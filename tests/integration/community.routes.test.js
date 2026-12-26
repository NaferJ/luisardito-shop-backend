process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret";

const request = require("supertest");
const jwt = require("jsonwebtoken");
const { Op } = require("sequelize");

// View tracking must never hit a real Redis in tests.
jest.mock("../../src/config/redis.config", () => ({
  getRedisClient: jest.fn(() => ({ set: jest.fn().mockResolvedValue("OK") })),
}));

const app = require("../../app");
const {
  CommunityPost,
  CommunityComment,
  CommunityLike,
  CommunitySave,
  CommunityPoll,
  CommunityPollOption,
  CommunityPollVote,
  Usuario,
  Permiso,
} = require("../../src/models");
const { sequelize } = require("../../src/models/database");
const {
  createPostSchema,
  updatePostSchema,
  createCommentSchema,
  votePollSchema,
  updateCommentSchema,
  listPostsQuerySchema,
  savedPostsQuerySchema,
  newPostsCountQuerySchema,
  pinSchema,
} = require("../../src/schemas/community.schema");

function makePostRow(overrides = {}) {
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
    view_count: 0,
    like_count: 0,
    comment_count: 0,
    creado: new Date("2026-09-28T10:00:00Z"),
    actualizado: new Date("2026-09-28T10:00:00Z"),
    edited_at: null,
    author: { id: 9, nickname: "author", kick_data: null },
    ...overrides,
  };
}

function makePollOptionRow(overrides = {}) {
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

function makePollRow(overrides = {}) {
  return {
    id: 30,
    post_id: 1,
    ends_at: new Date("2099-01-01T00:00:00Z"),
    creado: new Date("2026-09-28T10:00:00Z"),
    actualizado: new Date("2026-09-28T10:00:00Z"),
    options: [
      makePollOptionRow(),
      makePollOptionRow({ id: 12, label: "No", position: 2 }),
    ],
    ...overrides,
  };
}

describe("community routes", () => {
  beforeEach(() => {
    jest
      .spyOn(sequelize, "transaction")
      .mockImplementation(async (cb) => cb({}));
    jest.spyOn(CommunityPoll, "findAll").mockResolvedValue([]);
    jest.spyOn(CommunityPollVote, "findAll").mockResolvedValue([]);
    jest.spyOn(CommunitySave, "findAll").mockResolvedValue([]);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe("GET /api/community/posts", () => {
    test("returns the feed without authentication", async () => {
      jest.spyOn(CommunityPost, "count").mockResolvedValue(1);
      jest.spyOn(CommunityPost, "findAll").mockResolvedValue([makePostRow()]);
      jest.spyOn(CommunityComment, "findAll").mockResolvedValue([]);

      const res = await request(app).get("/api/community/posts?sort=new");

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        total: 1,
        page: 1,
        limit: 20,
        pages: 1,
      });
      expect(res.body.posts).toHaveLength(1);
      expect(res.body.posts[0].author).toEqual({
        id: 9,
        nickname: "author",
        avatar: null,
        badge: null,
      });
      expect(res.body.posts[0].viewer_liked).toBe(false);
      expect(res.body.posts[0].viewer_saved).toBe(false);
      expect(res.body.posts[0].save_count).toBe(0);
      expect(res.body.posts[0].top_comment).toBeNull();
      expect(res.body.posts[0].poll).toBeNull();
      expect(res.body.posts[0].kind).toBe("user");
      expect(res.body.posts[0].product).toBeNull();
    });

    test("guest feed includes a poll without revealing vote counts", async () => {
      jest.spyOn(CommunityPost, "count").mockResolvedValue(1);
      jest.spyOn(CommunityPost, "findAll").mockResolvedValue([makePostRow()]);
      jest.spyOn(CommunityComment, "findAll").mockResolvedValue([]);
      CommunityPoll.findAll.mockResolvedValue([makePollRow()]);
      CommunityPollVote.findAll.mockImplementation((query) => {
        if (query.group) {
          return Promise.resolve([{ option_id: 11, votes: 8 }]);
        }
        return Promise.resolve([]);
      });

      const res = await request(app).get("/api/community/posts");

      expect(res.status).toBe(200);
      expect(res.body.posts[0].poll).toMatchObject({
        id: 30,
        expired: false,
        total_votes: null,
        viewer_vote: null,
      });
      expect(res.body.posts[0].poll.options).toEqual([
        expect.objectContaining({ id: 11, label: "Yes", votes: null }),
        expect.objectContaining({ id: 12, label: "No", votes: null }),
      ]);
    });

    test("author badge is derived from the author's role", async () => {
      jest.spyOn(CommunityPost, "count").mockResolvedValue(1);
      jest.spyOn(CommunityPost, "findAll").mockResolvedValue([
        makePostRow({
          author: {
            id: 9,
            nickname: "author",
            kick_data: null,
            Rol: { nombre: "streamer" },
          },
        }),
      ]);
      jest.spyOn(CommunityComment, "findAll").mockResolvedValue([]);

      const res = await request(app).get("/api/community/posts");

      expect(res.status).toBe(200);
      expect(res.body.posts[0].author.badge).toBe("creator");
    });

    test("invalid sort -> 400", async () => {
      const res = await request(app).get("/api/community/posts?sort=bogus");
      expect(res.status).toBe(400);
    });
  });

  describe("GET /api/community/posts/new-count", () => {
    test("valid since returns the count of newer visible posts", async () => {
      const countSpy = jest.spyOn(CommunityPost, "count").mockResolvedValue(3);

      const res = await request(app).get(
        "/api/community/posts/new-count?since=2026-12-01T00:00:00Z"
      );

      // 200 proves the route was not swallowed by /posts/:id (which would
      // reject the non-numeric "new-count" param with 400).
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ count: 3 });
      expect(countSpy).toHaveBeenCalledWith({
        where: {
          status: "visible",
          creado: { [Op.gt]: new Date("2026-12-01T00:00:00Z") },
        },
      });
    });

    test("missing since -> 400", async () => {
      const res = await request(app).get("/api/community/posts/new-count");
      expect(res.status).toBe(400);
    });

    test("non-date since -> 400", async () => {
      const res = await request(app).get(
        "/api/community/posts/new-count?since=not-a-date"
      );
      expect(res.status).toBe(400);
    });
  });

  describe("GET /api/community/posts/search", () => {
    test("valid q returns the paginated feed envelope", async () => {
      const countSpy = jest.spyOn(CommunityPost, "count").mockResolvedValue(0);
      jest.spyOn(CommunityPost, "findAll").mockResolvedValue([]);

      const res = await request(app).get(
        "/api/community/posts/search?q=kick"
      );

      // 200 proves "search" was not swallowed by /posts/:id (which would
      // reject the non-numeric param with 400).
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        posts: [],
        total: 0,
        page: 1,
        limit: 20,
      });
      const where = countSpy.mock.calls[0][0].where;
      expect(where.status).toBe("visible");
      expect(where[Op.or]).toHaveLength(2);
    });

    test("LIKE metacharacters are escaped in the pattern", async () => {
      const countSpy = jest.spyOn(CommunityPost, "count").mockResolvedValue(0);
      jest.spyOn(CommunityPost, "findAll").mockResolvedValue([]);

      await request(app).get("/api/community/posts/search?q=100%25sure");

      const where = countSpy.mock.calls[0][0].where;
      const bs = String.fromCharCode(92);
      expect(where[Op.or][0].title[Op.like]).toBe(`%100${bs}%sure%`);
    });

    test("missing q -> 400", async () => {
      const res = await request(app).get("/api/community/posts/search");
      expect(res.status).toBe(400);
    });

    test("one-character q -> 400", async () => {
      const res = await request(app).get("/api/community/posts/search?q=k");
      expect(res.status).toBe(400);
    });
  });

  describe("GET /api/community/posts/:id", () => {
    test("missing post -> 404", async () => {
      jest.spyOn(CommunityPost, "findByPk").mockResolvedValue(null);

      const res = await request(app).get("/api/community/posts/999");

      expect(res.status).toBe(404);
      expect(res.body.error).toBe("Post not found");
    });

    test("hidden post -> 404 for anonymous viewer", async () => {
      jest
        .spyOn(CommunityPost, "findByPk")
        .mockResolvedValue(makePostRow({ status: "hidden" }));

      const res = await request(app).get("/api/community/posts/1");

      expect(res.status).toBe(404);
    });

    test("non-numeric id -> 400", async () => {
      const res = await request(app).get("/api/community/posts/abc");
      expect(res.status).toBe(400);
    });

    test("detail includes an expired poll with results visible to a guest", async () => {
      jest.spyOn(CommunityPost, "findByPk").mockResolvedValue(makePostRow());
      jest.spyOn(CommunityPost, "increment").mockResolvedValue([]);
      jest.spyOn(CommunityComment, "findAll").mockResolvedValue([]);
      CommunityPoll.findAll.mockResolvedValue([
        makePollRow({ ends_at: new Date("2020-01-01T00:00:00Z") }),
      ]);
      CommunityPollVote.findAll.mockImplementation((query) => {
        if (query.group) {
          return Promise.resolve([
            { option_id: 11, votes: 4 },
            { option_id: 12, votes: 2 },
          ]);
        }
        return Promise.resolve([]);
      });

      const res = await request(app).get("/api/community/posts/1");

      expect(res.status).toBe(200);
      expect(res.body.poll).toMatchObject({
        id: 30,
        expired: true,
        total_votes: 6,
        viewer_vote: null,
      });
      expect(res.body.poll.options).toEqual([
        expect.objectContaining({ id: 11, votes: 4 }),
        expect.objectContaining({ id: 12, votes: 2 }),
      ]);
    });
  });

  describe("auth enforcement", () => {
    test("POST /api/community/posts without token -> 401 TOKEN_MISSING", async () => {
      const res = await request(app)
        .post("/api/community/posts")
        .send({ title: "hello", body: "world" });
      expect(res.status).toBe(401);
      expect(res.body.code).toBe("TOKEN_MISSING");
    });

    test("POST /api/community/posts/:id/comments without token -> 401", async () => {
      const res = await request(app)
        .post("/api/community/posts/1/comments")
        .send({ body: "hi" });
      expect(res.status).toBe(401);
      expect(res.body.code).toBe("TOKEN_MISSING");
    });

    test("POST /api/community/posts/:id/poll/vote without token -> 401", async () => {
      const res = await request(app)
        .post("/api/community/posts/1/poll/vote")
        .send({ option_id: 11 });
      expect(res.status).toBe(401);
      expect(res.body.code).toBe("TOKEN_MISSING");
    });

    test("POST /api/community/posts/:id/like without token -> 401", async () => {
      const res = await request(app).post("/api/community/posts/1/like");
      expect(res.status).toBe(401);
      expect(res.body.code).toBe("TOKEN_MISSING");
    });

    test("POST /api/community/posts/:id/save without token -> 401", async () => {
      const res = await request(app).post("/api/community/posts/1/save");
      expect(res.status).toBe(401);
      expect(res.body.code).toBe("TOKEN_MISSING");
    });

    test("GET /api/community/saved without token -> 401", async () => {
      const res = await request(app).get("/api/community/saved");
      expect(res.status).toBe(401);
      expect(res.body.code).toBe("TOKEN_MISSING");
    });

    test("POST /api/community/comments/:id/like without token -> 401", async () => {
      const res = await request(app).post("/api/community/comments/1/like");
      expect(res.status).toBe(401);
      expect(res.body.code).toBe("TOKEN_MISSING");
    });

    test("DELETE /api/community/posts/:id without token -> 401", async () => {
      const res = await request(app).delete("/api/community/posts/1");
      expect(res.status).toBe(401);
      expect(res.body.code).toBe("TOKEN_MISSING");
    });

    test("DELETE /api/community/comments/:id without token -> 401", async () => {
      const res = await request(app).delete("/api/community/comments/1");
      expect(res.status).toBe(401);
      expect(res.body.code).toBe("TOKEN_MISSING");
    });

    test("PATCH /api/community/posts/:id/pin without token -> 401 TOKEN_MISSING", async () => {
      const res = await request(app)
        .patch("/api/community/posts/1/pin")
        .send({ pinned: true });
      expect(res.status).toBe(401);
      expect(res.body.code).toBe("TOKEN_MISSING");
    });

    test("PATCH /api/community/posts/:id without token -> 401", async () => {
      const res = await request(app)
        .patch("/api/community/posts/1")
        .send({ body: "edited" });
      expect(res.status).toBe(401);
      expect(res.body.code).toBe("TOKEN_MISSING");
    });

    test("PATCH /api/community/comments/:id without token -> 401", async () => {
      const res = await request(app)
        .patch("/api/community/comments/1")
        .send({ body: "edited" });
      expect(res.status).toBe(401);
      expect(res.body.code).toBe("TOKEN_MISSING");
    });

    test("PATCH /api/community/comments/:id/pin without token -> 401", async () => {
      const res = await request(app)
        .patch("/api/community/comments/1/pin")
        .send({ pinned: true });
      expect(res.status).toBe(401);
      expect(res.body.code).toBe("TOKEN_MISSING");
    });
  });

  describe("authenticated requests with invalid payloads", () => {
    function authToken(userId = 2) {
      return jwt.sign({ userId }, process.env.JWT_SECRET);
    }

    test("POST /api/community/posts with invalid body -> 400", async () => {
      jest
        .spyOn(Usuario, "findByPk")
        .mockResolvedValue({ id: 2, nickname: "u", rol_id: 1 });

      const res = await request(app)
        .post("/api/community/posts")
        .set("Authorization", `Bearer ${authToken()}`)
        .send({ title: "x" });

      expect(res.status).toBe(400);
    });

    test("POST /api/community/posts without a title -> 201 with title null", async () => {
      // Distinct user id: the strict communityPostLimiter buckets per user.
      jest
        .spyOn(Usuario, "findByPk")
        .mockResolvedValue({ id: 3, nickname: "u", rol_id: 1 });
      jest.spyOn(CommunityPost, "create").mockResolvedValue({ id: 1 });
      jest
        .spyOn(CommunityPost, "findByPk")
        .mockResolvedValue(makePostRow({ title: null }));
      jest.spyOn(CommunityComment, "findAll").mockResolvedValue([]);
      jest.spyOn(CommunityLike, "findAll").mockResolvedValue([]);

      const res = await request(app)
        .post("/api/community/posts")
        .set("Authorization", `Bearer ${authToken(3)}`)
        .send({ body: "hello feed" });

      expect(res.status).toBe(201);
      expect(res.body.title).toBeNull();
      expect(CommunityPost.create).toHaveBeenCalledWith(
        expect.objectContaining({ title: null, body: "hello feed" })
      );
    });

    test("POST /api/community/posts with a too-short title -> 400", async () => {
      jest
        .spyOn(Usuario, "findByPk")
        .mockResolvedValue({ id: 5, nickname: "u", rol_id: 1 });

      const res = await request(app)
        .post("/api/community/posts")
        .set("Authorization", `Bearer ${authToken(5)}`)
        .send({ title: "ab", body: "hello feed" });

      expect(res.status).toBe(400);
    });

    test("PATCH /api/community/posts/:id with no fields -> 400", async () => {
      // Distinct user id so the strict communityPostLimiter bucket is separate.
      jest
        .spyOn(Usuario, "findByPk")
        .mockResolvedValue({ id: 7, nickname: "u", rol_id: 1 });

      const res = await request(app)
        .patch("/api/community/posts/1")
        .set("Authorization", `Bearer ${authToken(7)}`)
        .send({});

      expect(res.status).toBe(400);
    });

    test("PATCH /api/community/comments/:id with invalid body -> 400", async () => {
      jest
        .spyOn(Usuario, "findByPk")
        .mockResolvedValue({ id: 2, nickname: "u", rol_id: 1 });

      const res = await request(app)
        .patch("/api/community/comments/1")
        .set("Authorization", `Bearer ${authToken()}`)
        .send({});

      expect(res.status).toBe(400);
    });

    test("PATCH /api/community/comments/:id/pin with non-boolean pinned -> 400", async () => {
      jest
        .spyOn(Usuario, "findByPk")
        .mockResolvedValue({ id: 2, nickname: "u", rol_id: 1 });

      const res = await request(app)
        .patch("/api/community/comments/1/pin")
        .set("Authorization", `Bearer ${authToken()}`)
        .send({ pinned: "yes" });

      expect(res.status).toBe(400);
    });

    test("PATCH pin without fijar_comunidad -> 403 PERMISSION_DENIED", async () => {
      // authRequired succeeds, then permiso() runs before body validation.
      jest
        .spyOn(Usuario, "findByPk")
        .mockResolvedValue({ id: 2, nickname: "u", rol_id: 1 });
      jest.spyOn(Permiso, "findAll").mockResolvedValue([]);

      const res = await request(app)
        .patch("/api/community/posts/1/pin")
        .set("Authorization", `Bearer ${authToken()}`)
        .send({ pinned: "yes" });

      // User lacks fijar_comunidad -> 403 (permiso middleware runs first).
      expect(res.status).toBe(403);
      expect(res.body.code).toBe("PERMISSION_DENIED");
    });
  });

  describe("saved post endpoints", () => {
    function saveAuthToken(userId) {
      return jwt.sign({ userId }, process.env.JWT_SECRET);
    }

    function mockSaveAuthUser(userId) {
      jest.spyOn(Usuario, "findByPk").mockResolvedValue({
        id: userId,
        nickname: "saver",
        rol_id: 1,
      });
    }

    test("POST /api/community/posts/:id/save toggles a save on", async () => {
      mockSaveAuthUser(70);
      jest.spyOn(CommunityPost, "findByPk").mockResolvedValue(makePostRow());
      jest.spyOn(CommunitySave, "destroy").mockResolvedValue(0);
      jest.spyOn(CommunitySave, "create").mockResolvedValue({});
      jest.spyOn(CommunitySave, "count").mockResolvedValue(6);

      const res = await request(app)
        .post("/api/community/posts/1/save")
        .set("Authorization", `Bearer ${saveAuthToken(70)}`);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ saved: true, save_count: 6 });
      expect(CommunitySave.create).toHaveBeenCalledWith({
        post_id: 1,
        usuario_id: 70,
      });
    });

    test("POST /api/community/posts/:id/save on a hidden post -> 404", async () => {
      mockSaveAuthUser(71);
      jest
        .spyOn(CommunityPost, "findByPk")
        .mockResolvedValue(makePostRow({ status: "hidden" }));
      const destroySpy = jest.spyOn(CommunitySave, "destroy");

      const res = await request(app)
        .post("/api/community/posts/1/save")
        .set("Authorization", `Bearer ${saveAuthToken(71)}`);

      expect(res.status).toBe(404);
      expect(destroySpy).not.toHaveBeenCalled();
    });

    test("GET /api/community/saved returns the viewer's saved posts newest save first", async () => {
      mockSaveAuthUser(72);
      jest.spyOn(CommunitySave, "count").mockResolvedValue(2);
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
      jest
        .spyOn(CommunityPost, "findAll")
        .mockResolvedValue([makePostRow({ id: 1 }), makePostRow({ id: 2 })]);
      jest.spyOn(CommunityComment, "findAll").mockResolvedValue([]);
      jest.spyOn(CommunityLike, "findAll").mockResolvedValue([]);

      const res = await request(app)
        .get("/api/community/saved?page=1&limit=2")
        .set("Authorization", `Bearer ${saveAuthToken(72)}`);

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        total: 2,
        page: 1,
        limit: 2,
        pages: 1,
      });
      expect(res.body.posts.map((post) => post.id)).toEqual([2, 1]);
      expect(res.body.posts.map((post) => post.viewer_saved)).toEqual([
        true,
        true,
      ]);
      expect(res.body.posts.map((post) => post.save_count)).toEqual([8, 5]);
    });

    test("GET /api/community/saved rejects invalid pagination", async () => {
      mockSaveAuthUser(73);

      const res = await request(app)
        .get("/api/community/saved?page=0")
        .set("Authorization", `Bearer ${saveAuthToken(73)}`);

      expect(res.status).toBe(400);
    });
  });

  describe("poll endpoints", () => {
    function pollAuthToken(userId) {
      return jwt.sign({ userId }, process.env.JWT_SECRET);
    }

    function mockPollAuthUser() {
      jest.spyOn(Usuario, "findByPk").mockImplementation(async (id) => ({
        id: Number(id),
        nickname: "voter",
        rol_id: 1,
      }));
    }

    function mockVisiblePollPost(poll = makePollRow()) {
      jest.spyOn(CommunityPost, "findByPk").mockResolvedValue(makePostRow());
      jest.spyOn(CommunityComment, "findAll").mockResolvedValue([]);
      jest.spyOn(CommunityLike, "findAll").mockResolvedValue([]);
      CommunityPoll.findAll.mockResolvedValue([poll]);
    }

    test("POST /api/community/posts creates a poll post and returns its poll", async () => {
      mockPollAuthUser();
      jest.spyOn(CommunityPost, "create").mockResolvedValue({ id: 1 });
      jest.spyOn(CommunityPoll, "create").mockResolvedValue({ id: 30 });
      jest.spyOn(CommunityPollOption, "bulkCreate").mockResolvedValue([]);
      mockVisiblePollPost();

      const res = await request(app)
        .post("/api/community/posts")
        .set("Authorization", `Bearer ${pollAuthToken(51)}`)
        .send({
          body: "Which reward should restock first?",
          poll: {
            options: [" Emotes ", "Sound effects"],
            duration_hours: 48,
          },
        });

      expect(res.status).toBe(201);
      expect(sequelize.transaction).toHaveBeenCalledTimes(1);
      expect(CommunityPoll.create).toHaveBeenCalledWith(
        expect.objectContaining({
          post_id: 1,
          ends_at: expect.any(Date),
        }),
        { transaction: {} }
      );
      expect(CommunityPollOption.bulkCreate).toHaveBeenCalledWith(
        [
          { poll_id: 30, label: "Emotes", position: 1 },
          { poll_id: 30, label: "Sound effects", position: 2 },
        ],
        { transaction: {} }
      );
      expect(res.body.poll).toMatchObject({
        id: 30,
        expired: false,
        total_votes: null,
        viewer_vote: null,
      });
    });

    test("POST /api/community/posts rejects invalid poll definitions", async () => {
      mockPollAuthUser();
      const createSpy = jest.spyOn(CommunityPost, "create");
      const cases = [
        {
          userId: 52,
          poll: { options: ["Only one"], duration_hours: 24 },
          message: "at least 2",
        },
        {
          userId: 53,
          poll: {
            options: ["One", "Two", "Three", "Four", "Five"],
            duration_hours: 24,
          },
          message: "at most 4",
        },
        {
          userId: 54,
          poll: { options: ["Same", " Same "], duration_hours: 24 },
          message: "duplicates",
        },
        {
          userId: 55,
          poll: { options: ["Yes", "No"], duration_hours: 0 },
          message: "at least 1",
        },
        {
          userId: 56,
          poll: { options: ["Yes", "No"], duration_hours: 169 },
          message: "at most 168",
        },
      ];

      for (const testCase of cases) {
        const res = await request(app)
          .post("/api/community/posts")
          .set("Authorization", `Bearer ${pollAuthToken(testCase.userId)}`)
          .send({ body: "Poll question", poll: testCase.poll });

        expect(res.status).toBe(400);
        expect(res.body.error).toContain(testCase.message);
      }
      expect(createSpy).not.toHaveBeenCalled();
    });

    test("POST /api/community/posts/:id/poll/vote records a vote and reveals results", async () => {
      mockPollAuthUser();
      mockVisiblePollPost();
      jest.spyOn(CommunityPollVote, "findOne").mockResolvedValue(null);
      jest.spyOn(CommunityPollVote, "create").mockResolvedValue({ id: 99 });
      CommunityPollVote.findAll.mockImplementation((query) => {
        if (query.group) {
          return Promise.resolve([{ option_id: 11, votes: 1 }]);
        }
        return Promise.resolve([{ poll_id: 30, option_id: 11 }]);
      });

      const res = await request(app)
        .post("/api/community/posts/1/poll/vote")
        .set("Authorization", `Bearer ${pollAuthToken(60)}`)
        .send({ option_id: 11 });

      expect(res.status).toBe(200);
      expect(CommunityPollVote.create).toHaveBeenCalledWith({
        poll_id: 30,
        option_id: 11,
        usuario_id: 60,
      });
      expect(res.body.poll).toMatchObject({
        id: 30,
        total_votes: 1,
        viewer_vote: 11,
      });
      expect(res.body.poll.options).toEqual([
        expect.objectContaining({ id: 11, votes: 1 }),
        expect.objectContaining({ id: 12, votes: 0 }),
      ]);
    });

    test("POST vote rejects a second vote with 409", async () => {
      mockPollAuthUser();
      mockVisiblePollPost();
      jest.spyOn(CommunityPollVote, "findOne").mockResolvedValue({
        poll_id: 30,
        option_id: 12,
        usuario_id: 61,
      });
      const createSpy = jest.spyOn(CommunityPollVote, "create");

      const res = await request(app)
        .post("/api/community/posts/1/poll/vote")
        .set("Authorization", `Bearer ${pollAuthToken(61)}`)
        .send({ option_id: 11 });

      expect(res.status).toBe(409);
      expect(res.body.error).toBe("User has already voted in this poll");
      expect(createSpy).not.toHaveBeenCalled();
    });

    test("POST vote rejects an expired poll with 409", async () => {
      mockPollAuthUser();
      mockVisiblePollPost(
        makePollRow({ ends_at: new Date("2020-01-01T00:00:00Z") })
      );
      const createSpy = jest.spyOn(CommunityPollVote, "create");

      const res = await request(app)
        .post("/api/community/posts/1/poll/vote")
        .set("Authorization", `Bearer ${pollAuthToken(62)}`)
        .send({ option_id: 11 });

      expect(res.status).toBe(409);
      expect(res.body.error).toBe("Poll has expired");
      expect(createSpy).not.toHaveBeenCalled();
    });

    test("POST vote rejects an option outside the poll with 400", async () => {
      mockPollAuthUser();
      mockVisiblePollPost();
      const createSpy = jest.spyOn(CommunityPollVote, "create");

      const res = await request(app)
        .post("/api/community/posts/1/poll/vote")
        .set("Authorization", `Bearer ${pollAuthToken(63)}`)
        .send({ option_id: 99 });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe("Option does not belong to this poll");
      expect(createSpy).not.toHaveBeenCalled();
    });

    test("POST vote on a post without a poll -> 404", async () => {
      mockPollAuthUser();
      jest.spyOn(CommunityPost, "findByPk").mockResolvedValue(makePostRow());
      CommunityPoll.findAll.mockResolvedValue([]);

      const res = await request(app)
        .post("/api/community/posts/1/poll/vote")
        .set("Authorization", `Bearer ${pollAuthToken(64)}`)
        .send({ option_id: 11 });

      expect(res.status).toBe(404);
      expect(res.body.error).toBe("Poll not found");
    });

    test("POST vote with invalid option_id -> 400 before hitting the service", async () => {
      mockPollAuthUser();
      const postLookup = jest.spyOn(CommunityPost, "findByPk");

      const res = await request(app)
        .post("/api/community/posts/1/poll/vote")
        .set("Authorization", `Bearer ${pollAuthToken(65)}`)
        .send({ option_id: "not-a-number" });

      expect(res.status).toBe(400);
      expect(postLookup).not.toHaveBeenCalled();
    });
  });

  describe("zod schemas", () => {
    test("createPostSchema rejects empty body and oversized title", () => {
      expect(createPostSchema.safeParse({}).success).toBe(false);
      expect(
        createPostSchema.safeParse({ title: "ab", body: "x" }).success
      ).toBe(false);
      expect(
        createPostSchema.safeParse({ title: "ok title", body: "x" }).success
      ).toBe(true);
      // Title is optional; the body alone makes a valid post.
      expect(createPostSchema.safeParse({ body: "x" }).success).toBe(true);
    });

    test("createPostSchema strips client-supplied system post fields", () => {
      const parsed = createPostSchema.safeParse({
        body: "hello",
        kind: "restock",
        product_id: 7,
        canje_id: 42,
      });
      expect(parsed.success).toBe(true);
      expect(parsed.data).not.toHaveProperty("kind");
      expect(parsed.data).not.toHaveProperty("product_id");
      expect(parsed.data).not.toHaveProperty("canje_id");
    });

    test("createPostSchema validates and normalizes poll definitions", () => {
      const valid = createPostSchema.safeParse({
        body: "Question",
        poll: { options: [" Yes ", "No"], duration_hours: 24 },
      });
      expect(valid.success).toBe(true);
      expect(valid.data.poll.options).toEqual(["Yes", "No"]);
      for (const boundaryPoll of [
        { options: ["A", "B"], duration_hours: 1 },
        { options: ["A", "B", "C", "D"], duration_hours: 168 },
      ]) {
        expect(
          createPostSchema.safeParse({ body: "Question", poll: boundaryPoll })
            .success
        ).toBe(true);
      }

      const invalidPolls = [
        { options: ["Yes"], duration_hours: 24 },
        { options: ["A", "B", "C", "D", "E"], duration_hours: 24 },
        { options: ["Same", " Same "], duration_hours: 24 },
        { options: ["", "No"], duration_hours: 24 },
        { options: ["Yes", "No"], duration_hours: 0 },
        { options: ["Yes", "No"], duration_hours: 169 },
        { options: ["Yes", "No"], duration_hours: 1.5 },
      ];
      for (const poll of invalidPolls) {
        expect(
          createPostSchema.safeParse({ body: "Question", poll }).success
        ).toBe(false);
      }
    });

    test("createPostSchema enforces the poll option label length cap", () => {
      const atCap = createPostSchema.safeParse({
        body: "Question",
        poll: { options: ["x".repeat(100), "No"], duration_hours: 24 },
      });
      const overCap = createPostSchema.safeParse({
        body: "Question",
        poll: { options: ["x".repeat(101), "No"], duration_hours: 24 },
      });

      expect(atCap.success).toBe(true);
      expect(overCap.success).toBe(false);
    });

    test("votePollSchema requires a positive integer option_id", () => {
      expect(votePollSchema.safeParse({ option_id: 1 }).success).toBe(true);
      expect(votePollSchema.safeParse({}).success).toBe(false);
      expect(votePollSchema.safeParse({ option_id: 0 }).success).toBe(false);
      expect(votePollSchema.safeParse({ option_id: 1.5 }).success).toBe(false);
      expect(votePollSchema.safeParse({ option_id: "1" }).success).toBe(false);
    });

    test("pinSchema requires a boolean", () => {
      expect(pinSchema.safeParse({}).success).toBe(false);
      expect(pinSchema.safeParse({ pinned: "yes" }).success).toBe(false);
      expect(pinSchema.safeParse({ pinned: true }).success).toBe(true);
    });

    test("updatePostSchema requires at least one editable field", () => {
      expect(updatePostSchema.safeParse({}).success).toBe(false);
      expect(updatePostSchema.safeParse({ title: "ab" }).success).toBe(false);
      expect(updatePostSchema.safeParse({ title: "ok title" }).success).toBe(
        true
      );
      expect(updatePostSchema.safeParse({ body: "x" }).success).toBe(true);
    });

    test("updateCommentSchema enforces the comment body rule", () => {
      expect(updateCommentSchema.safeParse({}).success).toBe(false);
      expect(updateCommentSchema.safeParse({ body: "" }).success).toBe(false);
      expect(updateCommentSchema.safeParse({ body: "ok" }).success).toBe(true);
    });

    test("createCommentSchema accepts an optional positive parent_id", () => {
      expect(createCommentSchema.safeParse({ body: "hi" }).success).toBe(true);
      expect(
        createCommentSchema.safeParse({ body: "hi", parent_id: 3 }).success
      ).toBe(true);
      expect(
        createCommentSchema.safeParse({ body: "hi", parent_id: null }).success
      ).toBe(true);
      expect(
        createCommentSchema.safeParse({ body: "hi", parent_id: -1 }).success
      ).toBe(false);
      expect(
        createCommentSchema.safeParse({ body: "hi", parent_id: "x" }).success
      ).toBe(false);
    });

    test("newPostsCountQuerySchema requires a parseable since date", () => {
      expect(
        newPostsCountQuerySchema.safeParse({ since: "2026-12-01T00:00:00Z" })
          .success
      ).toBe(true);
      expect(newPostsCountQuerySchema.safeParse({}).success).toBe(false);
      expect(
        newPostsCountQuerySchema.safeParse({ since: "not-a-date" }).success
      ).toBe(false);
    });

    test("listPostsQuerySchema coerces page/limit and caps sort values", () => {
      const ok = listPostsQuerySchema.safeParse({
        sort: "hot",
        page: "2",
        limit: "10",
      });
      expect(ok.success).toBe(true);
      expect(ok.data).toEqual({ sort: "hot", page: 2, limit: 10 });
      expect(listPostsQuerySchema.safeParse({ sort: "bogus" }).success).toBe(
        false
      );
      expect(listPostsQuerySchema.safeParse({ limit: "51" }).success).toBe(
        false
      );
    });

    test("savedPostsQuerySchema uses the feed pagination rules", () => {
      const ok = savedPostsQuerySchema.safeParse({ page: "2", limit: "10" });
      expect(ok.success).toBe(true);
      expect(ok.data).toEqual({ page: 2, limit: 10 });
      expect(savedPostsQuerySchema.safeParse({ page: "0" }).success).toBe(
        false
      );
      expect(savedPostsQuerySchema.safeParse({ limit: "51" }).success).toBe(
        false
      );
    });
  });
});
