import {
  DataTypes,
  Model,
  InferAttributes,
  InferCreationAttributes,
  CreationOptional,
} from "sequelize";
import { sequelize } from "./database";
import {
  communitySharedColumns,
  communityTimestampOptions,
} from "./communityColumns";
import type CommunityPost from "./communityPost.model";

class CommunitySave extends Model<
  InferAttributes<CommunitySave>,
  InferCreationAttributes<CommunitySave>
> {
  declare id: CreationOptional<number>;
  declare post_id: number;
  declare usuario_id: number;
  declare creado: CreationOptional<Date>;
  declare actualizado: CreationOptional<Date>;

  // Association mixin (defined in models/index.ts)
  declare post?: CommunityPost;
}

CommunitySave.init(
  {
    ...communitySharedColumns,
    id: {
      type: DataTypes.INTEGER.UNSIGNED,
      primaryKey: true,
      autoIncrement: true,
    },
    post_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: "community_posts", key: "id" },
      onDelete: "CASCADE",
      onUpdate: "CASCADE",
    },
    usuario_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: "usuarios", key: "id" },
      onDelete: "CASCADE",
      onUpdate: "CASCADE",
    },
  },
  {
    sequelize,
    tableName: "community_saves",
    ...communityTimestampOptions,
    // Indexes are owned by the migration — do not duplicate them here or
    // sequelize.sync() races the migration and fails on duplicate key names.
  }
);

export = CommunitySave;
