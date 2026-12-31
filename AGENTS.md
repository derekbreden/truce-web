# Agent instructions

## Documentation

Read `docs/index.md` first for standards, architecture, API reference, and CSS-UI guides before changing an unfamiliar area.

## Completing changes & deployment

- For every requested repository change, finish the implementation, run the appropriate checks, commit the task's changes, and push to `origin/main` in the same task.
- Fetch `origin/main` before editing and reconcile an outdated checkout with the current code, preserving existing work.
- Stage only files belonging to the task. Preserve unrelated changes and never force-push or rewrite shared history.
- If the remote advances before a push, reconcile the changes and rerun affected checks before pushing.
- `render.yaml` and `Dockerfile` auto-deploy `main` to Render (`truce-web` with managed Postgres 16 `truce-db`). Report the commit, push result, and validation outcome; a successful push alone does not confirm a completed deployment.

## Development commands

```bash
npm test                               # Run full JSDOM test suite (~8 seconds)
npm test reply.create.test.js          # Run specific test file

npm test capture                       # Run all tests with visual capture in tests/capture/
npm test notifications.simple capture  # Run specific test with visual capture
npm test message conversation capture  # Run multiple tests with visual capture

npm run capture-diff                   # Diff screenshots against tests/capture-baseline/ into tests/capture-diff/
npm run lint                           # Run ESLint across JS files (keep diffs scoped to changed files)
```

Run `npm test` before pushing code changes. Run ESLint on changed JavaScript files without modifying unrelated files.

## Project architecture

### Core structure
Node.js social media platform:
- **Server**: Custom HTTP server (`server/server.js`, `server/handleSession.js`) with PostgreSQL (`server/schema.js`, `server/pool.js`)
- **Client**: Non-standard module system using server-side includes concatenated in `index.html`
- **Real-time**: WebSocket integration (`server/websocket.js`, `client/websocket.js`)
- **Integrations**: OpenAI content moderation (`server/ai.js`, `server/prompts.js`), web/Firebase push (`server/push.js`, `server/firebase.js`), email (`server/email.js`), an e-mail and public live broadcast for each press of "Join the Discussion" with its place (`server/joins.js`, `server/handleJoins.js`, `server/geo.js`, sent by the Cloudflare Worker in `mail/`)

### Client-side architecture (critical)
- All `client/*.js` files are included via server-side includes in `index.html` in dependency order and concatenated into a single `<script>` block by `server/server.js`.
- All `const`/`let` declarations are globally scoped across client files; there are no traditional module imports/exports on the client.
- Add new client files to `index.html` in dependency order.

### Flint.js DOM library (`client/flint.js`)
- jQuery-like `$()` selector function returning a single element or a NodeList with `.length`.
- Indentation-based template syntax with `$1`, `$2` placeholders.

### Session middleware pattern (`server/session/*.js`)
All server API actions run through `/session` middleware handlers:
```javascript
module.exports = async (req, res) => {
	if (!res.writableEnded && req.session.user_id && req.body.data) {
		// Handle request logic
		res.end(JSON.stringify({ success: true }))
	}
}
```

### CSS architecture (`client/css/`)
- Read header comments in `client/css/attributes/` files before editing styles.
- Organized as `foundation` -> `layout` -> `attributes` -> `features` -> `interactions`.
- Uses custom HTML elements (`<posts>`, `<conversation>`, `<message>`) and semantic attributes (`[muted]`, `[ellipsis]`, `[center]`) with CSS design tokens instead of CSS classes.
- Use `rg "[attribute]"` to find usage examples across the codebase.

### Test architecture
Full client/server application simulation in JSDOM (`tests/testSetupHelpers.js`, `tests/testSqliteSetup.js`, `tests/testRunUtils.js`): external dependencies are mocked while 100% of client and server code executes normally in memory with concurrent isolated sessions, real image processing, WebSockets, and database queries.

## Code conventions

- **Indentation & punctuation**: Tabs, double quotes `"string"`, no JavaScript semicolons.
- **Naming**: `camelCase` for functions, `snake_case` for variables, `$`-prefixed variables for DOM elements (`const $button = $("button")`).
- **Idioms**: Arrow functions (`const func = () => {}`), `.includes()` instead of `.indexOf() === -1`, `path.split("/")[index]` for path extraction, `Number()` instead of `parseInt()`.
- **Follow existing patterns**: Before naming a variable, adding a function, or implementing a flow, search for similar code and trace the full client -> HTTP -> server path end-to-end so new code matches the repo's idioms.
- **DRY vs. readability**: Abstract when 20+ lines repeat identically 3+ times and the abstraction is clearer to debug; keep duplication when functions serve different purposes, appear only twice, or abstraction adds indirection.

## Testing and debugging

### Visual screenshot capture
`npm test capture` and `npm test <name> capture` save `{testname}-{function}.png` screenshots to `tests/capture/` (git-ignored, cleared on each run) for checking layout, styling, and visual regressions. Use `npm run capture-diff` to compare against `tests/capture-baseline/`.

### Incremental workflow & assertions
1. Start from green tests -> add coverage -> verify green -> make a small change -> retest -> repeat.
2. **Verify through the DOM only**: assert user-visible UI changes, not internal state. Mock third-party services only; never mock our own code.
3. **No guard assertions**: skip existence or route checks that a later click or more specific assertion already verifies. Assert exact text or state:
```javascript
// Avoid noise: $element.click() already fails if missing
const $element = $("selector")
assertEquals(true, Boolean($element), "Element should exist")
if ($element) $element.click()

// Prefer direct specific checks
assertEquals("text", $("selector").textContent.trim(), "Text should match")
```
4. **Target single elements**: place `nth-child(...)` at the level where multiplicity actually occurs, not on a unique child.

### Functional test pattern
```javascript
const path = require("path")
const {
	setupTestEnvironment,
} = require("./testSetupHelpers.js")
const { assertEquals, runTests } = require("./testRunUtils.js")

const tests = {
	testFlow: async () => {
		const window = await setupTestEnvironment()
		const { $ } = window

		$("main-content-2 posts post:first-child icon[more]").click()
		assertEquals(false, Boolean($("modal action[block]")), "Own post should not show block action")
		$("modal-bg").click()

		$("main-content-2 posts post:nth-child(2) icon[more]").click()
		assertEquals("Block user", $("action[block] p").textContent, "Other user's post should show Block action")
	},
}

runTests(path.basename(__filename), Object.values(tests))
```

### Debugging
- Form a specific hypothesis and verify it with temporary `console.warn` traces in real and test code (data flow, branches, DB/API responses) instead of guessing blindly.
- When isolating selectors, log `.length` at each level of the DOM hierarchy to see where disambiguation (`nth-child`) is needed.
- Remove all temporary `console.warn` / `console.log` statements before committing.

## Key directories

- `server/session/*.js`: Server request handlers
- `client/*.js`: Client scripts
- `tests/functional/*.test.js`: Functional test suites
