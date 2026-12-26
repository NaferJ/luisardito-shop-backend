import {
  DataTypes,
  Model,
  InferAttributes,
  InferCreationAttributes,
  CreationOptional,
} from "sequelize";
import { sequelize } from "./database";
import type Usuario from "./usuario.model";
import type CommunityPost from "./communityPost.model";
import type CommunityComment from "./communityComment.model";
import { communityTimestampOptions } from "./communityColumns";
import type { CommunityModerationActionType } from "../types/community.types";

class CommunityModerationAction extends Model<
  InferAttributes<CommunityModerationAction>,
  InferCreationAttributes<CommunityModerationAction>
> {
  declare id: CreationOptional<number>;
  declare post_id: number | null;
  declare comment_id: number | null;
  declare action: CommunityModerationActionType;
  declare moderator_id: number;
  declare reason: string | null;
  declare creado: CreationOptional<Date>;
  declare actualizado: CreationOptional<Date>;

  // Association mixins (defined in models/index.ts)
  declare post?: CommunityPost;
  declare comment?: CommunityComment;
  declare moderator?: Usuario;
}

CommunityModerationAction.init(
  {
    id: {
      type: DataTypes.INTEGER.UNSIGNED,
      primaryKey: true,
      autoIncrement: true,
    },
    post_id: {
      type: DataTypes.INTEGER,
      allowNull: true,
      references: { model: "community_posts", key: "id" },
      onDelete: "CASCADE",
    },
    comment_id: {
      type: DataTypes.INTEGER,
      allowNull: true,
      references: { model: "community_comments", key: "id" },
      onDelete: "CASCADE",
    },
    action: {
      type: DataTypes.ENUM("hide", "unhide"),
      allowNull: false,
    },
    moderator_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: "usuarios", key: "id" },
      onDelete: "CASCADE",
    },
    reason: {
      type: DataTypes.STRING(255),
      allowNull: true,
    },
    creado: {
      type: DataTypes.DATE,
    },
    actualizado: {
      type: DataTypes.DATE,
    },
  },
  {
    sequelize,
    tableName: "community_moderation_actions",
    ...communityTimestampOptions,
    // Indexes are owned by the migration — do not duplicate them here or
    // sequelize.sync() races the migration and fails on duplicate key names.
  }
);

export = CommunityModerationAction;
