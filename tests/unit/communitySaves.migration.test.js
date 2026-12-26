const migration = require("../../migrations/20261226120000-create-community-saves");
const Sequelize = require("sequelize");
const { CommunityPost, CommunitySave } = require("../../src/models");

function makeQueryInterface() {
  return {
    createTable: jest.fn().mockResolvedValue(undefined),
    addIndex: jest.fn().mockResolvedValue(undefined),
    addConstraint: jest.fn().mockResolvedValue(undefined),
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

describe("community saves migration", () => {
  test("up creates the table with an unsigned id, cascade foreign keys, and timestamps", async () => {
    const queryInterface = makeQueryInterface();

    await migration.up(queryInterface, Sequelize);

    expect(queryInterface.createTable).toHaveBeenCalledTimes(1);
    const saves = tableSchema(queryInterface, "community_saves");
    expect(saves.id.type.toString()).toBe("INTEGER UNSIGNED");
    expect(saves.id.primaryKey).toBe(true);
    expect(saves.id.autoIncrement).toBe(true);
    expect(saves.post_id.allowNull).toBe(false);
    expect(saves.usuario_id.allowNull).toBe(false);
    expect(saves.creado.allowNull).toBe(false);
    expect(saves.actualizado.allowNull).toBe(false);

    expect(queryInterface.addConstraint).toHaveBeenCalledWith(
      "community_saves",
      expect.objectContaining({
        fields: ["post_id"],
        type: "foreign key",
        name: "fk_community_saves_post",
        references: { table: "community_posts", field: "id" },
        onDelete: "CASCADE",
      })
    );
    expect(queryInterface.addConstraint).toHaveBeenCalledWith(
      "community_saves",
      expect.objectContaining({
        fields: ["usuario_id"],
        type: "foreign key",
        name: "fk_community_saves_usuario",
        references: { table: "usuarios", field: "id" },
        onDelete: "CASCADE",
      })
    );
  });

  test("up adds the unique post/user pair and the saved-list index", async () => {
    const queryInterface = makeQueryInterface();

    await migration.up(queryInterface, Sequelize);

    expect(queryInterface.addIndex).toHaveBeenCalledWith(
      "community_saves",
      ["post_id", "usuario_id"],
      { unique: true, name: "uq_community_saves_post_user" }
    );
    expect(queryInterface.addIndex).toHaveBeenCalledWith(
      "community_saves",
      ["usuario_id", "creado"],
      { name: "idx_community_saves_user_creado" }
    );
  });

  test("down drops the table", async () => {
    const queryInterface = makeQueryInterface();

    await migration.down(queryInterface, Sequelize);

    expect(queryInterface.dropTable).toHaveBeenCalledWith("community_saves");
  });
});

describe("community save model", () => {
  test("model columns mirror the migration constraints", () => {
    expect(CommunitySave.rawAttributes.id.type.toString()).toBe(
      "INTEGER UNSIGNED"
    );
    expect(CommunitySave.rawAttributes.post_id).toMatchObject({
      allowNull: false,
      references: { model: "community_posts", key: "id" },
      onDelete: "CASCADE",
      onUpdate: "CASCADE",
    });
    expect(CommunitySave.rawAttributes.usuario_id).toMatchObject({
      allowNull: false,
      references: { model: "usuarios", key: "id" },
      onDelete: "CASCADE",
      onUpdate: "CASCADE",
    });
  });

  test("associations expose the saved post and saving user relations", () => {
    expect(CommunityPost.associations.saves.associationType).toBe("HasMany");
    expect(CommunitySave.associations.post.associationType).toBe("BelongsTo");
    expect(CommunitySave.associations.Usuario.associationType).toBe(
      "BelongsTo"
    );
  });
});
