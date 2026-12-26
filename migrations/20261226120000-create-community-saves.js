"use strict";

module.exports = {
  up: async (queryInterface, Sequelize) => {
    await queryInterface.createTable("community_saves", {
      id: {
        type: Sequelize.INTEGER.UNSIGNED,
        primaryKey: true,
        autoIncrement: true,
      },
      post_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        comment: "Saved post",
      },
      usuario_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        comment: "User who saved the post",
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

    // The unique pair is the idempotency guard for concurrent save toggles.
    // It also supports per-post count lookups because post_id is its prefix.
    await queryInterface.addIndex(
      "community_saves",
      ["post_id", "usuario_id"],
      { unique: true, name: "uq_community_saves_post_user" }
    );
    // The saved-posts list is always read by viewer, newest save first.
    await queryInterface.addIndex("community_saves", ["usuario_id", "creado"], {
      name: "idx_community_saves_user_creado",
    });

    // Named constraints keep the schema deterministic and match the cascade
    // behavior declared on the models. The indexes above already cover both
    // foreign-key prefixes, so MySQL does not need duplicate implicit indexes.
    await queryInterface.addConstraint("community_saves", {
      fields: ["post_id"],
      type: "foreign key",
      name: "fk_community_saves_post",
      references: { table: "community_posts", field: "id" },
      onDelete: "CASCADE",
      onUpdate: "CASCADE",
    });
    await queryInterface.addConstraint("community_saves", {
      fields: ["usuario_id"],
      type: "foreign key",
      name: "fk_community_saves_usuario",
      references: { table: "usuarios", field: "id" },
      onDelete: "CASCADE",
      onUpdate: "CASCADE",
    });
  },

  down: async (queryInterface, Sequelize) => {
    await queryInterface.dropTable("community_saves");
  },
};
