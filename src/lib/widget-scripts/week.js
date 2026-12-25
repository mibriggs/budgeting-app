// ─── This week widget ───
// What was spent today, over a bar chart of this week, Sunday to Saturday (today in red, the days
// still to come as faint stubs). Small shows
// today and the bars; medium adds the week's total and day names; large adds each day's amount
// and today's purchases; iPad's and the Mac's extra large put a tall chart between today's total
// and today's purchases. The Lock Screen sizes show today and the week in the system tint.
// Not a module: joined after common.js (see that file).

const result = await load();
const surface = SURFACES.neutral;
const shell = newWidget('neutral');
const root = shell.root;

// Past days' bars: the muted colour at 35%.
const BAR = Color.dynamic(new Color('#5A625C', 0.35), new Color('#ADA69D', 0.35));
// Days still to come: a stub fainter than a past day with nothing spent.
const BAR_AHEAD = Color.dynamic(new Color('#5A625C', 0.15), new Color('#ADA69D', 0.15));

/** Older servers send no `week`: worked out as an empty week around `asOf`. */
function weekOf(data) {
	if (data.week) return data.week;
	const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
	const end = new Date(data.asOf.slice(0, 10) + 'T12:00:00');
	const now = end.getDay();
	const days = [];
	for (let i = 0; i < 7; i++)
		days.push({ date: i === now ? 'today' : '', label: names[i], spentCents: 0 });
	return {
		days: days,
		totalCents: 0,
		today: {
			date: 'today',
			label: names[now] + ' ' + end.getDate(),
			spentCents: 0,
			count: 0,
			purchases: []
		}
	};
}
/**
 * Which of the week's days is today. Numbers saved before the week ran Sunday to Saturday have no
 * `today.date`: there, today is the last day.
 */
function todayIndex(week) {
	for (let i = 0; i < week.days.length; i++)
		if (week.today.date && week.days[i].date === week.today.date) return i;
	return week.days.length - 1;
}
function purchasesText(count, suffix) {
	if (count === 0) return 'No purchases' + (suffix ? ' ' + suffix : '');
	return count + (count === 1 ? ' purchase' : ' purchases') + (suffix ? ' ' + suffix : '');
}
/** "Today · Mon 21", the title on the text colour and the rest muted. */
function addHeader(parent, title, week) {
	const head = parent.addStack();
	head.size = new Size(INNER, 26);
	head.centerAlignContent();
	addLabel(head, title, 13);
	if (week) {
		head.addSpacer(5);
		addText(head, '· ' + week.today.label, Font.semiboldSystemFont(13), surface.muted, 1);
	}
	head.addSpacer();
	return head;
}

// Heights of the rows under and over the bars: each a little taller than its text, so iOS
// doesn't run out of room and cut it to "…".
const AMOUNT_ROW = 13;
const LABEL_ROW = 14;

/**
 * Seven bars, `width` wide, bars up to `height` tall (amount included), 5 pt apart (3 when
 * narrow, so the day names fit), at most 18 pt wide. `amounts` puts each day's whole dollars
 * over its bar; `labels` puts the day's name under it, adding LABEL_ROW + 3 to the height. Today
 * is red, with its name and amount in bold; days after it are faint stubs with no amount.
 *
 * Built from fixed-size rows with nothing but the text or bar in them, which a stack with a set
 * size centres. No flexible spacers: iOS keeps about 8 pt for each, which in a column this narrow
 * cut the text to "…" (seen on the Bills widget's date tiles).
 */
