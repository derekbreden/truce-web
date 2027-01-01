const formatJoinPlace = (join) => {
	if (join.app) {
		return `In the ${join.app}`
	}
	return join.place || "Place not known"
}

const formatJoinTime = (create_date) => {
	if (!create_date) {
		return { text: "", title: "" }
	}
	const date = new Date(create_date)
	if (Number.isNaN(date.getTime())) {
		return { text: "", title: "" }
	}
	const same_year = date.getFullYear() === new Date().getFullYear()
	const options = {
		month: "short",
		day: "numeric",
		hour: "numeric",
		minute: "2-digit",
	}
	if (!same_year) {
		options.year = "numeric"
	}
	return {
		text: date.toLocaleString(undefined, options),
		title: date.toLocaleString(undefined, {
			dateStyle: "full",
			timeStyle: "short",
		}),
	}
}

const renderJoinRow = (join, mode) => {
	const place_text = formatJoinPlace(join)
	const time_info = formatJoinTime(join.create_date)
	if (mode === "page") {
		return $(
			`
			join-row[join-id=$1]
				span[place] $2
				time[datetime=$3][title=$4] $5
			`,
			[
				String(join.id),
				place_text,
				join.create_date || "",
				time_info.title,
				time_info.text,
			],
		)
	}
	return $(
		`
		join-row[join-id=$1]
			span[place] $2
			span[sep] ·
			time[datetime=$3][title=$4] $5
		`,
		[
			String(join.id),
			place_text,
			join.create_date || "",
			time_info.title,
			time_info.text,
		],
	)
}

const renderJoinCredit = ($trail, attribution, attribution_url) => {
	if (!$trail || $trail.$("join-credit") || !attribution) {
		return
	}
	$trail.appendChild(
		$(
			`
			join-credit
				a[href=$1][target=_blank][rel=noopener] $2
			`,
			[attribution_url || "https://db-ip.com", attribution],
		),
	)
}

const loadMoreJoins = () => {
	if (!state.joins || state.joins.loading || state.joins.finished) {
		return
	}
	const current_path = state.path
	const current_joins = state.joins
	current_joins.loading = true
	const query = current_joins.next_before
		? `/joins.json?limit=30&before=${encodeURIComponent(current_joins.next_before)}`
		: "/joins.json?limit=30"

	fetch(query, { method: "GET" })
		.then((response) => response.json())
		.then((data) => {
			if (state.path !== current_path || state.joins !== current_joins) {
				return
			}
			const $trail = $("main-content-wrapper[active] join-trail")
			const $list = $trail?.$("join-trail-list")
			const rows = Array.isArray(data?.joins) ? data.joins : []
			if ($list && rows.length) {
				rows.forEach((join) => {
					if (!current_joins.ids.has(join.id)) {
						current_joins.ids.add(join.id)
						current_joins.items.push(join)
						$list.appendChild(renderJoinRow(join, current_joins.mode))
					}
				})
			}
			if (data?.next_before) {
				current_joins.next_before = data.next_before
			}
			if (!data?.has_more || !rows.length) {
				current_joins.finished = true
			}
			if (current_joins.items.some((join) => join.place)) {
				renderJoinCredit($trail, data.attribution, data.attribution_url)
			}
			current_joins.loading = false
		})
		.catch(() => {
			current_joins.loading = false
		})
}

const prependLiveJoin = (join) => {
	if (
		!join
		|| !state.joins
		|| (state.path !== "/" && state.path !== "/terms" && state.path !== "/joins")
	) {
		return
	}
	if (state.joins.ids.has(join.id)) {
		return
	}
	const $trail = $("main-content-wrapper[active] join-trail")
	const $list = $trail?.$("join-trail-list")
	if (!$list) {
		return
	}
	state.joins.ids.add(join.id)
	state.joins.items.unshift(join)
	$list.prepend(renderJoinRow(join, state.joins.mode))
	if (join.place) {
		renderJoinCredit($trail, "IP Geolocation by DB-IP", "https://db-ip.com")
	}
}

const initJoinTrail = ($container, mode) => {
	if (!$container) {
		return
	}
	state.joins = {
		items: [],
		ids: new Set(),
		next_before: null,
		finished: false,
		loading: false,
		mode,
	}
	const $trail =
		mode === "page"
			? $(
				`
				join-trail[page]
					join-trail-list
				`,
			)
			: $(
				`
				join-trail[bottom]
					join-trail-list
				`,
			)
	$container.appendChild($trail)
	loadMoreJoins()
}
