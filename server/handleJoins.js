const joins = require("./joins")

// Public read-only endpoints for the live Join broadcast:
//   GET /joins.json?before=<id>&limit=<n>   paged public history (place + time only)
//   GET /joins/stream                       live Server-Sent Events stream
module.exports = async (req, res) => {
	const url = new URL(req.url || "/joins.json", "http://localhost")
	const pathname = url.pathname

	res.setHeader("Access-Control-Allow-Origin", "*")
	res.setHeader("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS")

	if (req.method === "OPTIONS") {
		res.statusCode = 204
		res.end()
		return
	}

	if (req.method && req.method !== "GET" && req.method !== "HEAD") {
		res.statusCode = 405
		res.setHeader("Allow", "GET, HEAD, OPTIONS")
		res.end()
		return
	}

	if (pathname === "/joins/stream") {
		joins.subscribe(req, res)
		return
	}

	try {
		const data = await joins.listPublic({
			before: url.searchParams.get("before"),
			limit: url.searchParams.get("limit"),
		})
		res.statusCode = 200
		res.setHeader("Content-Type", "application/json; charset=utf-8")
		res.setHeader("Cache-Control", "no-cache")
		res.end(req.method === "HEAD" ? "" : JSON.stringify(data))
	} catch (error) {
		console.error("Joins list error", error.message)
		res.statusCode = 500
		res.setHeader("Content-Type", "application/json; charset=utf-8")
		res.end(JSON.stringify({ error: "Database error" }))
	}
}
