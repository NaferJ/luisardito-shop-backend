import {
  DataTypes,
  Model,
  InferAttributes,
  InferCreationAttributes,
  CreationOptional,
} from "sequelize";
import { sequelize } from "./database";
import type CommunityPoll from "./communityPoll.model";
import {
  communityBaseColumns,
  communityTimestampOptions,
} from "./communityColumns";

class CommunityPollOption extends Model<
  InferAttributes<CommunityPollOption>,
  InferCreationAttributes<CommunityPollOption>
> {
  declare id: CreationOptional<number>;
  declare poll_id: number;
  declare label: string;
  declare position: number;
  declare creado: CreationOptional<Date>;
  declare actualizado: CreationOptional<Date>;

  // Association properties (defined in models/index.ts)
  declare poll?: CommunityPoll;
}

CommunityPollOption.init(
  {
    ...communityBaseColumns,
    poll_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: "community_polls", key: "id" },
      onDelete: "CASCADE",
      onUpdate: "CASCADE",
    },
    label: {
      type: DataTypes.STRING(100),
      allowNull: false,
    },
    position: {
      type: DataTypes.SMALLINT.UNSIGNED,
      allowNull: false,
    },
  },
  {
    sequelize,
    tableName: "community_poll_options",
    ...communityTimestampOptions,
  }
);

export = CommunityPollOption;
