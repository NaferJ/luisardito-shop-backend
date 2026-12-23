"use strict";

module.exports = {
  up: async (queryInterface, Sequelize) => {
    await queryInterface.changeColumn("community_posts", "title", {
      type: Sequelize.STRING(200),
      allowNull: true,
      comment: "Título opcional del post",
    });
  },

  down: async (queryInterface, Sequelize) => {
    // Titleless rows get a body-derived title so the NOT NULL restore cannot
    // fail on existing data.
    await queryInterface.sequelize.query(
      "UPDATE community_posts SET title = LEFT(body, 200) WHERE title IS NULL"
    );
    await queryInterface.changeColumn("community_posts", "title", {
      type: Sequelize.STRING(200),
      allowNull: false,
      comment: "Título del post",
    });
  },
};
