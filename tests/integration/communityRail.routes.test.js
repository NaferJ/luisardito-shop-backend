process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret";

const request = require("supertest");
const { Op } = require("sequelize");

const app = require("../../app");
const { Canje, Usuario } = require("../../src/models");
const PointsLedgerService = require("../../src/services/pointsLedger.service");

function makeUser(overrides = {}) {
  return {
    id: 1,
    nickname: "alice",
    email: "alice@example.test",
    password_hash: "private-hash",
    kick_data: { avatar_url: "https://img/alice.png" },
    creado: new Date("2025-01-01T00:00:00.000Z"),
    ...overrides,
  };
}

function makeProduct(overrides = {}) {
  return {
    id: 10,
    nombre: "VIP badge",
    imagen_url: "https://img/product.png",
    precio: 500,
    estado: "publicado",
    descripcion: "private product operational notes",
    stock: 3,
    ...overrides,
  };
}

function makeRedemption(overrides = {}) {
  return {
    id: 100,
    usuario_id: 1,
    producto_id: 10,
    precio_al_canje: 450,
    estado: "entregado",
    fecha: new Date("2026-01-14T10:30:00.000Z"),
    Usuario: makeUser(),
    Producto: makeProduct(),
    ...overrides,
  };
}

describe("community rail routes", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe("GET /api/community/recent-redemptions", () => {
    test("returns recent completed redemptions publicly with only display-safe fields", async () => {
      jest.spyOn(Canje, "findAll").mockResolvedValue([makeRedemption()]);

      const res = await request(app).get("/api/community/recent-redemptions");

      expect(res.status).toBe(200);
      expect(res.body).toEqual([
        {
          id: 100,
          user: {
            id: 1,
            nickname: "alice",
            avatar: "https://img/alice.png",
          },
          product: {
            id: 10,
            name: "VIP badge",
            image: "https://img/product.png",
          },
          cost_points: 450,
          created_at: "2026-01-14T10:30:00.000Z",
        },
      ]);
      expect(res.body[0].user.email).toBeUndefined();
      expect(res.body[0].user.password_hash).toBeUndefined();
      expect(res.body[0].product.descripcion).toBeUndefined();
      expect(res.body[0].product.stock).toBeUndefined();
    });

    test("queries entregado rows newest first and applies the custom limit", async () => {
      const findAllSpy = jest.spyOn(Canje, "findAll").mockResolvedValue([]);

      const res = await request(app).get(
        "/api/community/recent-redemptions?limit=7"
      );

      expect(res.status).toBe(200);
      expect(res.body).toEqual([]);
      const query = findAllSpy.mock.calls[0][0];
      expect(query.where).toEqual({ estado: "entregado" });
      expect(query.order).toEqual([
        ["fecha", "DESC"],
        ["id", "DESC"],
      ]);
      expect(query.limit).toBe(7);
    });

    test("accepts the maximum limit of 20", async () => {
      const findAllSpy = jest.spyOn(Canje, "findAll").mockResolvedValue([]);

      const res = await request(app).get(
        "/api/community/recent-redemptions?limit=20"
      );

      expect(res.status).toBe(200);
      expect(findAllSpy.mock.calls[0][0].limit).toBe(20);
    });

    test.each(["0", "21", "abc", "1.5"])(
      "rejects invalid limit=%s with 400",
      async (limit) => {
        const findAllSpy = jest.spyOn(Canje, "findAll").mockResolvedValue([]);

        const res = await request(app).get(
          `/api/community/recent-redemptions?limit=${limit}`
        );

        expect(res.status).toBe(400);
        expect(findAllSpy).not.toHaveBeenCalled();
      }
    );

    test("anonymizes rows with a missing user or deleted product", async () => {
      jest.spyOn(Canje, "findAll").mockResolvedValue([
        makeRedemption({
          Usuario: null,
          Producto: makeProduct({ estado: "eliminado" }),
        }),
        makeRedemption({ id: 101, Usuario: null, Producto: null }),
      ]);

      const res = await request(app).get("/api/community/recent-redemptions");

      expect(res.status).toBe(200);
      expect(res.body[0].user).toBeNull();
      expect(res.body[0].product).toBeNull();
      expect(res.body[1].user).toBeNull();
      expect(res.body[1].product).toBeNull();
    });
  });

  describe("GET /api/community/weekly-top-earners", () => {
    test("returns ranked earners publicly in weekly-points order", async () => {
      jest
        .spyOn(PointsLedgerService, "findWeeklyEarnedPointsByUser")
        .mockResolvedValue([
          { usuario_id: 1, points: 50 },
          { usuario_id: 2, points: 100 },
        ]);
      const userFindAllSpy = jest.spyOn(Usuario, "findAll").mockResolvedValue([
        makeUser({ id: 1, nickname: "alice" }),
        makeUser({
          id: 2,
          nickname: "bob",
          kick_data: { avatar_url: "https://img/bob.png" },
        }),
      ]);

      const res = await request(app).get("/api/community/weekly-top-earners");

      expect(res.status).toBe(200);
      expect(res.body).toEqual([
        {
          position: 1,
          user: {
            id: 2,
            nickname: "bob",
            avatar: "https://img/bob.png",
          },
          points: 100,
        },
        {
          position: 2,
          user: {
            id: 1,
            nickname: "alice",
            avatar: "https://img/alice.png",
          },
          points: 50,
        },
      ]);
      expect(userFindAllSpy).toHaveBeenCalledTimes(1);
      expect(userFindAllSpy.mock.calls[0][0].where.id[Op.in]).toEqual([1, 2]);
    });

    test("applies the custom limit after ranking", async () => {
      jest
        .spyOn(PointsLedgerService, "findWeeklyEarnedPointsByUser")
        .mockResolvedValue([
          { usuario_id: 1, points: 10 },
          { usuario_id: 2, points: 30 },
          { usuario_id: 3, points: 20 },
        ]);
      jest
        .spyOn(Usuario, "findAll")
        .mockResolvedValue([
          makeUser({ id: 1 }),
          makeUser({ id: 2 }),
          makeUser({ id: 3 }),
        ]);

      const res = await request(app).get(
        "/api/community/weekly-top-earners?limit=2"
      );

      expect(res.status).toBe(200);
      expect(res.body.map((row) => row.user.id)).toEqual([2, 3]);
      expect(res.body.map((row) => row.position)).toEqual([1, 2]);
    });

    test.each(["0", "21", "abc", "1.5"])(
      "rejects invalid limit=%s with 400",
      async (limit) => {
        const ledgerSpy = jest
          .spyOn(PointsLedgerService, "findWeeklyEarnedPointsByUser")
          .mockResolvedValue([]);

        const res = await request(app).get(
          `/api/community/weekly-top-earners?limit=${limit}`
        );

        expect(res.status).toBe(400);
        expect(ledgerSpy).not.toHaveBeenCalled();
      }
    );

    test("returns an empty array for an empty weekly ledger", async () => {
      jest
        .spyOn(PointsLedgerService, "findWeeklyEarnedPointsByUser")
        .mockResolvedValue([]);
      const userFindAllSpy = jest.spyOn(Usuario, "findAll");

      const res = await request(app).get("/api/community/weekly-top-earners");

      expect(res.status).toBe(200);
      expect(res.body).toEqual([]);
      expect(userFindAllSpy).not.toHaveBeenCalled();
    });
  });
});
