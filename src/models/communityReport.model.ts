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
import type {
  CommunityReportReason,
  CommunityReportStatus,
} from "../types/community.types";

class CommunityReport extends Model<
  InferAttributes<CommunityReport>,
  InferCreationAttributes<CommunityReport>
> {
  declare id: CreationOptional<number>;
  declare post_id: number | null;
  declare comment_id: number | null;
  declare reporter_id: number;
  declare reason: CommunityReportReason;
  declare note: string | null;
  declare status: CreationOptional<CommunityReportStatus>;
  declare resolved_by: number | null;
  declare resolved_at: Date | null;
  declare creado: CreationOptional<Date>;
  declare actualizado: CreationOptional<Date>;

  // Association mixins (defined in models/index.ts)
  declare post?: CommunityPost;
  declare comment?: CommunityComment;
  declare reporter?: Usuario;
  declare resolver?: Usuario;
}

CommunityReport.init(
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
    reporter_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: "usuarios", key: "id" },
      onDelete: "CASCADE",
    },
    reason: {
      type: DataTypes.ENUM("spam", "harassment", "nsfw", "other"),
      allowNull: false,
    },
    note: {
      type: DataTypes.STRING(500),
      allowNull: true,
    },
    status: {
      type: DataTypes.ENUM("open", "resolved"),
      allowNull: false,
      defaultValue: "open",
    },
    resolved_by: {
      type: DataTypes.INTEGER,
      allowNull: true,
      references: { model: "usuarios", key: "id" },
      onDelete: "SET NULL",
    },
    resolved_at: {
      type: DataTypes.DATE,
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
    tableName: "community_reports",
    ...communityTimestampOptions,
    // Indexes are owned by the migration — do not duplicate them here or
    // sequelize.sync() races the migration and fails on duplicate key names.
  }
);

export = CommunityReport;
