// One message to the person who runs Truce, and to nobody else. The truce.net server posts
// { subject, text, html } with the password, and Cloudflare Email Sending carries it.

const same = async (given, expected) => {
	const encoder = new TextEncoder()
	const [given_hash, expected_hash] = await Promise.all([
		crypto.subtle.digest("SHA-256", encoder.encode(given)),
		crypto.subtle.digest("SHA-256", encoder.encode(expected)),
	])
	return crypto.subtle.timingSafeEqual(given_hash, expected_hash)
}

export default {
	async fetch(request, env) {
		if (request.method !== "POST") {
			return new Response("POST only", { status: 405 })
		}
		const given = request.headers.get("Authorization") || ""
		if (
			!env.MAIL_SECRET
			|| !(await same(given, `Bearer ${env.MAIL_SECRET}`))
		) {
			return new Response("Wrong password", { status: 401 })
		}
		const message = await request.json().catch(() => null)
		if (
			!message
			|| typeof message.subject !== "string"
			|| typeof message.text !== "string"
			|| typeof message.html !== "string"
		) {
			return new Response("Needs subject, text and html", { status: 400 })
		}
		try {
			const sent = await env.EMAIL.send({
				to: env.MAIL_TO,
				from: { email: env.MAIL_FROM, name: "truce.net" },
				subject: message.subject.slice(0, 200),
				text: message.text,
				html: message.html,
			})
			return Response.json({ id: sent.messageId })
		} catch (error) {
			// Cloudflare's own word for what stopped it, such as E_SENDER_DOMAIN_NOT_AVAILABLE
			return new Response(error.code || error.message || "Not sent", {
				status: 502,
			})
		}
	},
}
