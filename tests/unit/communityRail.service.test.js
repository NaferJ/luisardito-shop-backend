jest.mock("../../src/models", () => ({
  Canje: {
    findAll: jest.fn(),
  },
  Producto: {},
  Usuario: {
    findAll: jest.fn(),
  },
}));

jest.mock("../../src/services/pointsLedger.service", () => ({
  findWeeklyEarnedPointsByUser: jest.fn(),
}));

const { Op } = require("sequelize");
const { Canje, Usuario } = require("../../src/models");
const PointsLedgerService = require("../../src/services/pointsLedger.service");
const service = require("../../src/services/communityRail.service");

function makeUser(overrides = {}) {
  return {
    id: 1,
    nickname: "alice",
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

describe("communityRail.service", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe("listRecentRedemptions", () => {
    test("queries only completed redemptions, newest first, with the default limit", async () => {
      Canje.findAll.mockResolvedValue([makeRedemption()]);

      const result = await service.listRecentRedemptions();

      expect(Canje.findAll).toHaveBeenCalledTimes(1);
      const query = Canje.findAll.mock.calls[0][0];
      expect(query.where).toEqual({ estado: "entregado" });
      expect(query.order).toEqual([
        ["fecha", "DESC"],
        ["id", "DESC"],
      ]);
      expect(query.limit).toBe(5);
      expect(result).toEqual([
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
          created_at: new Date("2026-01-14T10:30:00.000Z"),
        },
      ]);
    });

    test("passes a custom bounded limit to one batched query", async () => {
      Canje.findAll.mockResolvedValue([]);

      await service.listRecentRedemptions(12);

      expect(Canje.findAll).toHaveBeenCalledTimes(1);
      expect(Canje.findAll.mock.calls[0][0].limit).toBe(12);
    });

    test("defensively omits non-completed rows from the public DTOs", async () => {
      Canje.findAll.mockResolvedValue([
        makeRedemption({ id: 100, estado: "entregado" }),
        makeRedemption({ id: 101, estado: "pendiente" }),
        makeRedemption({ id: 102, estado: "cancelado" }),
        makeRedemption({ id: 103, estado: "devuelto" }),
      ]);

      const result = await service.listRecentRedemptions();

      expect(result.map((row) => row.id)).toEqual([100]);
    });

    test("falls back to the current product price only for legacy rows", async () => {
      Canje.findAll.mockResolvedValue([
        makeRedemption({ precio_al_canje: null }),
      ]);

      const result = await service.listRecentRedemptions();

      expect(result[0].cost_points).toBe(500);
    });

    test("anonymizes missing users and soft-deleted or missing products", async () => {
      Canje.findAll.mockResolvedValue([
        makeRedemption({
          Usuario: null,
          Producto: makeProduct({ estado: "eliminado" }),
          precio_al_canje: null,
        }),
        makeRedemption({
          id: 101,
          Usuario: null,
          Producto: null,
          precio_al_canje: null,
        }),
      ]);

      const result = await service.listRecentRedemptions();

      expect(result[0].user).toBeNull();
      expect(result[0].product).toBeNull();
      // Legacy-cost fallback may still use the soft-deleted product row
      // internally, even though that product is anonymized in the DTO.
      expect(result[0].cost_points).toBe(500);
      expect(result[1].user).toBeNull();
      expect(result[1].product).toBeNull();
      expect(result[1].cost_points).toBeNull();
    });
  });

  describe("listWeeklyTopEarners", () => {
    test("orders by weekly points descending and fetches users in one batch", async () => {
      PointsLedgerService.findWeeklyEarnedPointsByUser.mockResolvedValue([
        { usuario_id: 1, points: 50 },
        { usuario_id: 2, points: 100 },
      ]);
      Usuario.findAll.mockResolvedValue([
        makeUser({ id: 1, nickname: "alice" }),
        makeUser({ id: 2, nickname: "bob" }),
      ]);

      const result = await service.listWeeklyTopEarners();

      expect(Usuario.findAll).toHaveBeenCalledTimes(1);
      expect(Usuario.findAll.mock.calls[0][0].where.id[Op.in]).toEqual([1, 2]);
      expect(result).toEqual([
        {
          position: 1,
          user: {
            id: 2,
            nickname: "bob",
            avatar: "https://img/alice.png",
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
    });

    test("breaks ties by oldest account first, then user id", async () => {
      const sameDate = new Date("2025-01-01T00:00:00.000Z");
      PointsLedgerService.findWeeklyEarnedPointsByUser.mockResolvedValue([
        { usuario_id: 1, points: 100 },
        { usuario_id: 2, points: 100 },
        { usuario_id: 3, points: 100 },
      ]);
      Usuario.findAll.mockResolvedValue([
        makeUser({
          id: 1,
          nickname: "newest",
          creado: new Date("2025-02-01T00:00:00.000Z"),
        }),
        makeUser({ id: 2, nickname: "tie-id-two", creado: sameDate }),
        makeUser({ id: 3, nickname: "tie-id-three", creado: sameDate }),
      ]);

      const result = await service.listWeeklyTopEarners();

      // ids 2 and 3 are older than id 1; because their creado timestamps are
      // equal, id 2 comes before id 3. Positions remain ordinal like the main
      // leaderboard rather than sharing a rank.
      expect(result.map((row) => row.user.id)).toEqual([2, 3, 1]);
      expect(result.map((row) => row.position)).toEqual([1, 2, 3]);
    });

    test("applies the requested limit after ordering", async () => {
      PointsLedgerService.findWeeklyEarnedPointsByUser.mockResolvedValue([
        { usuario_id: 1, points: 10 },
        { usuario_id: 2, points: 30 },
        { usuario_id: 3, points: 20 },
      ]);
      Usuario.findAll.mockResolvedValue([
        makeUser({ id: 1 }),
        makeUser({ id: 2 }),
        makeUser({ id: 3 }),
      ]);

      const result = await service.listWeeklyTopEarners(2);

      expect(result).toHaveLength(2);
      expect(result.map((row) => row.user.id)).toEqual([2, 3]);
    });

    test("defensively ignores non-positive aggregate rows", async () => {
      PointsLedgerService.findWeeklyEarnedPointsByUser.mockResolvedValue([
        { usuario_id: 1, points: 30 },
        { usuario_id: 2, points: 0 },
        { usuario_id: 3, points: -10 },
      ]);
      Usuario.findAll.mockResolvedValue([makeUser({ id: 1 })]);

      const result = await service.listWeeklyTopEarners();

      expect(Usuario.findAll.mock.calls[0][0].where.id[Op.in]).toEqual([1]);
      expect(result.map((row) => row.user.id)).toEqual([1]);
    });

    test("returns an empty list without querying users when the weekly ledger is empty", async () => {
      PointsLedgerService.findWeeklyEarnedPointsByUser.mockResolvedValue([]);

      const result = await service.listWeeklyTopEarners();

      expect(result).toEqual([]);
      expect(Usuario.findAll).not.toHaveBeenCalled();
    });

    test("skips aggregate rows whose user no longer exists", async () => {
      PointsLedgerService.findWeeklyEarnedPointsByUser.mockResolvedValue([
        { usuario_id: 1, points: 30 },
        { usuario_id: 99, points: 100 },
      ]);
      Usuario.findAll.mockResolvedValue([makeUser({ id: 1 })]);

      const result = await service.listWeeklyTopEarners();

      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({
        position: 1,
        points: 30,
        user: { id: 1 },
      });
    });
  });
});
