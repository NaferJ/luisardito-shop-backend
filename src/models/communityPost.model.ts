import {
  DataTypes,
  Model,
  InferAttributes,
  InferCreationAttributes,
  CreationOptional,
} from "sequelize";
import { sequelize } from "./database";
import type Usuario from "./usuario.model";
import type Producto from "./producto.model";
import {
  communitySharedColumns,
  communityModerationColumns,
  communityEditedColumns,
  communityTimestampOptions,
} from "./communityColumns";
import type {
  CommunityStatus,
  CommunityMediaItem,
  CommunityPostKind,
} from "../types/community.types";

class CommunityPost extends Model<
  InferAttributes<CommunityPost>,
  InferCreationAttributes<CommunityPost>
> {
  declare id: CreationOptional<number>;
  // Nullable only on posts (restock posts have no human author); comments
  // keep NOT NULL through their own column in communitySharedColumns.
  declare usuario_id: number | null;
  declare kind: CreationOptional<CommunityPostKind>;
  declare product_id: number | null;
  declare canje_id: number | null;
  declare title: string | null;
  declare body: string;
  declare media: CommunityMediaItem[] | null;
  declare pinned: CreationOptional<boolean>;
  declare status: CreationOptional<CommunityStatus>;
  declare view_count: CreationOptional<number>;
  declare edited_at: Date | null;
  declare hidden_by: number | null;
  declare hidden_at: Date | null;
  declare hidden_reason: string | null;
  declare creado: CreationOptional<Date>;
  declare actualizado: CreationOptional<Date>;

  // Association mixins (defined in models/index.ts)
  declare author?: Usuario;
  declare product?: Producto;
}

CommunityPost.init(
  {
    ...communitySharedColumns,
    usuario_id: {
      type: DataTypes.INTEGER,
      allowNull: true,
      references: { model: "usuarios", key: "id" },
    },
    kind: {
      type: DataTypes.ENUM("user", "redemption", "restock"),
      allowNull: false,
      defaultValue: "user",
    },
    product_id: {
      type: DataTypes.INTEGER,
      allowNull: true,
      references: { model: "productos", key: "id" },
    },
    canje_id: {
      type: DataTypes.INTEGER,
      allowNull: true,
      references: { model: "canjes", key: "id" },
    },
    title: {
      type: DataTypes.STRING(200),
      allowNull: true,
    },
    body: {
      type: DataTypes.TEXT,
      allowNull: false,
    },
    media: {
      type: DataTypes.JSON,
      allowNull: true,
    },
    pinned: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    },
    view_count: {
      type: DataTypes.INTEGER.UNSIGNED,
      allowNull: false,
      defaultValue: 0,
    },
    ...communityModerationColumns,
    ...communityEditedColumns,
  },
  {
    sequelize,
    tableName: "community_posts",
    ...communityTimestampOptions,
  }
);

export = CommunityPost;
