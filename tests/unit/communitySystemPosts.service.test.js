jest.mock("../../src/models", () => ({
  Canje: {
    findByPk: jest.fn(),
  },
  CommunityPost: {
    findOne: jest.fn(),
    create: jest.fn(),
  },
}));

jest.mock("../../src/utils/logger", () => ({
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
}));

const { Canje, CommunityPost } = require("../../src/models");
const logger = require("../../src/utils/logger");
const service = require("../../src/services/communitySystemPosts.service");
const { Op } = require("sequelize");

function makeCanje(overrides = {}) {
  return {
    id: 42,
    usuario_id: 10,
    producto_id: 7,
    estado: "entregado",
    ...overrides,
  };
}

function makePost(overrides = {}) {
  return {
    id: 5,
    kind: "redemption",
    canje_id: 42,
    status: "visible",
    update: jest.fn(async function (values) {
      Object.assign(this, values);
    }),
    ...overrides,
  };
}

describe("communitySystemPosts.service", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe("publishRedemption", () => {
    test("creates one redemption post for a delivered canje", async () => {
      Canje.findByPk.mockResolvedValue(makeCanje());
      CommunityPost.findOne.mockResolvedValue(null);

      await service.publishRedemption(42);

      expect(CommunityPost.create).toHaveBeenCalledTimes(1);
      expect(CommunityPost.create).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "redemption",
          usuario_id: 10,
          product_id: 7,
          canje_id: 42,
          body: "",
          status: "visible",
        })
      );
    });

    test("re-publishing reuses a system-hidden post by canje_id (re-shows it)", async () => {
      const existing = makePost({
        status: "hidden",
        hidden_reason: "system_reversal",
      });
      Canje.findByPk.mockResolvedValue(makeCanje());
      CommunityPost.findOne.mockResolvedValue(existing);

      await service.publishRedemption(42);

      expect(CommunityPost.create).not.toHaveBeenCalled();
      expect(existing.update).toHaveBeenCalledWith(
        expect.objectContaining({
          status: "visible",
          hidden_by: null,
          hidden_at: null,
          hidden_reason: null,
        })
      );
    });

    test("a post hidden by a moderator stays hidden on re-delivery", async () => {
      const existing = makePost({
        status: "hidden",
        hidden_reason: "moderation",
      });
      Canje.findByPk.mockResolvedValue(makeCanje());
      CommunityPost.findOne.mockResolvedValue(existing);

      await service.publishRedemption(42);

      expect(CommunityPost.create).not.toHaveBeenCalled();
      expect(existing.update).not.toHaveBeenCalled();
    });

    test("a pending_review post is not flipped to visible", async () => {
      const existing = makePost({
        status: "pending_review",
        hidden_reason: null,
      });
      Canje.findByPk.mockResolvedValue(makeCanje());
      CommunityPost.findOne.mockResolvedValue(existing);

      await service.publishRedemption(42);

      expect(CommunityPost.create).not.toHaveBeenCalled();
      expect(existing.update).not.toHaveBeenCalled();
    });

    test("already-visible post is left untouched", async () => {
      const existing = makePost({ status: "visible" });
      Canje.findByPk.mockResolvedValue(makeCanje());
      CommunityPost.findOne.mockResolvedValue(existing);

      await service.publishRedemption(42);

      expect(CommunityPost.create).not.toHaveBeenCalled();
      expect(existing.update).not.toHaveBeenCalled();
    });

    test("missing canje logs a warning and creates nothing", async () => {
      Canje.findByPk.mockResolvedValue(null);

      await service.publishRedemption(999);

      expect(CommunityPost.create).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledTimes(1);
    });

    test("a throwing create is logged and swallowed", async () => {
      Canje.findByPk.mockResolvedValue(makeCanje());
      CommunityPost.findOne.mockResolvedValue(null);
      CommunityPost.create.mockRejectedValue(new Error("db down"));

      await expect(service.publishRedemption(42)).resolves.toBeUndefined();
      expect(logger.error).toHaveBeenCalledTimes(1);
    });
  });

  describe("hideRedemption", () => {
    test("hides the canje's redemption post when it exists", async () => {
      const existing = makePost({ status: "visible" });
      CommunityPost.findOne.mockResolvedValue(existing);

      await service.hideRedemption(42);

      expect(CommunityPost.findOne).toHaveBeenCalledWith({
        where: { canje_id: 42 },
      });
      expect(existing.update).toHaveBeenCalledWith(
        expect.objectContaining({ status: "hidden" })
      );
    });

    test("no post exists -> no-op", async () => {
      CommunityPost.findOne.mockResolvedValue(null);

      await service.hideRedemption(42);

      expect(logger.error).not.toHaveBeenCalled();
    });

    test("already-hidden post is left alone", async () => {
      const existing = makePost({ status: "hidden" });
      CommunityPost.findOne.mockResolvedValue(existing);

      await service.hideRedemption(42);

      expect(existing.update).not.toHaveBeenCalled();
    });
  });

  describe("publishRestock", () => {
    test("creates an authorless restock post", async () => {
      CommunityPost.findOne.mockResolvedValue(null);

      await service.publishRestock(7);

      expect(CommunityPost.create).toHaveBeenCalledTimes(1);
      expect(CommunityPost.create).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "restock",
          usuario_id: null,
          product_id: 7,
          body: "",
          status: "visible",
        })
      );
    });

    test("dedupe: a restock post inside 24h blocks a second one", async () => {
      CommunityPost.findOne.mockResolvedValue(
        makePost({ kind: "restock", canje_id: null, status: "visible" })
      );

      await service.publishRestock(7);

      expect(CommunityPost.create).not.toHaveBeenCalled();
      const where = CommunityPost.findOne.mock.calls[0][0].where;
      expect(where.kind).toBe("restock");
      expect(where.product_id).toBe(7);
      expect(where.creado[Op.gt]).toBeInstanceOf(Date);
    });

    test("a throwing create is logged and swallowed", async () => {
      CommunityPost.findOne.mockResolvedValue(null);
      CommunityPost.create.mockRejectedValue(new Error("db down"));

      await expect(service.publishRestock(7)).resolves.toBeUndefined();
      expect(logger.error).toHaveBeenCalledTimes(1);
    });
  });
});