function addWeekBars(parent, week, width, height, amounts, labels) {
	const days = week.days;
	const now = todayIndex(week);
	let most = 1;
	for (let i = 0; i < days.length; i++) most = Math.max(most, days[i].spentCents);
	const gap = width < 200 ? 3 : 5;
	const col = Math.floor((width - gap * (days.length - 1)) / days.length);
	const barWidth = Math.min(18, col);
	const room = amounts ? height - AMOUNT_ROW - 3 : height;
	const chart = parent.addStack();
	chart.size = new Size(width, height + (labels ? LABEL_ROW + 3 : 0));
	for (let i = 0; i < days.length; i++) {
		const isToday = i === now;
		const isAhead = i > now;
		const barHeight = Math.max(4, Math.round((days[i].spentCents / most) * room));
		const column = chart.addStack();
		column.layoutVertically();
		column.size = new Size(col, height + (labels ? LABEL_ROW + 3 : 0));
		// A fixed spacer puts the bar on the baseline.
		const above = room - barHeight;
		if (above > 0) column.addSpacer(above);
		if (amounts) {
			const a = column.addStack();
			a.size = new Size(col, AMOUNT_ROW);
			a.centerAlignContent();
			if (!isAhead) {
				const t = addText(
					a,
					whole(days[i].spentCents),
					isToday ? Font.boldSystemFont(10) : Font.mediumSystemFont(10),
					isToday ? TEXT : surface.muted,
					1
				);
				t.minimumScaleFactor = 0.6;
			}
			column.addSpacer(3);
		}
		const b = column.addStack();
		b.size = new Size(col, barHeight);
		const bar = b.addStack();
		bar.size = new Size(barWidth, barHeight);
		bar.cornerRadius = 3;
		bar.backgroundColor = isToday ? RED : isAhead ? BAR_AHEAD : BAR;
		if (labels) {
			column.addSpacer(3);
			const l = column.addStack();
			l.size = new Size(col, LABEL_ROW);
			l.centerAlignContent();
			const t = addText(
				l,
				days[i].label,
				isToday ? Font.boldSystemFont(10.5) : Font.mediumSystemFont(10.5),
				isToday ? TEXT : surface.muted,
				1
			);
			t.minimumScaleFactor = 0.7;
		}
		if (i < days.length - 1) chart.addSpacer(gap);
	}
	return chart;
}

/** A purchase: category icon, name and time, amount. */
function addPurchase(parent, p, width) {
	const row = parent.addStack();
	row.size = new Size(width, 0);
	row.centerAlignContent();
	addCategoryBadge(row, p, 24);
	row.addSpacer(10);
	const words = row.addStack();
	words.bottomAlignContent();
	addText(words, p.name, Font.semiboldSystemFont(13.5), TEXT, 1);
	if (p.time) {
		words.addSpacer(6);
		const t = words.addStack();
		t.setPadding(0, 0, 1, 0);
		addMuted(t, p.time, 11.5, surface);
	}
	row.addSpacer(6);
	row.addSpacer();
	addNumber(row, exact(p.amountCents), 13.5, TEXT, 'semibold');
	return row;
}
/** Today's purchases, the latest `max` of them, or a line saying there are none. */
function addPurchases(parent, week, width, max, gap) {
	const list = week.today.purchases || [];
	if (list.length === 0) {
		addMuted(parent, 'Nothing spent yet today', 12, surface);
		return;
	}
	const shown = list.slice(Math.max(0, list.length - max));
	for (let i = 0; i < shown.length; i++) {
		addPurchase(parent, shown[i], width);
		if (i < shown.length - 1) parent.addSpacer(gap);
	}
}

