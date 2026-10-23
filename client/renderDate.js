const renderDate = (create_date) => {
	if (!create_date) {
		return []
	}
	const date = new Date(create_date)
	if (Number.isNaN(date.getTime())) {
		return []
	}
	return $(
		`
		time[datetime=$1][title=$2] $3
		`,
		[
			date.toISOString(),
			date.toLocaleString(undefined, {
				dateStyle: "full",
				timeStyle: "short",
			}),
			date.toLocaleDateString(undefined, {
				month: "short",
				day: "numeric",
				year: "numeric",
			}),
		],
	)
}
