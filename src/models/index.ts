// Import sequelize from the separate file
import { sequelize } from "./database";

// Import all models
import Usuario from "./usuario.model";
import Rol from "./rol.model";
import Permiso from "./permiso.model";
import Producto from "./producto.model";
import Canje from "./canje.model";
import RolPermiso from "./rolPermiso.model";
import HistorialPunto from "./historialPunto.model";
import KickEventSubscription from "./kickEventSubscription.model";
import KickWebhookEvent from "./kickWebhookEvent.model";
import KickPointsConfig from "./kickPointsConfig.model";
import KickChatCooldown from "./kickChatCooldown.model";
import KickUserTracking from "./kickUserTracking.model";
import KickBroadcasterToken from "./kickBroadcasterToken.model";
import KickBotToken from "./kickBotToken.model";
import KickBotCommand from "./kickBotCommand.model";
import RefreshToken from "./refreshToken.model";
import BotrixMigrationConfig from "./botrixMigrationConfig.model";
import LeaderboardSnapshot from "./leaderboardSnapshot.model";
import Promocion from "./promocion.model";
import PromocionProducto from "./promocionProducto.model";
import UsoPromocion from "./usoPromocion.model";
import KickReward from "./kickReward.model";
import DiscordUserLink from "./discordUserLink.model";
import Notificacion from "./notificacion.model";
import UserWatchtime from "./userWatchtime.model";
import CommunityPost from "./communityPost.model";
import CommunityComment from "./communityComment.model";
import CommunityLike from "./communityLike.model";
import CommunitySave from "./communitySave.model";
import CommunityPoll from "./communityPoll.model";
import CommunityPollOption from "./communityPollOption.model";
import CommunityPollVote from "./communityPollVote.model";
import CommunityReport from "./communityReport.model";
import CommunityModerationAction from "./communityModerationAction.model";

// DEFINE ASSOCIATIONS
// Association between Permiso and RolPermiso (needed for the include in the middleware)
Permiso.hasMany(RolPermiso, { foreignKey: "permiso_id" });
RolPermiso.belongsTo(Permiso, { foreignKey: "permiso_id" });

// Association between Rol and RolPermiso
Rol.hasMany(RolPermiso, { foreignKey: "rol_id" });
RolPermiso.belongsTo(Rol, { foreignKey: "rol_id" });

// Many-to-many associations (optional but useful)
Rol.belongsToMany(Permiso, {
  through: RolPermiso,
  foreignKey: "rol_id",
  otherKey: "permiso_id",
});
Permiso.belongsToMany(Rol, {
  through: RolPermiso,
  foreignKey: "permiso_id",
  otherKey: "rol_id",
});

// Association between Usuario and Rol
Usuario.belongsTo(Rol, { foreignKey: "rol_id" });
Rol.hasMany(Usuario, { foreignKey: "rol_id" });

// Canje associations
Usuario.hasMany(Canje, { foreignKey: "usuario_id" });
Canje.belongsTo(Usuario, { foreignKey: "usuario_id" });
Producto.hasMany(Canje, { foreignKey: "producto_id" });
Canje.belongsTo(Producto, { foreignKey: "producto_id" });

// HistorialPunto associations
Usuario.hasMany(HistorialPunto, { foreignKey: "usuario_id" });
HistorialPunto.belongsTo(Usuario, { foreignKey: "usuario_id" });

// RefreshToken associations
Usuario.hasMany(RefreshToken, { foreignKey: "usuario_id" });
RefreshToken.belongsTo(Usuario, { foreignKey: "usuario_id" });

// LeaderboardSnapshot associations
Usuario.hasMany(LeaderboardSnapshot, { foreignKey: "usuario_id" });
LeaderboardSnapshot.belongsTo(Usuario, { foreignKey: "usuario_id" });

// Promocion associations
Promocion.belongsToMany(Producto, {
  through: PromocionProducto,
  foreignKey: "promocion_id",
  otherKey: "producto_id",
  as: "productos",
});
Producto.belongsToMany(Promocion, {
  through: PromocionProducto,
  foreignKey: "producto_id",
  otherKey: "promocion_id",
  as: "promociones",
});