let url = BASE_URL;
if (isAccessory) {
	if (result.problem) drawAccessory(shell.widget, accessoryProblem(result.problem));
	else {
		const data = result.data;
		const week = weekOf(data);
		drawAccessory(shell.widget, {
			inline: 'Today ' + exact(week.today.spentCents) + ' · week ' + whole(week.totalCents),
			symbol: 'calendar',
			circle: { big: compact(week.today.spentCents), small: 'today' },
			title: 'Today',
			titleRight: week.today.label,
			big: exact(week.today.spentCents),
			sub: whole(week.totalCents) + ' this week'
		});
		url = (data.urls && data.urls.week) || data.url;
	}
} else if (result.problem) {
	url = drawProblem(root, result);
} else {
	const data = result.data;
	const week = weekOf(data);
	const today = week.today;
	url = (data.urls && data.urls.week) || data.url;
	const height = SIZE.height - PAD * 2;

	if (isSmall) {
		const head = addHeader(root, 'Today', null);
		addRefresh(head, result, surface, true);
		root.addSpacer();
		addHero(root, exact(today.spentCents), 28);
		root.addSpacer(3);
		addMuted(root, purchasesText(today.count), 12, surface);
		root.addSpacer(8);
		addWeekBars(root, week, INNER, 24, false, false);
	} else if (isMedium) {
		const head = addHeader(root, 'Today', week);
		addRefresh(head, result, surface, false);
		root.addSpacer();
		const row = root.addStack();
		row.size = new Size(INNER, 0);
		row.bottomAlignContent();
		const left = row.addStack();
		left.layoutVertically();
		left.size = new Size(120, 0);
		addHero(left, exact(today.spentCents), 30);
		left.addSpacer(4);
		addMuted(left, purchasesText(today.count, 'today'), 12, surface);
		row.addSpacer(18);
		const chartWidth = INNER - 120 - 18;
		const right = row.addStack();
		right.layoutVertically();
		const top = right.addStack();
		top.size = new Size(chartWidth, 0);
		top.bottomAlignContent();
		addText(top, 'This week', Font.semiboldSystemFont(11.5), surface.muted, 1);
		top.addSpacer();
		addNumber(top, whole(week.totalCents), 14, TEXT, 'semibold');
		right.addSpacer(6);
		addWeekBars(right, week, chartWidth, 40, false, true);
	} else if (!isXL) {
		const head = addHeader(root, 'Spending', week);
		addRefresh(head, result, surface, false);
		root.addSpacer(8);
		const sums = root.addStack();
		sums.size = new Size(INNER, 0);
		sums.bottomAlignContent();
		const left = sums.addStack();
		left.layoutVertically();
		addHero(left, exact(today.spentCents), 32);
		left.addSpacer(3);
		addMuted(left, 'spent today', 12, surface);
		sums.addSpacer();
		const right = sums.addStack();
		right.layoutVertically();
		const r1 = right.addStack();
		r1.addSpacer();
		addNumber(r1, whole(week.totalCents), 17, TEXT, 'semibold');
		right.addSpacer(2);
		const r2 = right.addStack();
		r2.addSpacer();
		addMuted(r2, 'this week', 12, surface);
		root.addSpacer(10);
		addWeekBars(root, week, INNER, 50, true, true);
		root.addSpacer(10);
		addSeparator(root, INNER);
		root.addSpacer(8);
		addText(root, 'Today', Font.semiboldSystemFont(11.5), surface.muted, 1);
		root.addSpacer(6);
		// As many purchases (32 pt each) as fit under the chart, 2 to 4.
		addPurchases(root, week, INNER, Math.max(2, Math.min(4, Math.floor((height - 192) / 32))), 8);
		root.addSpacer();
	} else {
		// Extra large: today and the week | a tall chart | today's purchases.
		const head = addHeader(root, 'Spending', week);
		addRefresh(head, result, surface, false);
		root.addSpacer(12);
		const body = height - 26 - 12;
		const row = root.addStack();
		row.size = new Size(INNER, body);
		const leftWidth = 170;
		const listWidth = 230;
		const chartWidth = INNER - leftWidth - 24 - 24 - 1 - 20 - listWidth;
		const left = row.addStack();
		left.layoutVertically();
		left.size = new Size(leftWidth, body);
		addHero(left, exact(today.spentCents), 36);
		left.addSpacer(4);
		addMuted(left, 'spent today · ' + purchasesText(today.count).toLowerCase(), 12, surface);
		left.addSpacer();
		addNumber(left, whole(week.totalCents), 20, TEXT, 'semibold');
		left.addSpacer(3);
		addMuted(
			left,
			'this week · about ' + whole(week.totalCents / (todayIndex(week) + 1)) + ' a day',
			12,
			surface
		).minimumScaleFactor = 0.8;
		row.addSpacer(24);
		const chart = row.addStack();
		chart.layoutVertically();
		chart.size = new Size(chartWidth, body);
		// The bars fill the column exactly; the day names take LABEL_ROW + 3 under them. No spacer
		// above: a flexible one keeps about 8 pt and would push the chart past the bottom.
		addWeekBars(chart, week, chartWidth, body - LABEL_ROW - 3, true, true);
		row.addSpacer(24);
		addSeparator(row, body, true);
		row.addSpacer(20);
		const list = row.addStack();
		list.layoutVertically();
		list.size = new Size(listWidth, body);
		addText(list, 'Today', Font.semiboldSystemFont(11.5), surface.muted, 1);
		list.addSpacer(6);
		addPurchases(list, week, listWidth, Math.max(1, Math.floor((body - 20 + 6) / 30)), 6);
		list.addSpacer();
	}
}

await finish(shell, url);
