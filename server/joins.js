const crypto = require("node:crypto")
const pool = require("./pool")
const geo = require("./geo")
const email = require("./email")

// Each press of "Join the Discussion" is kept here and mailed to the person who runs Truce.
// The address of the connection is used to look up a place and is never kept.
const max_emails_per_hour = 30
const max_joins_shown = 50
const default_public_limit = 50
const max_public_limit = 100
const max_stream_clients = 500
const rapid_repeat_ms = 15 * 1000
const time_zone = "America/Chicago"

const clip = (value, length) => String(value || "").slice(0, length)

const escapeHtml = (value) =>
	String(value)
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")

// The address the request came from, as Render's proxy reports it
const address = (req) =>
	req.headers["cf-connecting-ip"]
	|| req.headers["true-client-ip"]
	|| (req.headers["x-forwarded-for"] || "").split(",")[0].trim()
	|| ""

// Which of the two apps the press was in, if either. The iPhone app ends its user agent with
// "Truce." and its version, and the Android app opens the page with itself as the referrer.
const app = (user_agent, referrer) => {
	if (user_agent.includes("Truce.")) {
		return "iPhone app"
	}
	if (referrer.startsWith("android-app://net.truce.twa")) {
		return "Android app"
	}
	return ""
}

// "Safari on iPhone" from a user agent, as far as it can be told
const device = (user_agent) => {
	const systems = [
		["iPhone", /iPhone/],
		["iPad", /iPad/],
		["Android", /Android/],
		["Windows", /Windows/],
		["Mac", /Macintosh|Mac OS X/],
		["Chromebook", /CrOS/],
		["Linux", /Linux/],
	]
	const browsers = [
		["Edge", /Edg(e|A|iOS)?\//],
		["Opera", /OPR\//],
		["Samsung Internet", /SamsungBrowser\//],
		["Firefox", /Firefox\/|FxiOS\//],
		["Chrome", /Chrome\/|CriOS\//],
		["Safari", /Safari\//],
	]
	const system = systems.find((entry) => entry[1].test(user_agent))
	const browser = browsers.find((entry) => entry[1].test(user_agent))
	if (system && browser) {
		return `${browser[0]} on ${system[0]}`
	}
	if (system) {
		return `${system[0]}`
	}
	return clip(user_agent, 100)
}

const place = (found) =>
	[found.city, found.region, found.country].filter((part) => part).join(", ")

const toDate = (create_date) =>
	create_date instanceof Date
		? create_date
		: new Date(String(create_date).replace(" ", "T") + (String(create_date).endsWith("Z") ? "" : "Z"))

const toIso = (create_date) => toDate(create_date).toISOString()

// Coarse public place: region + country (never the city/town). When DB-IP only has
// two parts (e.g. "Dublin, Ireland" with no subdivision), keep only the country so a
// city is never exposed publicly.
const publicPlace = (raw_place) => {
	const parts = String(raw_place || "")
		.split(", ")
		.map((part) => part.trim())
		.filter((part) => part)
	if (parts.length >= 3) {
		return parts.slice(1).join(", ")
	}
	if (parts.length === 2) {
		return parts[1]
	}
	return parts.join(", ")
}

// Minute-rounded UTC timestamp so seconds and milliseconds never leave the server publicly.
const publicTime = (create_date) => {
	const date = toDate(create_date)
	date.setUTCSeconds(0, 0)
	return date.toISOString()
}

const cursorKey = () =>
	crypto
		.createHash("sha256")
		.update(
			process.env["JOIN_CURSOR_SECRET"]
				|| process.env["JOIN_MAIL_SECRET"]
				|| "truce-public-join-cursor-v1",
		)
		.digest()

// Opaque per-row identifier so public clients can deduplicate without exposing Postgres join_id
// counts or gaps left by suppressed automated/repeat presses.
const publicId = (join_id) =>
	crypto
		.createHmac("sha256", cursorKey())
		.update(`id:${Number(join_id)}`)
		.digest("hex")
		.slice(0, 16)

// Authenticated opaque pagination cursor wrapping join_id so sequential probing is blocked.
const encodeCursor = (join_id) => {
	const key = cursorKey()
	const plain = Buffer.from(String(Number(join_id)), "utf8")
	const iv = crypto
		.createHmac("sha256", key)
		.update(`iv:${Number(join_id)}`)
		.digest()
		.subarray(0, 12)
	const cipher = crypto.createCipheriv("aes-256-gcm", key, iv)
	const enc = Buffer.concat([cipher.update(plain), cipher.final()])
	const tag = cipher.getAuthTag()
	return Buffer.concat([iv, tag, enc]).toString("base64url")
}

const decodeCursor = (raw) => {
	if (typeof raw !== "string" || !/^[A-Za-z0-9_-]{38,128}$/.test(raw)) {
		return null
	}
	try {
		const buf = Buffer.from(raw, "base64url")
		if (buf.length < 29) {
			return null
		}
		const iv = buf.subarray(0, 12)
		const tag = buf.subarray(12, 28)
		const enc = buf.subarray(28)
		const decipher = crypto.createDecipheriv("aes-256-gcm", cursorKey(), iv)
		decipher.setAuthTag(tag)
		const plain = Buffer.concat([
			decipher.update(enc),
			decipher.final(),
		]).toString("utf8")
		const parsed = Number(plain)
		return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null
	} catch {
		return null
	}
}

const publicEntry = (row) => ({
	id: publicId(row.join_id),
	place: row.app ? "" : publicPlace(row.place),
	app: row.app || "",
	create_date: publicTime(row.create_date),
})

const dateParts = (create_date) => {
	// Postgres hands back a date. The test database hands back text in UTC without a zone.
	const date = toDate(create_date)
	const parts = {}
	new Intl.DateTimeFormat("en-US", {
		timeZone: time_zone,
		weekday: "long",
		month: "long",
		day: "numeric",
		hour: "numeric",
		minute: "2-digit",
		timeZoneName: "short",
	})
		.formatToParts(date)
		.forEach((part) => {
			parts[part.type] = part.value
		})
	return parts
}

const time = (create_date) => {
	const parts = dateParts(create_date)
	return `${parts.hour}:${parts.minute} ${parts.dayPeriod}`
}

const when = (create_date) => {
	const parts = dateParts(create_date)
	return `${parts.weekday}, ${parts.month} ${parts.day} at ${time(create_date)} ${parts.timeZoneName}`
}

// The lines of one press, as [label, value] pairs
const lines = (join) => {
	const found = [["When", when(join.create_date)]]
	if (join.app) {
		found.push(["Where", `In the ${join.app}`])
	} else {
		found.push(["Where", join.place || "Not known"])
		if (join.network) {
			found.push(["Network", join.network])
		}
		if (join.device) {
			found.push(["Using", join.device])
		}
		if (join.referrer) {
			found.push(["Came from", join.referrer])
		}
	}
	if (join.display_name) {
		found.push(["Signed in as", join.display_name])
	}
	if (join.again) {
		found.push(["Before", "This browser had pressed it before"])
	}
	if (join.automated) {
		found.push(["Note", "The browser said software was driving it"])
	}
	return found
}

// The time is there so that Gmail gives each press a conversation of its own. It folds
// messages with the same sender and subject together. "Join on truce.net" read like an
// invitation, and Gmail filed it under Promotions.
const subject = (unsent, count, last_create_date) => {
	const last_time = time(last_create_date)
	if (count > 1) {
		return `Join was pressed ${count.toLocaleString("en-US")} times, the last at ${last_time}`
	}
	const join = unsent[0]
	if (join.app) {
		return `Someone pressed Join in the ${join.app}, ${last_time}`
	}
	const town = join.place.split(", ").slice(0, 2).join(", ")
	return `Someone pressed Join${town ? `: ${town}` : ""}, ${last_time}`
}

module.exports = {
	sent_dates: [],
	sending: false,
	send_again: false,
	subscribers: new Set(),
	last_public: null,
	init() {
		// Anything left unsent by a restart or a mail failure goes out on the next try
		this.send()
		setInterval(() => this.send(), 5 * 60 * 1000).unref()
		// Keep Server-Sent Events streams alive through proxies and Render's edge
		setInterval(() => {
			this.subscribers.forEach((res) => {
				try {
					res.write(": ping\n\n")
				} catch {
					this.subscribers.delete(res)
				}
			})
		}, 25 * 1000).unref()
	},

	// Keep one press. The place is looked up here, while the address is at hand.
	// In the two apps only the press and its time are kept: their store pages say that
	// nothing is collected, and Google counts a place worked out from an address.
	async record(req) {
		const user_agent = req.headers["user-agent"] || ""
		const referrer = clip(req.body.referrer, 500)
		const in_app = app(user_agent, referrer)
		const found = in_app ? null : await geo.lookup(address(req))
		const automated = Boolean(req.body.automated)
		const inserted = await req.client.query(
			`
      INSERT INTO joins
        (session_id, user_id, app, place, network, device, referrer, again, automated)
      VALUES
        ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      RETURNING join_id, app, place, automated, create_date
      `,
			[
				in_app ? null : req.session.session_id || null,
				in_app ? null : req.session.user_id || null,
				in_app,
				found ? clip(place(found), 200) : "",
				found ? clip(found.network, 200) : "",
				in_app ? "" : device(user_agent),
				in_app ? "" : referrer,
				Boolean(req.body.agreed_before),
				automated,
			],
		)
		const row = inserted.rows && inserted.rows[0]
		if (row && !row.automated) {
			const entry = publicEntry(row)
			const key = `${row.app || ""}|${row.place || ""}`
			const now = Date.now()
			const is_rapid_repeat =
				this.last_public
				&& this.last_public.key === key
				&& now - this.last_public.at < rapid_repeat_ms
			if (!is_rapid_repeat) {
				this.last_public = { key, at: now }
				this.broadcast(entry, req.sendWsMessage)
			}
		}
		this.send()
	},

	// Broadcast a public-safe join entry to open SSE streams and Truce WebSockets
	broadcast(entry, sendWsMessage) {
		const payload = `id: ${entry.id}\nevent: join\ndata: ${JSON.stringify(entry)}\n\n`
		this.subscribers.forEach((res) => {
			try {
				res.write(payload)
			} catch {
				this.subscribers.delete(res)
			}
		})
		if (typeof sendWsMessage === "function") {
			sendWsMessage(
				JSON.stringify({
					type: "JOIN",
					join: entry,
				}),
				{ joins: true },
			)
		}
	},

	// Register an SSE listener for live Join broadcasts
	subscribe(req, res) {
		if (this.subscribers.size >= max_stream_clients) {
			res.statusCode = 503
			res.setHeader("Content-Type", "text/plain; charset=utf-8")
			res.end("Too many open streams\n")
			return
		}
		res.statusCode = 200
		res.setHeader("Content-Type", "text/event-stream; charset=utf-8")
		res.setHeader("Cache-Control", "no-cache, no-transform")
		res.setHeader("Connection", "keep-alive")
		res.setHeader("X-Accel-Buffering", "no")
		if (typeof res.flushHeaders === "function") {
			res.flushHeaders()
		}
		res.write("retry: 5000\n: connected\n\n")
		this.subscribers.add(res)
		const cleanup = () => {
			this.subscribers.delete(res)
		}
		req.on("close", cleanup)
		res.on("close", cleanup)
		res.on("error", cleanup)
	},

	// Public-safe page of Join presses, newest first, paginated by opaque cursor.
	// Never returns raw join_id, city/town, seconds/ms, network, device, referrer,
	// user_id, session_id, display_name, or automated rows.
	async listPublic(options = {}) {
		const parsed_limit = Number(options.limit)
		const limit =
			Number.isFinite(parsed_limit) && parsed_limit > 0
				? Math.min(Math.floor(parsed_limit), max_public_limit)
				: default_public_limit
		const has_raw_before =
			options.before !== undefined
			&& options.before !== null
			&& String(options.before).trim() !== ""
		const decoded_before = has_raw_before
			? decodeCursor(String(options.before).trim())
			: null
		if (has_raw_before && !decoded_before) {
			return {
				joins: [],
				has_more: false,
				next_before: null,
				attribution: geo.attribution,
				attribution_url: geo.attribution_url,
			}
		}
		const fetch_limit = limit + 25

		const client = await pool.pool.connect()
		try {
			const query = decoded_before
				? `
        SELECT join_id, app, place, create_date
        FROM joins
        WHERE automated = FALSE
        AND join_id < $1
        ORDER BY join_id DESC
        LIMIT $2
        `
				: `
        SELECT join_id, app, place, create_date
        FROM joins
        WHERE automated = FALSE
        ORDER BY join_id DESC
        LIMIT $1
        `
			const params = decoded_before
				? [decoded_before, fetch_limit]
				: [fetch_limit]
			const result = await client.query(query, params)

			// Collapse rapid accidental repeats (same raw place & app within 15s) while keeping distinct visits
			const items = []
			let last_kept = null
			let last_kept_ms = 0
			let last_scanned_id = null
			let hit_limit = false

			for (const row of result.rows) {
				const entry = publicEntry(row)
				const entry_ms = toDate(row.create_date).getTime()
				const key = `${row.app || ""}|${row.place || ""}`
				const is_rapid_dup =
					last_kept
					&& last_kept === key
					&& Math.abs(last_kept_ms - entry_ms) < rapid_repeat_ms
				if (is_rapid_dup) {
					continue
				}
				if (items.length >= limit) {
					hit_limit = true
					break
				}
				items.push(entry)
				last_kept = key
				last_kept_ms = entry_ms
				last_scanned_id = Number(row.join_id)
			}

			const has_more = hit_limit || result.rows.length >= fetch_limit
			return {
				joins: items,
				has_more,
				next_before:
					items.length && has_more ? encodeCursor(last_scanned_id) : null,
				attribution: geo.attribution,
				attribution_url: geo.attribution_url,
			}
		} finally {
			client.release()
		}
	},

	// Mail every press not yet mailed: one in a message of its own, a backlog together.
	// A press that arrives while a message is going out gets the next one.
	async send() {
		if (this.sending) {
			this.send_again = true
			return
		}
		this.sending = true
		try {
			do {
				this.send_again = false
				await this.sendUnsent()
			} while (this.send_again)
		} catch (error) {
			console.error("Join email error", error.message)
		} finally {
			this.sending = false
		}
	},
	async sendUnsent() {
		// Someone holding the button down cannot fill an inbox. The rest wait for the next try.
		const hour_ago = Date.now() - 60 * 60 * 1000
		this.sent_dates = this.sent_dates.filter((date) => date > hour_ago)
		if (this.sent_dates.length >= max_emails_per_hour) {
			return
		}

		const client = await pool.pool.connect()
		try {
			const waiting = await client.query(
				`
        SELECT
          COUNT(*) AS count,
          MAX(join_id) AS last_join_id,
          MAX(create_date) AS last_create_date
        FROM joins
        WHERE emailed = FALSE
        `,
			)
			const count = Number(waiting.rows[0].count)
			if (!count) {
				return
			}
			const unsent = await client.query(
				`
        SELECT
          joins.join_id,
          joins.app,
          joins.place,
          joins.network,
          joins.device,
          joins.referrer,
          joins.again,
          joins.automated,
          joins.create_date,
          users.display_name
        FROM joins
        LEFT JOIN users ON users.user_id = joins.user_id
        WHERE joins.emailed = FALSE
        AND joins.join_id <= $1
        ORDER BY joins.join_id
        LIMIT ${max_joins_shown}
        `,
				[waiting.rows[0].last_join_id],
			)
			let opening = `Someone pressed "Join the Discussion" on truce.net.`
			if (count > 1) {
				opening = `"Join the Discussion" was pressed ${count.toLocaleString("en-US")} times on truce.net.`
			}
			if (count > unsent.rows.length) {
				opening += ` The first ${unsent.rows.length} are below.`
			}
			const used_geo = unsent.rows.some((join) => join.place || join.network)
			const text = [
				opening,
				...unsent.rows.map((join) =>
					lines(join)
						.map((line) => `${line[0]}: ${line[1]}`)
						.join("\n"),
				),
				...(used_geo ? [`${geo.attribution}: ${geo.attribution_url}`] : []),
			].join("\n\n")
			const html = [
				`<p>${escapeHtml(opening)}</p>`,
				...unsent.rows.map(
					(join) =>
						`<table cellpadding="0" cellspacing="0" style="margin:0 0 16px">${lines(
							join,
						)
							.map(
								(line) =>
									`<tr><td style="padding:2px 16px 2px 0;color:#666;vertical-align:top;white-space:nowrap">${escapeHtml(line[0])}</td><td style="padding:2px 0">${escapeHtml(line[1])}</td></tr>`,
							)
							.join("")}</table>`,
				),
				...(used_geo
					? [
						`<p style="color:#666;font-size:12px"><a href="${geo.attribution_url}" style="color:#666">${escapeHtml(geo.attribution)}</a></p>`,
					]
					: []),
			].join("\n")
			await email.sendToOwner(
				subject(unsent.rows, count, waiting.rows[0].last_create_date),
				text,
				html,
			)
			this.sent_dates.push(Date.now())

			// One message answers for all that were waiting, however many
			await client.query(
				`
        UPDATE joins
        SET emailed = TRUE
        WHERE emailed = FALSE
        AND join_id <= $1
        `,
				[waiting.rows[0].last_join_id],
			)
		} finally {
			client.release()
		}
	},
}
