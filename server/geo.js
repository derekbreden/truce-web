const fs = require("node:fs")
const fsp = require("node:fs/promises")
const net = require("node:net")
const os = require("node:os")
const path = require("node:path")
const zlib = require("node:zlib")
const { Readable } = require("node:stream")
const { pipeline } = require("node:stream/promises")
const { Reader } = require("mmdb-lib")

// Where an address is and whose network it is on, from DB-IP Lite files in MaxMind format.
// The files are read on this server, so the address goes nowhere else.
const max_age = 35 * 24 * 60 * 60 * 1000
const files = {
	city: "dbip-city-lite",
	asn: "dbip-asn-lite",
}
const region_names = new Intl.DisplayNames(["en"], { type: "region" })
const countryName = (code) => {
	try {
		return code ? region_names.of(code) : ""
	} catch {
		return code
	}
}

module.exports = {
	// DB-IP asks for this line and link wherever its Lite data is shown
	attribution: "IP Geolocation by DB-IP",
	attribution_url: "https://db-ip.com",
	readers: {},
	refreshing: null,
	directory() {
		return process.env["GEO_DIR"] || path.join(os.tmpdir(), "truce-geo")
	},
	init() {
		this.refresh()
		setInterval(() => this.refresh(), 24 * 60 * 60 * 1000).unref()
	},

	// Download this month's files when one is missing or over 35 days old
	refresh() {
		this.refreshing = (async () => {
			for (const kind of Object.keys(files)) {
				try {
					const file = path.join(this.directory(), files[kind] + ".mmdb")
					const stats = await fsp.stat(file).catch(() => null)
					if (stats && Date.now() - stats.mtimeMs < max_age) {
						continue
					}
					await fsp.mkdir(this.directory(), { recursive: true })
					await this.download(files[kind], file)
					delete this.readers[kind]
				} catch (error) {
					console.error("Location file error", files[kind], error)
				}
			}
			this.refreshing = null
		})()
		return this.refreshing
	},
	async download(stem, file) {
		// The new month's file can be a day or two late, so last month's is the fallback
		const now = new Date()
		const months = [0, -1].map((offset) =>
			new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1))
				.toISOString()
				.slice(0, 7),
		)
		let last_error
		for (const month of months) {
			const url = `https://download.db-ip.com/free/${stem}-${month}.mmdb.gz`
			try {
				const response = await fetch(url, {
					headers: { "User-Agent": "truce-web" },
				})
				if (!response.ok) {
					throw new Error(`${url} answered ${response.status}`)
				}
				await pipeline(
					Readable.fromWeb(response.body),
					zlib.createGunzip(),
					fs.createWriteStream(file + ".partial"),
				)
				await fsp.rename(file + ".partial", file)
				return
			} catch (error) {
				last_error = error
			}
		}
		throw last_error
	},
	async reader(kind) {
		if (!this.readers[kind]) {
			this.readers[kind] = new Reader(
				await fsp.readFile(path.join(this.directory(), files[kind] + ".mmdb")),
			)
		}
		return this.readers[kind]
	},

	// What is known about where an address is, or null when nothing is
	async lookup(address) {
		if (!net.isIP(address)) {
			return null
		}

		// A lookup that arrives during a download waits up to 20 seconds for it
		if (this.refreshing) {
			await Promise.race([
				this.refreshing,
				new Promise((resolve) => setTimeout(resolve, 20000).unref()),
			])
		}
		const found = {
			city: "",
			region: "",
			country: "",
			network: "",
		}
		try {
			const city = (await this.reader("city")).get(address)
			if (city) {
				found.city = city.city?.names?.en || ""
				found.region = city.subdivisions?.[0]?.names?.en || ""
				found.country = countryName(city.country?.iso_code || "")
			}
		} catch (error) {
			console.error("Location lookup error", error.message)
		}
		try {
			const asn = (await this.reader("asn")).get(address)
			if (asn) {
				found.network = asn.autonomous_system_organization || ""
			}
		} catch (error) {
			console.error("Network lookup error", error.message)
		}
		if (!found.city && !found.region && !found.country && !found.network) {
			return null
		}
		return found
	},
}
