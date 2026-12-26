const migration = require("../../migrations/20261227120000-create-community-moderation");
const Sequelize = require("sequelize");
const {
  CommunityPost,
  CommunityComment,
  CommunityReport,
  CommunityModerationAction,
  Usuario,
} = require("../../src/models");

function makeQueryInterface() {
  return {
    createTable: jest.fn().mockResolvedValue(undefined),
    addIndex: jest.fn().mockResolvedValue(undefined),
    addConstraint: jest.fn().mockResolvedValue(undefined),
    dropTable: jest.fn().mockResolvedValue(undefined),
    sequelize: {
      query: jest.fn().mockResolvedValue([]),
    },
  };
}

function tableSchema(queryInterface, tableName) {
  const call = queryInterface.createTable.mock.calls.find(
    ([name]) => name === tableName
  );
  expect(call).toBeDefined();
  return call[1];
}

describe("community moderation migration", () => {
  test("up creates community_reports with the required columns", async () => {
    const queryInterface = makeQueryInterface();

    await migration.up(queryInterface, Sequelize);

    const reports = tableSchema(queryInterface, "community_reports");
    expect(reports.id.type.toString()).toBe("INTEGER UNSIGNED");
    expect(reports.id.primaryKey).toBe(true);
    expect(reports.id.autoIncrement).toBe(true);
    expect(reports.post_id.type.toString()).toBe("INTEGER");
    expect(reports.post_id.allowNull).toBe(true);
    expect(reports.comment_id.type.toString()).toBe("INTEGER");
    expect(reports.comment_id.allowNull).toBe(true);
    expect(reports.reporter_id.allowNull).toBe(false);
    expect(reports.reason.type.toString()).toContain("ENUM");
    expect(reports.note.type.toString()).toBe("VARCHAR(500)");
    expect(reports.status.type.toString()).toContain("ENUM");
    expect(reports.status.defaultValue).toBe("open");
    expect(reports.resolved_by.allowNull).toBe(true);
    expect(reports.resolved_at.allowNull).toBe(true);
    expect(reports.creado.allowNull).toBe(false);
    expect(reports.actualizado.allowNull).toBe(false);
  });

  test("up creates community_moderation_actions with the required columns", async () => {
    const queryInterface = makeQueryInterface();

    await migration.up(queryInterface, Sequelize);

    const actions = tableSchema(queryInterface, "community_moderation_actions");
    expect(actions.id.type.toString()).toBe("INTEGER UNSIGNED");
    expect(actions.post_id.allowNull).toBe(true);
    expect(actions.comment_id.allowNull).toBe(true);
    expect(actions.action.type.toString()).toContain("ENUM");
    expect(actions.moderator_id.allowNull).toBe(false);
    expect(actions.reason.type.toString()).toBe("VARCHAR(255)");
    expect(actions.creado.allowNull).toBe(false);
    expect(actions.actualizado.allowNull).toBe(false);
  });

  test("up adds the partial unique report indexes and queue lookup indexes", async () => {
    const queryInterface = makeQueryInterface();

    await migration.up(queryInterface, Sequelize);

    expect(queryInterface.addIndex).toHaveBeenCalledWith(
      "community_reports",
      ["reporter_id", "post_id"],
      { unique: true, name: "uq_community_reports_reporter_post" }
    );
    expect(queryInterface.addIndex).toHaveBeenCalledWith(
      "community_reports",
      ["reporter_id", "comment_id"],
      { unique: true, name: "uq_community_reports_reporter_comment" }
    );
    expect(queryInterface.addIndex).toHaveBeenCalledWith(
      "community_reports",
      ["post_id", "status"],
      { name: "idx_community_reports_post_status" }
    );
    expect(queryInterface.addIndex).toHaveBeenCalledWith(
      "community_reports",
      ["comment_id", "status"],
      { name: "idx_community_reports_comment_status" }
    );
    expect(queryInterface.addIndex).toHaveBeenCalledWith(
      "community_moderation_actions",
      ["post_id", "creado"],
      { name: "idx_community_moderation_actions_post" }
    );
    expect(queryInterface.addIndex).toHaveBeenCalledWith(
      "community_moderation_actions",
      ["comment_id", "creado"],
      { name: "idx_community_moderation_actions_comment" }
    );
  });

  test("up adds the required foreign keys with their delete behavior", async () => {
    const queryInterface = makeQueryInterface();

    await migration.up(queryInterface, Sequelize);

    const constraintCalls = queryInterface.addConstraint.mock.calls;
    const byName = new Map(
      constraintCalls.map(([, options]) => [options.name, options])
    );
    expect(byName.get("fk_community_reports_post")).toMatchObject({
      type: "foreign key",
      references: { table: "community_posts", field: "id" },
      onDelete: "CASCADE",
    });
    expect(byName.get("fk_community_reports_post")).not.toHaveProperty(
      "onUpdate"
    );
    expect(byName.get("fk_community_reports_comment")).toMatchObject({
      type: "foreign key",
      references: { table: "community_comments", field: "id" },
      onDelete: "CASCADE",
    });
    expect(byName.get("fk_community_reports_comment")).not.toHaveProperty(
      "onUpdate"
    );
    expect(byName.get("fk_community_reports_reporter")).toMatchObject({
      type: "foreign key",
      references: { table: "usuarios", field: "id" },
      onDelete: "CASCADE",
    });
    expect(byName.get("fk_community_reports_resolver")).toMatchObject({
      type: "foreign key",
      references: { table: "usuarios", field: "id" },
      onDelete: "SET NULL",
    });
    expect(byName.get("fk_community_moderation_actions_post")).toMatchObject({
      type: "foreign key",
      references: { table: "community_posts", field: "id" },
      onDelete: "CASCADE",
    });
    expect(
      byName.get("fk_community_moderation_actions_post")
    ).not.toHaveProperty("onUpdate");
    expect(byName.get("fk_community_moderation_actions_comment")).toMatchObject(
      {
        type: "foreign key",
        references: { table: "community_comments", field: "id" },
        onDelete: "CASCADE",
      }
    );
    expect(
      byName.get("fk_community_moderation_actions_comment")
    ).not.toHaveProperty("onUpdate");
    expect(
      byName.get("fk_community_moderation_actions_moderator")
    ).toMatchObject({
      type: "foreign key",
      references: { table: "usuarios", field: "id" },
      onDelete: "CASCADE",
    });
  });

  test("up adds exactly-one-target CHECK constraints to both tables", async () => {
    const queryInterface = makeQueryInterface();

    await migration.up(queryInterface, Sequelize);

    const sqlStatements = queryInterface.sequelize.query.mock.calls.map(
      ([sql]) => sql
    );
    expect(sqlStatements).toHaveLength(2);
    for (const sql of sqlStatements) {
      expect(sql).toContain("CHECK");
      expect(sql).toContain("`post_id` IS NOT NULL");
      expect(sql).toContain("`comment_id` IS NULL");
      expect(sql).toContain("`post_id` IS NULL");
      expect(sql).toContain("`comment_id` IS NOT NULL");
    }
    expect(sqlStatements[0]).toContain("community_reports");
    expect(sqlStatements[1]).toContain("community_moderation_actions");
  });

  test("down drops both tables in dependency-safe order", async () => {
    const queryInterface = makeQueryInterface();

    await migration.down(queryInterface, Sequelize);

    expect(queryInterface.dropTable.mock.calls).toEqual([
      ["community_moderation_actions"],
      ["community_reports"],
    ]);
  });
});

