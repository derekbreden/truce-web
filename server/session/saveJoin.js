const joins = require("../joins")

module.exports = async (req, res) => {
	if (!res.writableEnded && req.body.join) {
		await joins.record(req)
		res.end(
			JSON.stringify({
				success: true,
			}),
		)
	}
}
