// ─── Net cash flow widget ───
// This month's earned minus spent. Green surface with an up arrow when you earned at least as
// much as you spent, red with a down arrow when you spent more. Medium adds Earned and Spent
// bars; large and iPad's extra large add a chart with a "This month | 6 months" switch and the
// month's stats; the Lock Screen sizes show the same in the system tint.
// Not a module: joined after common.js (see that file).

const view = chartView();
const result = await load();
const data = result.data;
const net = data ? data.net : null;
// No transactions yet: neutral, no badge, "$0.00".
const empty = !!net && net.incomeCents === 0 && net.expenseCents === 0;
const negative = !!net && net.netCents < 0;
const surfaceName = !net || empty ? 'neutral' : negative ? 'negative' : 'positive';
const surface = SURFACES[surfaceName];
const shell = newWidget(surfaceName);
const root = shell.root;

function netText() {
	return (negative ? '\u2212' : '') + exact(net.netCents);
}
function addArrow(parent, size) {
	if (empty) {
		const blank = parent.addStack();
		blank.size = new Size(size, size);
		return blank;
	}
	return addBadge(parent, negative ? 'arrow.down' : 'arrow.up', size, negative ? RED : GREEN);
}
function addNet(parent, size) {
	return addHero(parent, netText(), size, negative ? RED_TEXT : TEXT);
}
/** "Earned $4.6K" over a green bar, "Spent $3.9K" over a red one; the larger fills the bar. */
function addBars(parent, width, format) {
	const most = Math.max(net.incomeCents, net.expenseCents, 1);
	const lines = [
		['Earned', net.incomeCents, GREEN],
		['Spent', net.expenseCents, RED]
	];
	for (let i = 0; i < lines.length; i++) {
		const line = parent.addStack();
		line.size = new Size(width, 0);
		line.centerAlignContent();
		addMuted(line, lines[i][0], 12, surface);
		line.addSpacer();
		addNumber(line, format(lines[i][1]), 13, TEXT);
		parent.addSpacer(4);
		addBar(parent, width, lines[i][1] / most, lines[i][2], surface.track, 8);
		if (i === 0) parent.addSpacer(10);
	}
}
/** Saved (net ÷ earned), Avg / day and Days left. `which` picks some of them. */
function addStats(parent, which) {
	const d = monthDays(data);
	const all = {
		saved: [
			'Saved',
			net.incomeCents > 0 ? pct(net.netCents / net.incomeCents) : '–',
			negative ? RED_TEXT : GREEN_TEXT
		],
		avg: ['Avg / day', whole(net.expenseCents / Math.max(1, d.elapsed)), TEXT],
		left: ['Days left', String(d.inMonth - d.elapsed), TEXT]
	};
	for (let i = 0; i < which.length; i++) {
		const s = all[which[i]];
		const col = parent.addStack();
		col.layoutVertically();
		addText(col, s[0], Font.semiboldSystemFont(11.5), surface.muted, 1);
		col.addSpacer(2);
		addNumber(col, s[1], 17, s[2]);
		if (i < which.length - 1) parent.addSpacer(16);
	}
}
/** Badge, label, net and a line under it: the hero block every size starts from. */
function addHeroBlock(parent, badge, size, under) {
	addArrow(parent, badge);
	parent.addSpacer();
	addLabel(parent, 'Net cash flow');
	addNet(parent, size);
	if (under) {
		parent.addSpacer(2);
		addMuted(parent, under, 12.5, surface);
	}
}

