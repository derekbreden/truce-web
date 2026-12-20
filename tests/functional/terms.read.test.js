const path = require("path")
const {
	setupTestEnvironment,
} = require("../testSetupHelpers.js")
const { assertEquals, runTests } = require("../testRunUtils.js")

const tests = {
	testTermsForNewVisitor: async () => {
		const window = await setupTestEnvironment({
			url: "http://localhost/terms",
			beforeParse: (window) => {
				window.localStorage.removeItem("trucev1:session_uuid")
				window.localStorage.removeItem("trucev1:agreed")
				window.localStorage.removeItem("trucev1:has_visited_posts")
				window.localStorage.removeItem("trucev1:last_root_path")
			},
		})
		const { $, state } = window
		await new Promise((resolve) => setTimeout(resolve, 20))

		assertEquals("/terms", state.path, "Should keep /terms path for new visitor")
		assertEquals(
			"Terms and conditions",
			$("h2[welcome] span").textContent.trim(),
			"Should render Terms and conditions heading on /terms",
		)
	},
	testTermsForReturningVisitor: async () => {
		const window = await setupTestEnvironment({
			url: "http://localhost/terms",
			beforeParse: (window) => {
				window.localStorage.setItem("trucev1:agreed", "true")
				window.localStorage.setItem("trucev1:has_visited_posts", "true")
				window.localStorage.setItem("trucev1:last_root_path", "/posts")
			},
		})
		const { $, state } = window
		await new Promise((resolve) => setTimeout(resolve, 20))

		assertEquals("/terms", state.path, "Should stay on /terms for returning visitor")
		assertEquals(
			"Terms and conditions",
			$("h2[welcome] span").textContent.trim(),
			"Should still render Terms and conditions heading on /terms",
		)
	},
}

runTests(path.basename(__filename), Object.values(tests))
