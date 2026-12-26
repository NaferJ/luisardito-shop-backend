import { Op, UniqueConstraintError } from "sequelize";
import { Canje, CommunityPost } from "../models";
import logger from "../utils/logger";
import toErrorMessage from "../utils/toErrorMessage";

// System posts are written outside the request transaction that triggered
// them (a delivered canje, a restock edit). Every public function swallows
// its own errors: a community-post failure must never break a canje or
// product request.

const RESTOCK_DEDUP_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Re-shows a redemption post only when the system itself hid it via a canje
 * reversal (`hidden_reason = 'system_reversal'`). A post a moderator hid or
 * one under review keeps its moderation state. */
async function reshowIfSystemHidden(post: CommunityPost): Promise<void> {
  if (post.status !== "hidden" || post.hidden_reason !== "system_reversal") {
    return;
  }
  await post.update({
    status: "visible",
    hidden_by: null,
    hidden_at: null,
    hidden_reason: null,
  });
}

/** One feed post per delivered canje. The unique `canje_id` index is the
 * hard dedupe: re-delivering a canje re-shows its existing post rather
 * than creating a second one. */
async function publishRedemption(canjeId: number): Promise<void> {
  try {
    const canje = await Canje.findByPk(canjeId);
    if (!canje) {
      logger.warn(
        `[Community] publishRedemption: canje ${canjeId} not found, skipped`
      );
      return;
    }

    const existing = await CommunityPost.findOne({
      where: { canje_id: canjeId },
    });
    if (existing) {
      // Delivered -> returned -> delivered again: re-show the same post, but
      // only if the reversal hid it (not a moderator).
      await reshowIfSystemHidden(existing);
      return;
    }

    try {
      await CommunityPost.create({
        kind: "redemption",
        usuario_id: canje.usuario_id,
        product_id: canje.producto_id,
        canje_id: canje.id,
        body: "",
        status: "visible",
      });
    } catch (error) {
      // A concurrent deliver raced us; the unique canje_id index picked the
      // winner, so re-show whichever row won if the system hid it.
      if (!(error instanceof UniqueConstraintError)) throw error;
      const winner = await CommunityPost.findOne({
        where: { canje_id: canjeId },
      });
      if (winner) await reshowIfSystemHidden(winner);
    }
  } catch (error) {
    logger.error(
      `[Community] publishRedemption(${canjeId}) failed: ${toErrorMessage(error)}`
    );
  }
}

/** Hides the redemption post for a canje (refund or cancellation) if one
 * exists. No-op otherwise. */
async function hideRedemption(canjeId: number): Promise<void> {
  try {
    const existing = await CommunityPost.findOne({
      where: { canje_id: canjeId },
    });
    if (!existing || existing.status === "hidden") return;
    await existing.update({
      status: "hidden",
      hidden_at: new Date(),
      hidden_reason: "system_reversal",
    });
  } catch (error) {
    logger.error(
      `[Community] hideRedemption(${canjeId}) failed: ${toErrorMessage(error)}`
    );
  }
}

/** One feed post when a published product goes from out of stock back to
 * available. A 24h dedupe window keeps burst edits from spamming the feed. */
async function publishRestock(productId: number): Promise<void> {
  try {
    const recent = await CommunityPost.findOne({
      where: {
        kind: "restock",
        product_id: productId,
        creado: { [Op.gt]: new Date(Date.now() - RESTOCK_DEDUP_WINDOW_MS) },
      },
    });
    if (recent) return;

    await CommunityPost.create({
      kind: "restock",
      usuario_id: null,
      product_id: productId,
      body: "",
      status: "visible",
    });
  } catch (error) {
    logger.error(
      `[Community] publishRestock(${productId}) failed: ${toErrorMessage(error)}`
    );
  }
}

const CommunitySystemPostsService = {
  publishRedemption,
  hideRedemption,
  publishRestock,
};

export = CommunitySystemPostsService;