// PromocionProducto associations
Promocion.hasMany(PromocionProducto, {
  foreignKey: "promocion_id",
  as: "promocionProductos",
});
PromocionProducto.belongsTo(Promocion, { foreignKey: "promocion_id" });
Producto.hasMany(PromocionProducto, {
  foreignKey: "producto_id",
  as: "productoPromociones",
});
PromocionProducto.belongsTo(Producto, { foreignKey: "producto_id" });

// UsoPromocion associations
Promocion.hasMany(UsoPromocion, { foreignKey: "promocion_id", as: "usos" });
UsoPromocion.belongsTo(Promocion, { foreignKey: "promocion_id" });
Usuario.hasMany(UsoPromocion, {
  foreignKey: "usuario_id",
  as: "usosPromociones",
});
UsoPromocion.belongsTo(Usuario, { foreignKey: "usuario_id" });
Canje.hasMany(UsoPromocion, {
  foreignKey: "canje_id",
  as: "promocionesAplicadas",
});
UsoPromocion.belongsTo(Canje, { foreignKey: "canje_id" });
Producto.hasMany(UsoPromocion, {
  foreignKey: "producto_id",
  as: "promocionesUsadas",
});
UsoPromocion.belongsTo(Producto, { foreignKey: "producto_id" });

// DiscordUserLink associations
Usuario.hasMany(DiscordUserLink, {
  foreignKey: "tienda_user_id",
  as: "discordLinks",
});
DiscordUserLink.belongsTo(Usuario, {
  foreignKey: "tienda_user_id",
  as: "usuario",
});

// UserWatchtime associations
Usuario.hasOne(UserWatchtime, { foreignKey: "usuario_id", as: "watchtime" });
UserWatchtime.belongsTo(Usuario, { foreignKey: "usuario_id" });

// Community associations
CommunityPost.belongsTo(Usuario, { foreignKey: "usuario_id", as: "author" });
CommunityPost.belongsTo(Producto, { foreignKey: "product_id", as: "product" });
Usuario.hasMany(CommunityPost, { foreignKey: "usuario_id" });
CommunityPost.hasMany(CommunityComment, {
  foreignKey: "post_id",
  as: "comments",
});
CommunityComment.belongsTo(CommunityPost, { foreignKey: "post_id" });
CommunityComment.belongsTo(Usuario, {
  foreignKey: "usuario_id",
  as: "author",
});
Usuario.hasMany(CommunityComment, { foreignKey: "usuario_id" });
CommunityLike.belongsTo(Usuario, { foreignKey: "usuario_id" });
Usuario.hasMany(CommunityLike, { foreignKey: "usuario_id" });
CommunitySave.belongsTo(Usuario, { foreignKey: "usuario_id" });
Usuario.hasMany(CommunitySave, { foreignKey: "usuario_id" });
CommunitySave.belongsTo(CommunityPost, { foreignKey: "post_id", as: "post" });
CommunityPost.hasMany(CommunitySave, {
  foreignKey: "post_id",
  as: "saves",
  onDelete: "CASCADE",
});
CommunityPost.hasOne(CommunityPoll, {
  foreignKey: "post_id",
  as: "poll",
  onDelete: "CASCADE",
});
CommunityPoll.belongsTo(CommunityPost, { foreignKey: "post_id", as: "post" });
CommunityPoll.hasMany(CommunityPollOption, {
  foreignKey: "poll_id",
  as: "options",
  onDelete: "CASCADE",
});
CommunityPollOption.belongsTo(CommunityPoll, {
  foreignKey: "poll_id",
  as: "poll",
});
CommunityPoll.hasMany(CommunityPollVote, {
  foreignKey: "poll_id",
  as: "votes",
  onDelete: "CASCADE",
});
CommunityPollVote.belongsTo(CommunityPoll, {
  foreignKey: "poll_id",
  as: "poll",
});
CommunityPollOption.hasMany(CommunityPollVote, {
  foreignKey: "option_id",
  as: "votes",
  onDelete: "CASCADE",
});
CommunityPollVote.belongsTo(CommunityPollOption, {
  foreignKey: "option_id",
  as: "option",
});
CommunityPollVote.belongsTo(Usuario, {
  foreignKey: "usuario_id",
  as: "usuario",
});
Usuario.hasMany(CommunityPollVote, { foreignKey: "usuario_id" });

