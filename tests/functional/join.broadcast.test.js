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
	testPublicJsonFiltersSensitiveTownSecondsAndIds: async () => {
		const statements = [
			["DELETE FROM joins", []],
			[
				`INSERT INTO joins (user_id, app, place, network, device, referrer, again, automated, create_date) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
				[1, "", "Lincoln, Nebraska, United States", "Secret ISP", "Chrome on Mac", "https://private.example/secret", 0, 0, "2025-05-01T12:00:47.823Z"],
			],
			[
				// Rapid repeat within 15 seconds from same town — collapsed in public feed
				`INSERT INTO joins (user_id, app, place, network, device, referrer, again, automated, create_date) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
				[1, "", "Lincoln, Nebraska, United States", "Secret ISP", "Chrome on Mac", "", 1, 0, "2025-05-01T12:00:52.100Z"],
			],
			[
				// Automated browser — excluded from public feed
				`INSERT INTO joins (user_id, app, place, network, device, referrer, again, automated, create_date) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
				[null, "", "Botville, Virginia, United States", "Cloud ASN", "Headless", "", 0, 1, "2025-05-01T12:05:11.456Z"],
			],
			[
				// iPhone app — no place exposed
				`INSERT INTO joins (user_id, app, place, network, device, referrer, again, automated, create_date) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
				[null, "iPhone app", "Should Not Leak", "", "", "", 0, 0, "2025-05-01T12:10:33.999Z"],
			],
			[
				// 2-part city + country drops the city to stay fail-safe
				`INSERT INTO joins (user_id, app, place, network, device, referrer, again, automated, create_date) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
				[null, "", "Dublin, Ireland", "Eir", "Safari on iPhone", "", 0, 0, "2025-05-01T12:12:19.250Z"],
			],
			[
				// International 3-part place drops the city and keeps region + country
				`INSERT INTO joins (user_id, app, place, network, device, referrer, again, automated, create_date) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
				[null, "", "London, England, United Kingdom", "BT", "Safari on iPhone", "", 0, 0, "2025-05-01T12:15:58.777Z"],
			],
		]

		const window = await setupTestEnvironment({
			sql_statements_to_execute: statements,
			beforeParse: newVisitor,
		})

		const response = await window.fetch("/joins.json?limit=10", { method: "GET" })
		const data = await response.json()
		const serialized = JSON.stringify(data)

		assertEquals(4, data.joins.length, "Should return 4 distinct non-automated joins")
		assertEquals("England, United Kingdom", data.joins[0].place, "3-part international place drops city")
		assertEquals("Ireland", data.joins[1].place, "2-part city+country drops city to country only")
		assertEquals("iPhone app", data.joins[2].app, "App join keeps app label")
		assertEquals("", data.joins[2].place, "App join exposes no place")
		assertEquals("Nebraska, United States", data.joins[3].place, "US place drops town and keeps state + country")
		assertEquals("2025-05-01T12:00:00.000Z", data.joins[3].create_date, "Public timestamp truncates seconds and milliseconds")
		assertEquals(true, /^[0-9a-f]{16}$/.test(data.joins[0].id), "Public id must be an opaque 16-hex token, never sequential join_id")
		assertEquals(null, data.next_before, "No cursor returned when has_more is false")
		assertEquals(false, serialized.includes("Lincoln"), "Public JSON must never leak US town")
		assertEquals(false, serialized.includes("Dublin"), "Public JSON must never leak 2-part city")
		assertEquals(false, serialized.includes("London"), "Public JSON must never leak international city")
		assertEquals(false, serialized.includes("Secret ISP"), "Public JSON must never leak network")
		assertEquals(false, serialized.includes("Chrome on Mac"), "Public JSON must never leak device")
		assertEquals(false, serialized.includes("private.example"), "Public JSON must never leak referrer")
		assertEquals(false, serialized.includes("Botville"), "Public JSON must exclude automated presses")
		assertEquals("IP Geolocation by DB-IP", data.attribution, "Should carry DB-IP attribution")

		// Reject raw numeric cursor probes so sequential join_id enumeration fails closed
		const probe = await window.fetch("/joins.json?limit=10&before=99", { method: "GET" })
		const probe_data = await probe.json()
		assertEquals(0, probe_data.joins.length, "Numeric before probe must return no rows")
		assertEquals(false, probe_data.has_more, "Numeric before probe must set has_more false")
	},

	testWelcomeBottomAndOpaqueCursorScroll: async () => {
		const statements = [["DELETE FROM joins", []]]
		for (let i = 1; i <= 45; i++) {
			const ts = new Date(Date.parse("2025-05-01T00:00:00.000Z") + i * 60 * 1000).toISOString()
			statements.push([
				`INSERT INTO joins (app, place, network, device, referrer, automated, create_date) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
				["", `Town ${i}, State ${i}, United States`, "", "", "", 0, ts],
			])
		}

		const window = await setupTestEnvironment({
			sql_statements_to_execute: statements,
			beforeParse: newVisitor,
		})
		const { $ } = window
		await new Promise((resolve) => setTimeout(resolve, 20))

		assertEquals(30, $("join-trail[bottom] join-row").length, "Welcome page should load first 30 joins")
		assertEquals("State 45, United States", $("join-trail[bottom] join-row:first-child span[place]").textContent.trim(), "Newest join should be first without town")
		assertEquals("IP Geolocation by DB-IP", $("join-trail[bottom] join-credit a").textContent.trim(), "DB-IP credit should be shown")

		// Scroll past the bottom to load older joins via opaque cursor
		const wrapper = $("main-content-wrapper[active]")
		wrapper.scrollHeight = 2000
		wrapper.clientHeight = 500
		wrapper.scrollTop = 1400
		wrapper.dispatchEvent(new window.Event("scroll"))
		await new Promise((resolve) => setTimeout(resolve, 20))

		assertEquals(45, $("join-trail[bottom] join-row").length, "Scrolling should load remaining 15 older joins")
		assertEquals("State 1, United States", $("join-trail[bottom] join-row:last-child span[place]").textContent.trim(), "Oldest join should sit at the bottom")
	},

	testStandaloneJoinsPageIsCookieFreeAndBroadcastsLive: async () => {
		const statements = [
			["DELETE FROM joins", []],
			[
				`INSERT INTO joins (app, place, network, device, referrer, automated, create_date) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
				["", "Omaha, Nebraska, United States", "", "", "", 0, "2025-05-01T10:00:42.500Z"],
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
		window.dispatchEvent(new window.Event("load"))
		window.dispatchEvent(new window.Event("focus"))
		await new Promise((resolve) => setTimeout(resolve, 20))
		assertEquals(null, window.localStorage.getItem("trucev1:session_uuid"), "Visiting /joins as a fresh reader must not create a session")
		assertEquals("Joins", $("h2").textContent.trim(), "Should show Joins heading")
		assertEquals(true, $("join-how").textContent.includes("We threw your address away, and someone might still know it was you"), "Should carry the honest soft lesson")
		assertEquals("Nebraska, United States", $("join-trail[page] join-row span[place]").textContent.trim(), "Should render coarse region only")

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
			{ id: "a1b2c3d4e5f60708", place: "Oregon, United States", app: "", create_date: "2025-05-01T15:41:00.000Z" },
			(message, options) => {
				if (options.joins) {
					state.ws.triggerMessage(message)
				}
			},
		)

		assertEquals(true, received_sse.some((chunk) => chunk.includes("event: join") && chunk.includes("Oregon, United States")), "SSE stream should receive live join event")
		assertEquals(2, $("join-trail[page] join-row").length, "Live broadcast should prepend new join row")
		assertEquals("Oregon, United States", $("join-trail[page] join-row:first-child span[place]").textContent.trim(), "New live join should appear at the top")
	},
}

runTests(path.basename(__filename), Object.values(tests))
