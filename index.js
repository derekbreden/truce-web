// Server
const pool = require("./server/pool")
const email = require("./server/email")
const ai = require("./server/ai")
const schema = require("./server/schema")
const geo = require("./server/geo")
const joins = require("./server/joins")
const server = require("./server/server")

// Init
;(async () => {
	pool.init()
	email.init()
	ai.init()
	await schema.init()
	geo.init()
	joins.init()
	await server.init()
})()
