import {
  DataTypes,
  Model,
  InferAttributes,
  InferCreationAttributes,
  CreationOptional,
} from "sequelize";
import { sequelize } from "./database";
import type CommunityPost from "./communityPost.model";
import type CommunityPollOption from "./communityPollOption.model";
import {
  communityBaseColumns,
  communityTimestampOptions,
} from "./communityColumns";

class CommunityPoll extends Model<
  InferAttributes<CommunityPoll>,
  InferCreationAttributes<CommunityPoll>
> {
  declare id: CreationOptional<number>;
  declare post_id: number;
  declare ends_at: Date;
  declare creado: CreationOptional<Date>;
  declare actualizado: CreationOptional<Date>;

  // Association properties (defined in models/index.ts)
  declare post?: CommunityPost;
  declare options?: CommunityPollOption[];
}

CommunityPoll.init(
  {
    ...communityBaseColumns,
    post_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: "community_posts", key: "id" },
      onDelete: "CASCADE",
      onUpdate: "CASCADE",
    },
    ends_at: {
      type: DataTypes.DATE,
      allowNull: false,
    },
  },
  {
    sequelize,
    tableName: "community_polls",
    ...communityTimestampOptions,
  }
);

export = CommunityPoll;
