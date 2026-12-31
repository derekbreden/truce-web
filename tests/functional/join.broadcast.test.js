const path = require("path")
const {
	setupTestEnvironment,
} = require("../testSetupHelpers.js")
const { assertEquals, runTests } = require("../testRunUtils.js")

const newVisitor = (window) => {
	window.localStorage.removeItem("trucev1:session_uuid")
	window.localStorage.removeItem("trucev1:agreed")
	window.localStorage.removeItem("trucev1:last_root_path")
}

const tests = {
	testPublicJsonFiltersSensitiveAndAutomatedRows: async () => {
		const statements = [
			["DELETE FROM joins", []],
			[
				`INSERT INTO joins (user_id, app, place, network, device, referrer, again, automated, create_date) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
				[1, "", "Lincoln, Nebraska, United States", "Secret ISP", "Chrome on Mac", "https://private.example/secret", 0, 0, "2025-05-01T12:00:00.000Z"],
			],
			[
				// Rapid repeat within 15 seconds — collapsed in public feed
				`INSERT INTO joins (user_id, app, place, network, device, referrer, again, automated, create_date) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
				[1, "", "Lincoln, Nebraska, United States", "Secret ISP", "Chrome on Mac", "", 1, 0, "2025-05-01T12:00:05.000Z"],
			],
			[
				// Automated browser — excluded from public feed
				`INSERT INTO joins (user_id, app, place, network, device, referrer, again, automated, create_date) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
				[null, "", "Botville, Virginia, United States", "Cloud ASN", "Headless", "", 0, 1, "2025-05-01T12:05:00.000Z"],
			],
			[
				// iPhone app — no place exposed
				`INSERT INTO joins (user_id, app, place, network, device, referrer, again, automated, create_date) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
				[null, "iPhone app", "Should Not Leak", "", "", "", 0, 0, "2025-05-01T12:10:00.000Z"],
			],
			[
				// International place keeps country
				`INSERT INTO joins (user_id, app, place, network, device, referrer, again, automated, create_date) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
				[null, "", "London, England, United Kingdom", "BT", "Safari on iPhone", "", 0, 0, "2025-05-01T12:15:00.000Z"],
			],
		]

		const window = await setupTestEnvironment({
			sql_statements_to_execute: statements,
			beforeParse: newVisitor,
		})

		const response = await window.fetch("/joins.json?limit=10", { method: "GET" })
		const data = await response.json()
		const serialized = JSON.stringify(data)

		assertEquals(3, data.joins.length, "Should return 3 distinct non-automated joins")
		assertEquals("London, England, United Kingdom", data.joins[0].place, "Newest non-US place keeps country")
		assertEquals("iPhone app", data.joins[1].app, "App join keeps app label")
		assertEquals("", data.joins[1].place, "App join exposes no place")
		assertEquals("Lincoln, Nebraska", data.joins[2].place, "US place shortens to city and state")
		assertEquals(false, serialized.includes("Secret ISP"), "Public JSON must never leak network")
		assertEquals(false, serialized.includes("Chrome on Mac"), "Public JSON must never leak device")
		assertEquals(false, serialized.includes("private.example"), "Public JSON must never leak referrer")
		assertEquals(false, serialized.includes("Botville"), "Public JSON must exclude automated presses")
		assertEquals("IP Geolocation by DB-IP", data.attribution, "Should carry DB-IP attribution")
	},

	testWelcomeBottomAndInfiniteScroll: async () => {
		const statements = [["DELETE FROM joins", []]]
		for (let i = 1; i <= 45; i++) {
			const ts = new Date(Date.parse("2025-05-01T00:00:00.000Z") + i * 60 * 1000).toISOString()
			statements.push([
				`INSERT INTO joins (app, place, network, device, referrer, automated, create_date) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
				["", `Town ${i}, Nebraska, United States`, "", "", "", 0, ts],
			])
		}

		const window = await setupTestEnvironment({
			sql_statements_to_execute: statements,
			beforeParse: newVisitor,
		})
		const { $ } = window
		await new Promise((resolve) => setTimeout(resolve, 20))

		assertEquals(30, $("join-trail[bottom] join-row").length, "Welcome page should load first 30 joins")
		assertEquals("Town 45, Nebraska", $("join-trail[bottom] join-row:first-child span[place]").textContent.trim(), "Newest join should be first")
		assertEquals("IP Geolocation by DB-IP", $("join-trail[bottom] join-credit a").textContent.trim(), "DB-IP credit should be shown")

		// Scroll past the bottom to load older joins
		const wrapper = $("main-content-wrapper[active]")
		wrapper.scrollHeight = 2000
		wrapper.clientHeight = 500
		wrapper.scrollTop = 1400
		wrapper.dispatchEvent(new window.Event("scroll"))
		await new Promise((resolve) => setTimeout(resolve, 20))

		assertEquals(45, $("join-trail[bottom] join-row").length, "Scrolling should load remaining 15 older joins")
		assertEquals("Town 1, Nebraska", $("join-trail[bottom] join-row:last-child span[place]").textContent.trim(), "Oldest join should sit at the bottom")
	},

	testStandaloneJoinsPageAndLiveBroadcast: async () => {
		const statements = [
			["DELETE FROM joins", []],
			[
				`INSERT INTO joins (app, place, network, device, referrer, automated, create_date) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
				["", "Omaha, Nebraska, United States", "", "", "", 0, "2025-05-01T10:00:00.000Z"],
			],
		]

		const window = await setupTestEnvironment({
			url: "http://localhost/joins",
			sql_statements_to_execute: statements,
			beforeParse: newVisitor,
		})
		const { $, state } = window
		await new Promise((resolve) => setTimeout(resolve, 20))

		assertEquals("/joins", state.path, "Standalone /joins page should open without requiring Join first")
		assertEquals("Joins", $("h2").textContent.trim(), "Should show Joins heading")
		assertEquals("How this broadcast works", $("join-how summary").textContent.trim(), "Should include quiet explanation disclosure")
		assertEquals("Omaha, Nebraska", $("join-trail[page] join-row span[place]").textContent.trim(), "Should render existing join")

		// Simulate a live broadcast arriving over SSE/WebSocket
		const joins = require("../../server/joins.js")
		const received_sse = []
		const mock_req = { on: () => {} }
		const mock_res = {
			statusCode: 200,
			setHeader: () => {},
			write: (chunk) => received_sse.push(chunk),
			on: () => {},
		}
		joins.subscribe(mock_req, mock_res)
		joins.broadcast(
			{ id: 999, place: "Papillion, Nebraska", app: "", create_date: "2025-05-01T15:41:00.000Z" },
			(message, options) => {
				if (options.joins) {
					state.ws.triggerMessage(message)
				}
			},
		)

		assertEquals(true, received_sse.some((chunk) => chunk.includes("event: join") && chunk.includes("Papillion, Nebraska")), "SSE stream should receive live join event")
		assertEquals(2, $("join-trail[page] join-row").length, "Live broadcast should prepend new join row")
		assertEquals("Papillion, Nebraska", $("join-trail[page] join-row:first-child span[place]").textContent.trim(), "New live join should appear at the top")
	},
}

runTests(path.basename(__filename), Object.values(tests))
