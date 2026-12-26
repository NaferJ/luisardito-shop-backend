"use strict";

function targetCheckSql(tableName, constraintName) {
  return (
    `ALTER TABLE \`${tableName}\` ADD CONSTRAINT \`${constraintName}\` ` +
    "CHECK ((`post_id` IS NOT NULL AND `comment_id` IS NULL) OR " +
    "(`post_id` IS NULL AND `comment_id` IS NOT NULL))"
  );
}

module.exports = {
  up: async (queryInterface, Sequelize) => {
    await queryInterface.createTable("community_reports", {
      id: {
        type: Sequelize.INTEGER.UNSIGNED,
        primaryKey: true,
        autoIncrement: true,
      },
      post_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        comment: "Reported post; mutually exclusive with comment_id",
      },
      comment_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        comment: "Reported comment; mutually exclusive with post_id",
      },
      reporter_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        comment: "User who filed the report",
      },
      reason: {
        type: Sequelize.ENUM("spam", "harassment", "nsfw", "other"),
        allowNull: false,
      },
      note: {
        type: Sequelize.STRING(500),
        allowNull: true,
      },
      status: {
        type: Sequelize.ENUM("open", "resolved"),
        allowNull: false,
        defaultValue: "open",
      },
      resolved_by: {
        type: Sequelize.INTEGER,
        allowNull: true,
        comment: "Moderator who resolved the report",
      },
      resolved_at: {
        type: Sequelize.DATE,
        allowNull: true,
      },
      creado: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal("CURRENT_TIMESTAMP"),
      },
      actualizado: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal(
          "CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP"
        ),
      },
    });

    // MySQL unique indexes ignore rows with NULL members. These two partial
    // unique pairs therefore enforce one report per user per post/comment
    // while still allowing exactly-one-target rows in the same table.
    await queryInterface.addIndex(
      "community_reports",
      ["reporter_id", "post_id"],
      { unique: true, name: "uq_community_reports_reporter_post" }
    );
    await queryInterface.addIndex(
      "community_reports",
      ["reporter_id", "comment_id"],
      { unique: true, name: "uq_community_reports_reporter_comment" }
    );
    // Queue lookups count and fetch open reports by target.
    await queryInterface.addIndex("community_reports", ["post_id", "status"], {
      name: "idx_community_reports_post_status",
    });
    await queryInterface.addIndex(
      "community_reports",
      ["comment_id", "status"],
      { name: "idx_community_reports_comment_status" }
    );

    // Target FKs intentionally omit ON UPDATE CASCADE: MySQL rejects that
    // referential action on columns referenced by the CHECK constraints below.
    // Community/user ids are immutable, so the default restrict action is enough.
    await queryInterface.addConstraint("community_reports", {
      fields: ["post_id"],
      type: "foreign key",
      name: "fk_community_reports_post",
      references: { table: "community_posts", field: "id" },
      onDelete: "CASCADE",
    });
    await queryInterface.addConstraint("community_reports", {
      fields: ["comment_id"],
      type: "foreign key",
      name: "fk_community_reports_comment",
      references: { table: "community_comments", field: "id" },
      onDelete: "CASCADE",
    });
    await queryInterface.addConstraint("community_reports", {
      fields: ["reporter_id"],
      type: "foreign key",
      name: "fk_community_reports_reporter",
      references: { table: "usuarios", field: "id" },
      onDelete: "CASCADE",
    });
    await queryInterface.addConstraint("community_reports", {
      fields: ["resolved_by"],
      type: "foreign key",
      name: "fk_community_reports_resolver",
      references: { table: "usuarios", field: "id" },
      onDelete: "SET NULL",
    });

    // MySQL 8 enforces CHECK constraints. The service validates the same
    // invariant; this is the database-level backstop.
    await queryInterface.sequelize.query(
      targetCheckSql(
        "community_reports",
        "ck_community_reports_exactly_one_target"
      )
    );

    await queryInterface.createTable("community_moderation_actions", {
      id: {
        type: Sequelize.INTEGER.UNSIGNED,
        primaryKey: true,
        autoIncrement: true,
      },
      post_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        comment: "Moderated post; mutually exclusive with comment_id",
      },
      comment_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        comment: "Moderated comment; mutually exclusive with post_id",
      },
      action: {
        type: Sequelize.ENUM("hide", "unhide"),
        allowNull: false,
      },
      moderator_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        comment: "Moderator who performed the action",
      },
      reason: {
        type: Sequelize.STRING(255),
        allowNull: true,
      },
      creado: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal("CURRENT_TIMESTAMP"),
      },
      actualizado: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal(
          "CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP"
        ),
      },
    });

    // Moderation history is normally read for one target, newest first.
    await queryInterface.addIndex(
      "community_moderation_actions",
      ["post_id", "creado"],
      { name: "idx_community_moderation_actions_post" }
    );
    await queryInterface.addIndex(
      "community_moderation_actions",
      ["comment_id", "creado"],
      { name: "idx_community_moderation_actions_comment" }
    );
    await queryInterface.addIndex(
      "community_moderation_actions",
      ["moderator_id", "creado"],
      { name: "idx_community_moderation_actions_moderator" }
    );

    await queryInterface.addConstraint("community_moderation_actions", {
      fields: ["post_id"],
      type: "foreign key",
      name: "fk_community_moderation_actions_post",
      references: { table: "community_posts", field: "id" },
      onDelete: "CASCADE",
    });
    await queryInterface.addConstraint("community_moderation_actions", {
      fields: ["comment_id"],
      type: "foreign key",
      name: "fk_community_moderation_actions_comment",
      references: { table: "community_comments", field: "id" },
      onDelete: "CASCADE",
    });
    await queryInterface.addConstraint("community_moderation_actions", {
      fields: ["moderator_id"],
      type: "foreign key",
      name: "fk_community_moderation_actions_moderator",
      references: { table: "usuarios", field: "id" },
      onDelete: "CASCADE",
    });

    await queryInterface.sequelize.query(
      targetCheckSql(
        "community_moderation_actions",
        "ck_community_moderation_actions_exactly_one_target"
      )
    );
  },

  down: async (queryInterface, Sequelize) => {
    await queryInterface.dropTable("community_moderation_actions");
    await queryInterface.dropTable("community_reports");
  },
};
