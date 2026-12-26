process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret";

jest.mock("../../src/services/leaderboard.service", () => ({
  getLeaderboard: jest.fn(),
  getWeeklyEarnedPoints: jest.fn(),
  getUserPositionHistory: jest.fn(),
  getLeaderboardStats: jest.fn(),
  createSnapshot: jest.fn(),
  cleanOldSnapshots: jest.fn(),
}));

const request = require("supertest");
const jwt = require("jsonwebtoken");

const app = require("../../app");
const { Usuario } = require("../../src/models");
const leaderboardService = require("../../src/services/leaderboard.service");

describe("GET /api/leaderboard/me", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test("requires authentication", async () => {
    const res = await request(app).get("/api/leaderboard/me");

    expect(res.status).toBe(401);
    expect(res.body.code).toBe("TOKEN_MISSING");
    expect(leaderboardService.getLeaderboard).not.toHaveBeenCalled();
    expect(leaderboardService.getWeeklyEarnedPoints).not.toHaveBeenCalled();
  });

  test("returns balance and rank with points_this_week for the authenticated viewer", async () => {
    jest.spyOn(Usuario, "findByPk").mockResolvedValue({
      id: 1,
      nickname: "alice",
      rol_id: 1,
    });
    leaderboardService.getLeaderboard.mockResolvedValue({
      user_position: {
        usuario_id: 1,
        nickname: "alice",
        puntos: 240,
        position: 2,
      },
    });
    leaderboardService.getWeeklyEarnedPoints.mockResolvedValue(75);

    const token = jwt.sign({ userId: 1 }, process.env.JWT_SECRET);
    const res = await request(app)
      .get("/api/leaderboard/me")
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(leaderboardService.getLeaderboard).toHaveBeenCalledWith({
      limit: 1,
      offset: 0,
      userId: 1,
    });
    expect(leaderboardService.getWeeklyEarnedPoints).toHaveBeenCalledWith(1);
    expect(res.body).toEqual({
      success: true,
      data: {
        usuario_id: 1,
        nickname: "alice",
        puntos: 240,
        position: 2,
        points_this_week: 75,
      },
    });
  });

  test("can return zero weekly points for an empty ledger window", async () => {
    jest.spyOn(Usuario, "findByPk").mockResolvedValue({
      id: 1,
      nickname: "alice",
      rol_id: 1,
    });
    leaderboardService.getLeaderboard.mockResolvedValue({
      user_position: {
        usuario_id: 1,
        nickname: "alice",
        puntos: 240,
        position: 2,
      },
    });
    leaderboardService.getWeeklyEarnedPoints.mockResolvedValue(0);

    const token = jwt.sign({ userId: 1 }, process.env.JWT_SECRET);
    const res = await request(app)
      .get("/api/leaderboard/me")
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data.points_this_week).toBe(0);
  });
});