describe("community moderation models", () => {
  test("CommunityReport columns mirror the migration", () => {
    expect(CommunityReport.rawAttributes.id.type.toString()).toBe(
      "INTEGER UNSIGNED"
    );
    expect(CommunityReport.rawAttributes.reason.type.values).toEqual([
      "spam",
      "harassment",
      "nsfw",
      "other",
    ]);
    expect(CommunityReport.rawAttributes.note.type.toString()).toBe(
      "VARCHAR(500)"
    );
    expect(CommunityReport.rawAttributes.post_id).toMatchObject({
      allowNull: true,
      references: { model: "community_posts", key: "id" },
      onDelete: "CASCADE",
    });
    expect(CommunityReport.rawAttributes.comment_id).toMatchObject({
      allowNull: true,
      references: { model: "community_comments", key: "id" },
      onDelete: "CASCADE",
    });
    expect(CommunityReport.rawAttributes.resolved_by).toMatchObject({
      allowNull: true,
      references: { model: "usuarios", key: "id" },
      onDelete: "SET NULL",
    });
  });

  test("CommunityModerationAction columns mirror the migration", () => {
    expect(CommunityModerationAction.rawAttributes.id.type.toString()).toBe(
      "INTEGER UNSIGNED"
    );
    expect(CommunityModerationAction.rawAttributes.action.type.values).toEqual([
      "hide",
      "unhide",
    ]);
    expect(CommunityModerationAction.rawAttributes.reason.type.toString()).toBe(
      "VARCHAR(255)"
    );
    expect(CommunityModerationAction.rawAttributes.moderator_id).toMatchObject({
      allowNull: false,
      references: { model: "usuarios", key: "id" },
      onDelete: "CASCADE",
    });
  });

  test("associations expose reports and audit actions for targets and users", () => {
    expect(CommunityReport.associations.post.associationType).toBe("BelongsTo");
    expect(CommunityReport.associations.comment.associationType).toBe(
      "BelongsTo"
    );
    expect(CommunityReport.associations.reporter.associationType).toBe(
      "BelongsTo"
    );
    expect(CommunityReport.associations.resolver.associationType).toBe(
      "BelongsTo"
    );
    expect(CommunityPost.associations.reports.associationType).toBe("HasMany");
    expect(CommunityComment.associations.reports.associationType).toBe(
      "HasMany"
    );
    expect(CommunityModerationAction.associations.post.associationType).toBe(
      "BelongsTo"
    );
    expect(CommunityModerationAction.associations.comment.associationType).toBe(
      "BelongsTo"
    );
    expect(
      CommunityModerationAction.associations.moderator.associationType
    ).toBe("BelongsTo");
    expect(CommunityPost.associations.moderationActions.associationType).toBe(
      "HasMany"
    );
    expect(
      CommunityComment.associations.moderationActions.associationType
    ).toBe("HasMany");
    expect(Usuario.associations.filedCommunityReports.associationType).toBe(
      "HasMany"
    );
  });
});
