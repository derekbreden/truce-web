const nodemailer = require("nodemailer")

module.exports = {
	init() {
		this.transporter = nodemailer.createTransport({
			host: "smtp.sendgrid.net",
			port: 465,
			secure: true,
			auth: {
				user: process.env["SMTP_USER"],
				pass: process.env["SMTP_PASS"],
			},
		})
	},
	// Mail to the person who runs Truce. It goes through the Worker in mail/, which holds the
	// address and can write to nobody else.
	async sendToOwner(subject, text, html) {
		if (!process.env["JOIN_MAIL_URL"]) {
			throw new Error("JOIN_MAIL_URL is not set")
		}
		const response = await fetch(process.env["JOIN_MAIL_URL"], {
			method: "POST",
			headers: {
				Authorization: `Bearer ${process.env["JOIN_MAIL_SECRET"]}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({ subject, text, html }),
		})
		if (!response.ok) {
			throw new Error(`${response.status} ${await response.text()}`)
		}
	},
	send(to, subject, text, html) {
		this.transporter.sendMail(
			{
				from: "\"Derek Bredensteiner\" <derek@truce.net>",
				to,
				subject,
				text,
				html,
			},
			(error, info) => {
				if (error) {
					console.error(error)
				} else {
				}
			},
		)
	},
}