let url = BASE_URL;
if (isAccessory) {
	// The Lock Screen keeps the look from before the redesign (plain tinted lines).
	if (result.problem) {
		const p = PROBLEMS[result.problem];
		drawAccessoryLines(shell.widget, {
			inline: 'CentJar: ' + p[1],
			symbol: p[0],
			circle: '!',
			title: 'CentJar',
			lines: [p[1]]
		});
	} else {
		const arrow = empty ? '' : negative ? '↓ ' : '↑ ';
		const month = monthShort(data);
		drawAccessoryLines(shell.widget, {
			inline: arrow + money(net.netCents) + ' net · ' + month,
			symbol: empty ? 'minus' : negative ? 'arrow.down' : 'arrow.up',
			circle: money(net.netCents),
			title: 'Net cash flow · ' + month + (result.notice ? ' (old)' : ''),
			lines: [
				arrow + money(net.netCents),
				'Earned ' + money(net.incomeCents) + ' · Spent ' + money(net.expenseCents)
			]
		});
		url = (data.urls && data.urls.overview) || data.url;
	}
} else if (result.problem) {
	url = drawProblem(root, result);
} else if (isSmall) {
	const top = root.addStack();
	top.centerAlignContent();
	addArrow(top, 30);
	top.addSpacer();
	addRefresh(top, result, surface, true);
	root.addSpacer();
	addLabel(root, 'Net cash flow');
	addNet(root, 28);
	root.addSpacer(2);
	const both = root.addStack();
	addText(
		both,
		'+' + compact(net.incomeCents),
		Font.semiboldRoundedSystemFont(12.5),
		GREEN_TEXT,
		1
	);
	both.addSpacer(8);
	addText(
		both,
		'\u2212' + compact(net.expenseCents),
		Font.semiboldRoundedSystemFont(12.5),
		RED_TEXT,
		1
	);
} else if (!isXL) {
	// Medium, and the top of Large.
	// Large's top is kept short (30 pt badge) so the chart and stats fit under it without the
	// whole widget overflowing (which clipped the badge on iPad).
	const topHeight = isMedium ? SIZE.height - PAD * 2 : 100;
	const row = root.addStack();
	const left = row.addStack();
	left.layoutVertically();
	// Large: the left column takes the height it needs. Held to 100 pt, the badge, title,
	// amount and month didn't fit, and the badge's top was cut off.
	left.size = new Size(150, isMedium ? topHeight : 0);
	addHeroBlock(left, isMedium ? 34 : 30, 30, data.monthLabel);
	row.addSpacer(16);
	const rightWidth = INNER - 150 - 16;
	const right = row.addStack();
	right.layoutVertically();
	right.size = new Size(rightWidth, topHeight);
	if (!isMedium) right.addSpacer();
	addBars(right, rightWidth, isMedium ? compact : whole);
	right.addSpacer();
	if (isMedium) {
		const foot = right.addStack();
		foot.addSpacer();
		addRefresh(foot, result, surface, false, true);
	} else {
		root.addSpacer(10);
		// What's left after the hero (~108), the switch (34), the month labels (~45), the stats
		// (~50) and spacing, keeping ~12 pt spare: measured on an 11" iPad, a 28 pt chart left
		// ~30 pt empty. About 44 pt there, 79 on a large iPhone.
		const chartHeight = Math.max(28, SIZE.height - 288);
		addChartSection(
			root,
			data,
			view,
			INNER,
			view === 'six' ? chartHeight : chartHeight + 18,
			surface
		);
		root.addSpacer();
		addSeparator(root, INNER);
		root.addSpacer(8);
		const stats = root.addStack();
		stats.size = new Size(INNER, 0);
		stats.centerAlignContent();
		addStats(stats, ['saved', 'avg', 'left']);
		stats.addSpacer();
		// The three stats and "↻ 5:37 PM" need about 320 pt; narrower, just the round ↻.
		addRefresh(stats, result, surface, INNER < 320, true);
	}
} else {
	// Extra large: hero | chart | bars and stats.
	const height = SIZE.height - PAD * 2;
	const row = root.addStack();
	const left = row.addStack();
	left.layoutVertically();
	// Columns in proportion to the width (iPad widths run from about 615 to 770 pt).
	const leftWidth = Math.round(INNER * 0.27);
	const rightWidth = Math.round(INNER * 0.22);
	const middleWidth = INNER - leftWidth - rightWidth - 61;
	left.size = new Size(leftWidth, height);
	addHeroBlock(left, 38, 40, data.monthLabel + ' · ' + daysLeftText(data));
	left.addSpacer(6);
	const both = left.addStack();
	addText(both, '+' + whole(net.incomeCents), Font.semiboldRoundedSystemFont(14), GREEN_TEXT, 1);
	both.addSpacer(10);
	addText(
		both,
		'\u2212' + whole(net.expenseCents),
		Font.semiboldRoundedSystemFont(14),
		RED_TEXT,
		1
	);
	left.addSpacer(14);
	addRefresh(left, result, surface, false);

	row.addSpacer(20);
	const middle = row.addStack();
	middle.layoutVertically();
	middle.size = new Size(middleWidth, height);
	const chartHeight = Math.min(150, height - (middleWidth >= 270 ? 120 : 140));
	addChartSection(
		middle,
		data,
		view,
		middleWidth,
		view === 'six' ? chartHeight : chartHeight + 18,
		surface
	);
	middle.addSpacer();
	row.addSpacer(20);
	addSeparator(row, height, true);
	row.addSpacer(20);
	const right = row.addStack();
	right.layoutVertically();
	right.size = new Size(rightWidth, height);
	addBars(right, rightWidth, whole);
	right.addSpacer();
	const stats = right.addStack();
	addStats(stats, ['saved', 'avg']);
}
if (data) url = (data.urls && data.urls.overview) || data.url;

await finish(shell, url);
