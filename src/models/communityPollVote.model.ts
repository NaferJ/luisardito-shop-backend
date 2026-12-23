import {
  DataTypes,
  Model,
  InferAttributes,
  InferCreationAttributes,
  CreationOptional,
} from "sequelize";
import { sequelize } from "./database";
import type CommunityPoll from "./communityPoll.model";
import type CommunityPollOption from "./communityPollOption.model";
import type Usuario from "./usuario.model";
import {
  communitySharedColumns,
  communityTimestampOptions,
} from "./communityColumns";

class CommunityPollVote extends Model<
  InferAttributes<CommunityPollVote>,
  InferCreationAttributes<CommunityPollVote>
> {
  declare id: CreationOptional<number>;
  declare poll_id: number;
  declare option_id: number;
  declare usuario_id: number;
  declare creado: CreationOptional<Date>;
  declare actualizado: CreationOptional<Date>;

  // Association properties (defined in models/index.ts)
  declare poll?: CommunityPoll;
  declare option?: CommunityPollOption;
  declare usuario?: Usuario;
}

CommunityPollVote.init(
  {
    ...communitySharedColumns,
    poll_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: "community_polls", key: "id" },
      onDelete: "CASCADE",
      onUpdate: "CASCADE",
    },
    option_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: "community_poll_options", key: "id" },
      onDelete: "CASCADE",
      onUpdate: "CASCADE",
    },
  },
  {
    sequelize,
    tableName: "community_poll_votes",
    ...communityTimestampOptions,
    // Indexes are owned by the migration — do not duplicate them here or
    // sequelize.sync() races the migration and fails on duplicate key names.
  }
);

export = CommunityPollVote;
