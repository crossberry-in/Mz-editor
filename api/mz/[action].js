const { handleMzApi } = require("../../lib/mz-api.cjs");

module.exports = async function handler(req, res) {
  return handleMzApi(req, res);
};