// Community moderation reports and audit actions. Exactly one of post_id and
// comment_id is populated; the migration enforces that invariant with CHECK
// constraints because Sequelize associations cannot express it.
CommunityReport.belongsTo(CommunityPost, {
  foreignKey: "post_id",
  as: "post",
});
CommunityReport.belongsTo(CommunityComment, {
  foreignKey: "comment_id",
  as: "comment",
});
CommunityReport.belongsTo(Usuario, {
  foreignKey: "reporter_id",
  as: "reporter",
});
CommunityReport.belongsTo(Usuario, {
  foreignKey: "resolved_by",
  as: "resolver",
});
CommunityPost.hasMany(CommunityReport, {
  foreignKey: "post_id",
  as: "reports",
});
CommunityComment.hasMany(CommunityReport, {
  foreignKey: "comment_id",
  as: "reports",
});
Usuario.hasMany(CommunityReport, {
  foreignKey: "reporter_id",
  as: "filedCommunityReports",
});
Usuario.hasMany(CommunityReport, {
  foreignKey: "resolved_by",
  as: "resolvedCommunityReports",
});

CommunityModerationAction.belongsTo(CommunityPost, {
  foreignKey: "post_id",
  as: "post",
});
CommunityModerationAction.belongsTo(CommunityComment, {
  foreignKey: "comment_id",
  as: "comment",
});
CommunityModerationAction.belongsTo(Usuario, {
  foreignKey: "moderator_id",
  as: "moderator",
});
CommunityPost.hasMany(CommunityModerationAction, {
  foreignKey: "post_id",
  as: "moderationActions",
});
CommunityComment.hasMany(CommunityModerationAction, {
  foreignKey: "comment_id",
  as: "moderationActions",
});
Usuario.hasMany(CommunityModerationAction, {
  foreignKey: "moderator_id",
  as: "communityModerationActions",
});

// Export sequelize and all models
export {
  sequelize,
  Usuario,
  Rol,
  Permiso,
  Producto,
  Canje,
  RolPermiso,
  HistorialPunto,
  KickEventSubscription,
  KickWebhookEvent,
  KickPointsConfig,
  KickChatCooldown,
  KickUserTracking,
  KickBroadcasterToken,
  KickBotToken,
  KickBotCommand,
  RefreshToken,
  BotrixMigrationConfig,
  LeaderboardSnapshot,
  Promocion,
  PromocionProducto,
  UsoPromocion,
  KickReward,
  DiscordUserLink,
  Notificacion,
  UserWatchtime,
  CommunityPost,
  CommunityComment,
  CommunityLike,
  CommunitySave,
  CommunityPoll,
  CommunityPollOption,
  CommunityPollVote,
  CommunityReport,
  CommunityModerationAction,
};

// Default export for compatibility with `import models from "../models"`
export default {
  sequelize,
  Usuario,
  Rol,
  Permiso,
  Producto,
  Canje,
  RolPermiso,
  HistorialPunto,
  KickEventSubscription,
  KickWebhookEvent,
  KickPointsConfig,
  KickChatCooldown,
  KickUserTracking,
  KickBroadcasterToken,
  KickBotToken,
  KickBotCommand,
  RefreshToken,
  BotrixMigrationConfig,
  LeaderboardSnapshot,
  Promocion,
  PromocionProducto,
  UsoPromocion,
  KickReward,
  DiscordUserLink,
  Notificacion,
  UserWatchtime,
  CommunityPost,
  CommunityComment,
  CommunityLike,
  CommunitySave,
  CommunityPoll,
  CommunityPollOption,
  CommunityPollVote,
  CommunityReport,
  CommunityModerationAction,
};
