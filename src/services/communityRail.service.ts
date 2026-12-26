import { Op } from "sequelize";
import { Canje, Producto, Usuario } from "../models";
import PointsLedgerService from "./pointsLedger.service";
import type {
  CommunityRailProductDTO,
  CommunityRailUserDTO,
  CommunityRecentRedemptionDTO,
  CommunityWeeklyTopEarnerDTO,
} from "../types/communityRail.types";

const DEFAULT_RAIL_LIMIT = 5;
const MAX_RAIL_LIMIT = 20;

type CanjeWithAssociations = Canje & {
  Usuario?: Usuario | null;
  Producto?: Producto | null;
};

function normalizeLimit(
  limit: number = DEFAULT_RAIL_LIMIT,
  maxLimit: number = MAX_RAIL_LIMIT
): number {
  if (!Number.isFinite(limit)) return DEFAULT_RAIL_LIMIT;
  return Math.min(Math.max(Math.trunc(limit), 1), maxLimit);
}

function kickAvatarUrl(user: Usuario): string | null {
  const kickData = user.kick_data as { avatar_url?: unknown } | null;
  return typeof kickData?.avatar_url === "string" ? kickData.avatar_url : null;
}

function toRailUserDTO(
  user: Usuario | null | undefined
): CommunityRailUserDTO | null {
  if (!user) return null;
  return {
    id: user.id,
    nickname: user.nickname,
    avatar: kickAvatarUrl(user),
  };
}

// A soft-deleted product is anonymized the same way as a missing association:
// the redemption stays visible, but no deleted catalog data is exposed.
function toRailProductDTO(
  product: Producto | null | undefined
): CommunityRailProductDTO | null {
  if (!product || product.estado === "eliminado") return null;
  return {
    id: product.id,
    name: product.nombre,
    image: product.imagen_url ?? null,
  };
}

function toRecentRedemptionDTO(
  row: CanjeWithAssociations
): CommunityRecentRedemptionDTO {
  return {
    id: row.id,
    user: toRailUserDTO(row.Usuario),
    product: toRailProductDTO(row.Producto),
    // precio_al_canje is nullable only for pre-migration rows. The current
    // product price is the compatibility fallback already used elsewhere; if
    // both are absent, null is more honest than inventing a zero cost.
    cost_points: row.precio_al_canje ?? row.Producto?.precio ?? null,
    created_at: row.fecha,
  };
}

async function listRecentRedemptions(
  limit: number = DEFAULT_RAIL_LIMIT
): Promise<CommunityRecentRedemptionDTO[]> {
  const rows = (await Canje.findAll({
    where: { estado: "entregado" },
    attributes: [
      "id",
      "usuario_id",
      "producto_id",
      "precio_al_canje",
      "fecha",
      "estado",
    ],
    include: [
      {
        model: Usuario,
        attributes: ["id", "nickname", "kick_data"],
        required: false,
      },
      {
        model: Producto,
        attributes: ["id", "nombre", "imagen_url", "precio", "estado"],
        required: false,
      },
    ],
    order: [
      ["fecha", "DESC"],
      ["id", "DESC"],
    ],
    limit: normalizeLimit(limit),
  })) as unknown as CanjeWithAssociations[];

  // The query is the real filter; this second check keeps the public contract
  // correct even if a caller/test double supplies a mixed result set.
  return rows
    .filter((row) => row.estado === "entregado")
    .map(toRecentRedemptionDTO);
}

interface EarnerRow {
  user: Usuario;
  points: number;
}

function createdTime(user: Usuario): number {
  const time = user.creado ? new Date(user.creado).getTime() : Number.NaN;
  return Number.isFinite(time) ? time : Number.MAX_SAFE_INTEGER;
}

// Points are the primary ordering. Ties follow the main leaderboard's oldest
// account first rule, with id as a deterministic final tie-breaker. Positions
// are ordinal (1, 2, 3...) after sorting, matching the existing leaderboard.
function compareEarnerRows(a: EarnerRow, b: EarnerRow): number {
  if (b.points !== a.points) return b.points - a.points;
  const createdDiff = createdTime(a.user) - createdTime(b.user);
  if (createdDiff !== 0) return createdDiff;
  return a.user.id - b.user.id;
}

async function listWeeklyTopEarners(
  limit: number = DEFAULT_RAIL_LIMIT
): Promise<CommunityWeeklyTopEarnerDTO[]> {
  const normalizedLimit = normalizeLimit(limit);
  const aggregateRows =
    await PointsLedgerService.findWeeklyEarnedPointsByUser();
  const positiveRows = aggregateRows.filter((row) => row.points > 0);
  if (positiveRows.length === 0) return [];

  const users = await Usuario.findAll({
    where: {
      id: { [Op.in]: positiveRows.map((row) => row.usuario_id) },
    },
    attributes: ["id", "nickname", "kick_data", "creado"],
  });
  const usersById = new Map(users.map((user) => [user.id, user]));

  const rows: EarnerRow[] = [];
  for (const row of positiveRows) {
    const user = usersById.get(row.usuario_id);
    if (!user) continue;
    rows.push({ user, points: row.points });
  }

  return rows
    .sort(compareEarnerRows)
    .slice(0, normalizedLimit)
    .map((row, index) => ({
      position: index + 1,
      user: {
        id: row.user.id,
        nickname: row.user.nickname,
        avatar: kickAvatarUrl(row.user),
      },
      points: row.points,
    }));
}

const CommunityRailService = {
  compareEarnerRows,
  listRecentRedemptions,
  listWeeklyTopEarners,
  normalizeLimit,
  toRecentRedemptionDTO,
};

export = CommunityRailService;
