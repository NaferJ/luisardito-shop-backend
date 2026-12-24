const migration = require("../../migrations/20261223230000-create-community-polls");
const Sequelize = require("sequelize");
const {
  CommunityPost,
  CommunityPoll,
  CommunityPollOption,
  CommunityPollVote,
} = require("../../src/models");

function makeQueryInterface() {
  return {
    createTable: jest.fn().mockResolvedValue(undefined),
    addIndex: jest.fn().mockResolvedValue(undefined),
    dropTable: jest.fn().mockResolvedValue(undefined),
  };
}

function tableSchema(queryInterface, tableName) {
  const call = queryInterface.createTable.mock.calls.find(
    ([name]) => name === tableName
  );
  expect(call).toBeDefined();
  return call[1];
}

describe("community polls migration", () => {
  test("up creates the three tables with cascade foreign keys and timestamps", async () => {
    const queryInterface = makeQueryInterface();

    await migration.up(queryInterface, Sequelize);

    expect(queryInterface.createTable.mock.calls.map(([name]) => name)).toEqual(
      ["community_polls", "community_poll_options", "community_poll_votes"]
    );

    const polls = tableSchema(queryInterface, "community_polls");
    expect(polls.post_id).toMatchObject({
      allowNull: false,
      references: { model: "community_posts", key: "id" },
      onDelete: "CASCADE",
      onUpdate: "CASCADE",
    });
    expect(polls.ends_at.allowNull).toBe(false);

    const options = tableSchema(queryInterface, "community_poll_options");
    expect(options.poll_id).toMatchObject({
      allowNull: false,
      references: { model: "community_polls", key: "id" },
      onDelete: "CASCADE",
      onUpdate: "CASCADE",
    });
    expect(options.label.type.toString()).toBe("VARCHAR(100)");
    expect(options.position.type.toString()).toBe("SMALLINT UNSIGNED");

    const votes = tableSchema(queryInterface, "community_poll_votes");
    expect(votes.poll_id).toMatchObject({
      allowNull: false,
      references: { model: "community_polls", key: "id" },
      onDelete: "CASCADE",
      onUpdate: "CASCADE",
    });
    expect(votes.option_id).toMatchObject({
      allowNull: false,
      references: { model: "community_poll_options", key: "id" },
      onDelete: "CASCADE",
      onUpdate: "CASCADE",
    });
    expect(votes.usuario_id).toMatchObject({
      allowNull: false,
      references: { model: "usuarios", key: "id" },
    });

    for (const schema of [polls, options, votes]) {
      expect(schema.creado.allowNull).toBe(false);
      expect(schema.actualizado.allowNull).toBe(false);
    }
  });

  test("up adds the one-poll, stable-order, and one-final-vote constraints", async () => {
    const queryInterface = makeQueryInterface();

    await migration.up(queryInterface, Sequelize);

    expect(queryInterface.addIndex).toHaveBeenCalledWith(
      "community_polls",
      ["post_id"],
      { unique: true, name: "uq_community_polls_post" }
    );
    expect(queryInterface.addIndex).toHaveBeenCalledWith(
      "community_polls",
      ["ends_at"],
      { name: "idx_community_polls_ends_at" }
    );
    expect(queryInterface.addIndex).toHaveBeenCalledWith(
      "community_poll_options",
      ["poll_id", "position"],
      { unique: true, name: "uq_community_poll_options_poll_position" }
    );
    expect(queryInterface.addIndex).toHaveBeenCalledWith(
      "community_poll_votes",
      ["poll_id", "usuario_id"],
      { unique: true, name: "uq_community_poll_votes_poll_user" }
    );
    expect(queryInterface.addIndex).toHaveBeenCalledWith(
      "community_poll_votes",
      ["option_id"],
      { name: "idx_community_poll_votes_option" }
    );
  });

  test("down drops child tables before their parents", async () => {
    const queryInterface = makeQueryInterface();

    await migration.down(queryInterface, Sequelize);

    expect(queryInterface.dropTable.mock.calls.map(([name]) => name)).toEqual([
      "community_poll_votes",
      "community_poll_options",
      "community_polls",
    ]);
  });
});

describe("community poll models", () => {
  test("model columns mirror the migration constraints", () => {
    expect(CommunityPoll.rawAttributes.post_id).toMatchObject({
      allowNull: false,
      references: { model: "community_posts", key: "id" },
      onDelete: "CASCADE",
      onUpdate: "CASCADE",
    });
    expect(CommunityPollOption.rawAttributes.poll_id).toMatchObject({
      allowNull: false,
      references: { model: "community_polls", key: "id" },
      onDelete: "CASCADE",
      onUpdate: "CASCADE",
    });
    expect(CommunityPollOption.rawAttributes.label.type.toString()).toBe(
      "VARCHAR(100)"
    );
    expect(CommunityPollOption.rawAttributes.position.type.toString()).toBe(
      "SMALLINT UNSIGNED"
    );
    expect(CommunityPollVote.rawAttributes.poll_id).toMatchObject({
      allowNull: false,
      references: { model: "community_polls", key: "id" },
      onDelete: "CASCADE",
      onUpdate: "CASCADE",
    });
    expect(CommunityPollVote.rawAttributes.option_id).toMatchObject({
      allowNull: false,
      references: { model: "community_poll_options", key: "id" },
      onDelete: "CASCADE",
      onUpdate: "CASCADE",
    });
    expect(CommunityPollVote.rawAttributes.usuario_id).toMatchObject({
      allowNull: false,
      references: { model: "usuarios", key: "id" },
    });
  });

  test("associations expose the poll, ordered options, and vote relations", () => {
    expect(CommunityPost.associations.poll.associationType).toBe("HasOne");
    expect(CommunityPoll.associations.options.associationType).toBe("HasMany");
    expect(CommunityPoll.associations.votes.associationType).toBe("HasMany");
    expect(CommunityPollOption.associations.votes.associationType).toBe(
      "HasMany"
    );
    expect(CommunityPollVote.associations.poll.associationType).toBe(
      "BelongsTo"
    );
    expect(CommunityPollVote.associations.option.associationType).toBe(
      "BelongsTo"
    );
    expect(CommunityPollVote.associations.usuario.associationType).toBe(
      "BelongsTo"
    );
  });
});
