const { handleMzApi } = require("./_handler.cjs");

module.exports = async function handler(req, res) {
  return handleMzApi(req, res);
};
