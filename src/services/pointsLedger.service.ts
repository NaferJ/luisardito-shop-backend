import { Op } from "sequelize";
import { HistorialPunto } from "../models";
import { sequelize } from "../models/database";

const ROLLING_WEEK_MS = 7 * 24 * 60 * 60 * 1000;

interface EarnedPointsAggregateRow {
  usuario_id: number | string;
  points: number | string | null;
}

interface EarnedPointsByUser {
  usuario_id: number;
  points: number;
}

// The rolling week is strict: an entry exactly seven days old is outside the
// window. Both the type and the sign are checked because the ledger uses
// tipo="ganado" for earning movements and signed `puntos` amounts.
function rollingWeekCutoff(now: Date = new Date()): Date {
  return new Date(now.getTime() - ROLLING_WEEK_MS);
}

function positiveEarnedSinceWhere(cutoff: Date) {
  return {
    tipo: "ganado",
    puntos: { [Op.gt]: 0 },
    fecha: { [Op.gt]: cutoff },
  };
}

async function sumWeeklyEarnedPoints(
  userId: number,
  now: Date = new Date()
): Promise<number> {
  const total = await HistorialPunto.sum("puntos", {
    where: {
      usuario_id: userId,
      ...positiveEarnedSinceWhere(rollingWeekCutoff(now)),
    },
  });
  return Number(total ?? 0);
}

// One aggregate query for the weekly earner ranking. MySQL can return SUM()
// as a string depending on the driver/type conversion path, so callers receive
// normalized numbers.
async function findWeeklyEarnedPointsByUser(
  now: Date = new Date()
): Promise<EarnedPointsByUser[]> {
  const rows = await HistorialPunto.findAll({
    attributes: [
      "usuario_id",
      [sequelize.fn("SUM", sequelize.col("puntos")), "points"],
    ],
    where: positiveEarnedSinceWhere(rollingWeekCutoff(now)),
    group: ["usuario_id"],
    raw: true,
  });

  return (rows as unknown as EarnedPointsAggregateRow[]).map((row) => ({
    usuario_id: Number(row.usuario_id),
    points: Number(row.points ?? 0),
  }));
}

const PointsLedgerService = {
  rollingWeekCutoff,
  sumWeeklyEarnedPoints,
  findWeeklyEarnedPointsByUser,
};

export = PointsLedgerService;
