jest.mock("../../src/models", () => ({
  HistorialPunto: {
    sum: jest.fn(),
    findAll: jest.fn(),
  },
}));

const { Op } = require("sequelize");
const { HistorialPunto } = require("../../src/models");
const service = require("../../src/services/pointsLedger.service");

const FIXED_NOW = new Date("2026-01-15T12:00:00.000Z");
const EXPECTED_CUTOFF = new Date("2026-01-08T12:00:00.000Z");

describe("pointsLedger.service", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(FIXED_NOW);
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe("sumWeeklyEarnedPoints", () => {
    test("sums only positive ganado entries strictly inside the rolling 7-day window", async () => {
      HistorialPunto.sum.mockResolvedValue(125);

      const result = await service.sumWeeklyEarnedPoints(7);

      expect(result).toBe(125);
      expect(HistorialPunto.sum).toHaveBeenCalledTimes(1);
      const [column, options] = HistorialPunto.sum.mock.calls[0];
      expect(column).toBe("puntos");
      expect(options.where.usuario_id).toBe(7);
      expect(options.where.tipo).toBe("ganado");
      expect(options.where.puntos[Op.gt]).toBe(0);
      // Op.gt (not gte) excludes a ledger row exactly seven days old.
      expect(options.where.fecha[Op.gt]).toEqual(EXPECTED_CUTOFF);
      expect(options.where.fecha[Op.gt].getTime()).toBe(
        FIXED_NOW.getTime() - 7 * 24 * 60 * 60 * 1000
      );
    });

    test("returns 0 for an empty ledger window", async () => {
      HistorialPunto.sum.mockResolvedValue(null);

      const result = await service.sumWeeklyEarnedPoints(7);

      expect(result).toBe(0);
    });

    test("normalizes numeric strings returned by SQL SUM", async () => {
      HistorialPunto.sum.mockResolvedValue("87");

      await expect(service.sumWeeklyEarnedPoints(7)).resolves.toBe(87);
    });
  });

  describe("findWeeklyEarnedPointsByUser", () => {
    test("aggregates per user with the same positive-only strict weekly filter", async () => {
      HistorialPunto.findAll.mockResolvedValue([
        { usuario_id: "3", points: "140" },
        { usuario_id: 8, points: 75 },
      ]);

      const result = await service.findWeeklyEarnedPointsByUser();

      expect(HistorialPunto.findAll).toHaveBeenCalledTimes(1);
      const options = HistorialPunto.findAll.mock.calls[0][0];
      expect(options.group).toEqual(["usuario_id"]);
      expect(options.raw).toBe(true);
      expect(options.where.tipo).toBe("ganado");
      expect(options.where.puntos[Op.gt]).toBe(0);
      expect(options.where.fecha[Op.gt]).toEqual(EXPECTED_CUTOFF);
      expect(result).toEqual([
        { usuario_id: 3, points: 140 },
        { usuario_id: 8, points: 75 },
      ]);
    });

    test("returns an empty list when no positive entries exist", async () => {
      HistorialPunto.findAll.mockResolvedValue([]);

      await expect(service.findWeeklyEarnedPointsByUser()).resolves.toEqual([]);
    });
  });
});
