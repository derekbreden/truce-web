# Agent instructions

## Completing changes

- For every requested repository change, finish the implementation, run the appropriate checks, commit the task's changes, and push to `origin/main` in the same task. This is the default workflow unless the user explicitly requests otherwise; do not ask for separate permission to commit or push.
- Fetch `origin/main` before editing and reconcile an outdated checkout with the current code, preserving existing work.
- Stage only files belonging to the task. Preserve unrelated changes and never force-push or rewrite shared history.
- If the remote advances before a push, reconcile the changes and rerun affected checks before pushing.
- Report the commit, push result, and validation outcome. A successful push alone does not confirm a completed deployment.

## Project conventions

- Read `docs/index.md` and the relevant standards and architecture documentation before changing an unfamiliar area.
- Client scripts share global scope through server-side includes in `index.html`; add new client files there in dependency order.
- Follow existing Flint templates, semantic HTML elements and attributes, and CSS design tokens.
- Use camelCase for function names, snake_case for variables, tabs, double quotes, and no JavaScript semicolons.
- Run `npm test` before pushing code changes. Use ESLint on changed JavaScript files without modifying unrelated files.
