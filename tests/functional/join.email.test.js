const path = require("path")
const {
	setupTestEnvironment,
} = require("../testSetupHelpers.js")
const { assertEquals, runTests } = require("../testRunUtils.js")

const safari_on_iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1"

// A visitor who has never pressed "Join the Discussion"
const newVisitor = (window) => {
	window.localStorage.removeItem("trucev1:session_uuid")
	window.localStorage.removeItem("trucev1:agreed")
	window.localStorage.removeItem("trucev1:last_root_path")
}

// What Render's proxy and the browser add to each request before the server sees it
const sendHeaders = (window, headers) => {
	const createMockReqRes = window.createMockReqRes
	window.createMockReqRes = (body, fetch_headers, url) =>
		createMockReqRes(body, { ...fetch_headers, ...headers }, url)
}

// The page the visitor followed a link from
const cameFrom = (window, referrer) => {
	Object.defineProperty(window.document, "referrer", { value: referrer })
}

const tests = {
	testJoinOnTheWebsite: async () => {
		const window = await setupTestEnvironment({
			beforeParse: (window) => {
				newVisitor(window)
				sendHeaders(window, {
					"cf-connecting-ip": "203.0.113.7",
					"user-agent": safari_on_iphone,
				})
				cameFrom(window, "https://example.com/?a=1&b=<2>")
			},
		})
		const { $ } = window

		$("a[big][href=\"/posts\"]").click()
		await new Promise((resolve) => setTimeout(resolve, 50))

		assertEquals("User A's Post", $("post:nth-child(1) h2").textContent.trim(), "Should see the posts after joining")
		assertEquals(1, global.test_join_emails_sent.length, "Should send one email for one press")
		assertEquals(
			"Someone pressed Join: Lincoln, Nebraska, 7:00 PM",
			global.test_join_emails_sent[0].subject,
			"Subject should name the place and the time",
		)
		assertEquals(
			[
				"Someone pressed \"Join the Discussion\" on truce.net.",
				"",
				"When: Saturday, May 31 at 7:00 PM CDT",
				"Where: Lincoln, Nebraska, United States",
				"Network: Example Fiber",
				"Using: Safari on iPhone",
				"Came from: https://example.com/?a=1&b=<2>",
				"",
				"IP Geolocation by DB-IP: https://db-ip.com",
			].join("\n"),
			global.test_join_emails_sent[0].text,
			"Email should say when, where, on what network, using what and from which page",
		)
		assertEquals(
			true,
			global.test_join_emails_sent[0].html.includes("<td style=\"padding:2px 0\">https://example.com/?a=1&amp;b=&lt;2&gt;</td>"),
			"Email should not let a linking page write its own HTML",
		)
		assertEquals(
			false,
			JSON.stringify(global.test_join_emails_sent[0]).includes("203.0.113.7"),
			"Email should not carry the address itself",
		)
	},
	testJoinInTheIphoneApp: async () => {
		const window = await setupTestEnvironment({
			beforeParse: (window) => {
				newVisitor(window)
				sendHeaders(window, {
					"cf-connecting-ip": "203.0.113.7",
					"user-agent": `${safari_on_iphone} PWAShell Truce.3`,
				})
			},
		})
		const { $ } = window

		$("a[big][href=\"/posts\"]").click()
		await new Promise((resolve) => setTimeout(resolve, 50))

		assertEquals(
			"Someone pressed Join in the iPhone app, 7:00 PM",
			global.test_join_emails_sent[0].subject,
			"Subject should name the iPhone app",
		)
		assertEquals(
			[
				"Someone pressed \"Join the Discussion\" on truce.net.",
				"",
				"When: Saturday, May 31 at 7:00 PM CDT",
				"Where: In the iPhone app",
			].join("\n"),
			global.test_join_emails_sent[0].text,
			"Email from the iPhone app should say only that it was pressed and when",
		)
	},
	testJoinInTheAndroidApp: async () => {
		const window = await setupTestEnvironment({
			beforeParse: (window) => {
				newVisitor(window)
				sendHeaders(window, {
					"cf-connecting-ip": "203.0.113.7",
				})
				cameFrom(window, "android-app://net.truce.twa/")
			},
		})
		const { $ } = window

		$("a[big][href=\"/posts\"]").click()
		await new Promise((resolve) => setTimeout(resolve, 50))

		assertEquals(
			"Someone pressed Join in the Android app, 7:00 PM",
			global.test_join_emails_sent[0].subject,
			"Subject should name the Android app",
		)
		assertEquals(
			[
				"Someone pressed \"Join the Discussion\" on truce.net.",
				"",
				"When: Saturday, May 31 at 7:00 PM CDT",
				"Where: In the Android app",
			].join("\n"),
			global.test_join_emails_sent[0].text,
			"Email from the Android app should say only that it was pressed and when",
		)
	},
	testJoinAgainWhileSignedIn: async () => {
		const window = await setupTestEnvironment({
			url: "http://localhost/terms",
			beforeParse: (window) => {
				sendHeaders(window, {
					"cf-connecting-ip": "198.51.100.9",
					"user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36",
				})
			},
		})
		const { $ } = window
		await new Promise((resolve) => setTimeout(resolve, 20))

		$("a[big][href=\"/posts\"]").click()
		await new Promise((resolve) => setTimeout(resolve, 50))

		assertEquals(
			"Someone pressed Join, 7:00 PM",
			global.test_join_emails_sent[0].subject,
			"Subject should give the time alone when the place is not known",
		)
		assertEquals(
			[
				"Someone pressed \"Join the Discussion\" on truce.net.",
				"",
				"When: Saturday, May 31 at 7:00 PM CDT",
				"Where: Not known",
				"Using: Chrome on Mac",
				"Signed in as: User A",
				"Before: This browser had pressed it before",
			].join("\n"),
			global.test_join_emails_sent[0].text,
			"Email should say who was signed in and that the browser had joined before",
		)
	},
	testJoinsWaitWhileMailIsRefused: async () => {
		// The server reports each refusal in its log
		const console_error = console.error
		console.error = () => {}

		const first_window = await setupTestEnvironment({
			beforeParse: newVisitor,
		})
		global.test_join_email_refused = true
		first_window.$("a[big][href=\"/posts\"]").click()
		await new Promise((resolve) => setTimeout(resolve, 50))
		console.error = console_error

		assertEquals(0, global.test_join_emails_sent.length, "Should send nothing while mail is refused")

		const second_window = await setupTestEnvironment({
			beforeParse: (window) => {
				newVisitor(window)
				sendHeaders(window, {
					"cf-connecting-ip": "203.0.113.7",
					"user-agent": safari_on_iphone,
				})
			},
		})
		second_window.$("a[big][href=\"/posts\"]").click()
		await new Promise((resolve) => setTimeout(resolve, 50))

		assertEquals(1, global.test_join_emails_sent.length, "Should send the waiting press with the new one")
		assertEquals(
			"Join was pressed 2 times, the last at 7:00 PM",
			global.test_join_emails_sent[0].subject,
			"Subject should count the presses",
		)
		assertEquals(
			[
				"\"Join the Discussion\" was pressed 2 times on truce.net.",
				"",
				"When: Saturday, May 31 at 7:00 PM CDT",
				"Where: Not known",
				"",
				"When: Saturday, May 31 at 7:00 PM CDT",
				"Where: Lincoln, Nebraska, United States",
				"Network: Example Fiber",
				"Using: Safari on iPhone",
				"",
				"IP Geolocation by DB-IP: https://db-ip.com",
			].join("\n"),
			global.test_join_emails_sent[0].text,
			"Email should list the press that waited and then the new one",
		)
	},
	testAFloodIsOneEmail: async () => {
		// 60 presses are already waiting, as if software had held the button down
		const statements = []
		for (let i = 0; i < 60; i++) {
			statements.push([
				`INSERT INTO joins (app, place, network, device, referrer) VALUES ($1, $2, $3, $4, $5)`,
				["", "", "", "", ""],
			])
		}
		const window = await setupTestEnvironment({
			sql_statements_to_execute: statements,
			beforeParse: newVisitor,
		})
		const { $ } = window

		$("a[big][href=\"/posts\"]").click()
		await new Promise((resolve) => setTimeout(resolve, 50))

		assertEquals(1, global.test_join_emails_sent.length, "Should send one email for all that were waiting")
		assertEquals(
			"Join was pressed 61 times, the last at 7:00 PM",
			global.test_join_emails_sent[0].subject,
			"Subject should count every press",
		)
		assertEquals(
			"\"Join the Discussion\" was pressed 61 times on truce.net. The first 50 are below.",
			global.test_join_emails_sent[0].text.split("\n")[0],
			"Email should say how many there were and how many it shows",
		)
		assertEquals(
			50,
			global.test_join_emails_sent[0].text.split("When: ").length - 1,
			"Email should list the first 50",
		)

		const next_window = await setupTestEnvironment({
			beforeParse: newVisitor,
		})
		next_window.$("a[big][href=\"/posts\"]").click()
		await new Promise((resolve) => setTimeout(resolve, 50))

		assertEquals(
			"Someone pressed Join, 7:00 PM",
			global.test_join_emails_sent[0].subject,
			"The next press should get an email of its own",
		)
	},
}

runTests(path.basename(__filename), Object.values(tests))
