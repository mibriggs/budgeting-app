// ─── Top spending widget ───
// This month's spending by category, most first: the top one on small, 3 on medium, 6 on large,
// 6 plus a donut on iPad's extra large; the rest is folded into "Other". Each category keeps its
// own colour. Medium and large show, per category, its share of the month's spending (or with
// SHOW = 'budget', how much of its budget is used, red when over), with a bar under it on large
// (or a line of text with LAYOUT = 'list'). The Lock Screen sizes show the same as text.
// Not a module: joined after common.js (see that file).

// Settings from the header (SHOW, LAYOUT); scripts pasted before they existed get the defaults.
const SHOW_BUDGET = typeof SHOW !== 'undefined' && SHOW === 'budget';
const AS_LIST = typeof LAYOUT !== 'undefined' && LAYOUT === 'list';

function hasBudget(c) {
	return c.limitCents !== null && c.limitCents !== undefined && c.limitCents > 0;
}
/** The figure at the right of a row: its share, or how much of its budget is used. */
function figureFor(c) {
	if (!SHOW_BUDGET) return { text: pct(c.shareOfSpending), over: false };
	if (!hasBudget(c)) return { text: '–', over: false };
	const used = c.spentCents / c.limitCents;
	return { text: pct(used), over: used > 1 };
}
/** The list layout's second line: "58% of spending", or "$48 left of $400" / "$12 over $400". */
function secondLine(c) {
	if (!SHOW_BUDGET) return pct(c.shareOfSpending) + ' of spending';
	if (!hasBudget(c)) return 'No budget';
	const left = c.limitCents - c.spentCents;
	return left >= 0
		? whole(left) + ' left of ' + whole(c.limitCents)
		: whole(-left) + ' over ' + whole(c.limitCents);
}

const result = await load();
// Shares from the exact cents (the API's are rounded to 0.1%, and rounding twice can be off by 1).
if (result.data && result.data.net.expenseCents > 0) {
	const every = result.data.topCategories.concat(result.data.moreCategories || []);
	for (let i = 0; i < every.length; i++)
		every[i].shareOfSpending = every[i].spentCents / result.data.net.expenseCents;
}
const surface = SURFACES.neutral;
const shell = newWidget('neutral');
const root = shell.root;

/**
 * The top `n` categories, then "Other" holding the rest (only when there is any), with colours.
 * The API sends up to 7; anything past those is in the month total.
 */
function categories(data, n) {
	const all = data.topCategories.concat(data.moreCategories || []);
	const shown = all.slice(0, n);
	let rest = data.net.expenseCents;
	for (let i = 0; i < shown.length; i++) rest -= shown[i].spentCents;
	const rows = shown.slice();
	if (rest > 0)
		rows.push({
			name: 'Other',
			sfSymbol: 'ellipsis',
			colorSlot: null,
			spentCents: rest,
			shareOfSpending: data.net.expenseCents > 0 ? rest / data.net.expenseCents : 0,
			limitCents: null,
			other: true
		});
	return rows;
}
function barParts(rows) {
	const parts = [];
	for (let i = 0; i < rows.length; i++)
		parts.push({ cents: rows[i].spentCents, color: categoryColor(rows[i].colorSlot) });
	return parts;
}
function addHeader(parent, title, month) {
	const head = parent.addStack();
	head.centerAlignContent();
	addLabel(head, title);
	addText(head, ' · ' + month, Font.semiboldSystemFont(isXL ? 14 : 13), surface.muted, 1);
	return head;
}
function addEmpty(parent, month) {
	parent.addSpacer();
	addText(parent, 'No spending yet in ' + month, Font.mediumSystemFont(13), surface.muted, 2);
	parent.addSpacer();
}

/** Medium and large rows: badge, name, amount, the figure in a 30 pt column, and on large a bar. */
function addRow(parent, c, width, badge, most) {
	const row = parent.addStack();
	row.layoutVertically();
	row.size = new Size(width, 0);
	if (c.url) row.url = c.url;
	const line = row.addStack();
	line.centerAlignContent();
	addCategoryBadge(line, c, badge);
	line.addSpacer(10);
	const words = line.addStack();
	words.layoutVertically();
	addText(words, shortName(c.name), Font.semiboldSystemFont(isMedium ? 13.5 : 14), TEXT, 1);
	const f = figureFor(c);
	if (AS_LIST)
		addText(words, secondLine(c), Font.mediumSystemFont(11), f.over ? RED_TEXT : surface.muted, 1);
	line.addSpacer();
	addNumber(line, amount(c.spentCents), 13.5, TEXT, 'semibold');
	const fig = line.addStack();
	fig.size = new Size(36, 0);
	fig.addSpacer();
	addText(fig, f.text, Font.semiboldRoundedSystemFont(12), f.over ? RED_TEXT : surface.muted, 1);
	if (isLarge && !AS_LIST) {
		row.addSpacer(5);
		const bar = row.addStack();
		bar.addSpacer(badge + 10);
		let fill = c.spentCents / Math.max(1, most);
		if (SHOW_BUDGET) fill = hasBudget(c) ? Math.min(1, c.spentCents / c.limitCents) : 0;
		addBar(
			bar,
			width - badge - 10 - 36,
			fill,
			f.over ? RED : categoryColor(c.colorSlot),
			surface.track,
			4
		);
	}
	return row;
}

/** The donut for extra large: one segment per category, 3 pt gaps, same order as the tiles. */
function donutImage(size, stroke, rows, total) {
	const scale = 3;
	const d = size * scale;
	const s = stroke * scale;
	const dc = new DrawContext();
	dc.size = new Size(d, d);
	dc.opaque = false;
	dc.respectScreenScale = false;
	const r = (d - s) / 2;
	const gap = (3 * scale) / (2 * Math.PI * r);
	let at = 0;
	for (let i = 0; i < rows.length; i++) {
		const f = rows[i].spentCents / total;
		const run = Math.max(0, f - (rows.length > 1 ? gap : 0));
		drawArc(
			dc,
			d / 2,
			r,
			s,
			-Math.PI / 2 + 2 * Math.PI * at,
			run,
			categoryHex(rows[i].colorSlot),
			false
		);
		at += f;
	}
	return dc.getImage();
}

let url = BASE_URL;
if (isAccessory) {
	if (result.problem) drawAccessory(shell.widget, accessoryProblem(result.problem));
	else {
		const data = result.data;
		const first = data.topCategories[0];
		drawAccessory(shell.widget, {
			inline: first
				? shortName(first.name) +
					' ' +
					amount(first.spentCents) +
					' · ' +
					pct(first.shareOfSpending)
				: 'No spending yet',
			symbol: first ? first.sfSymbol : 'cart',
			circle: { big: compact(data.net.expenseCents), small: 'spent' },
			title: 'Top spending',
			titleRight: monthShort(data),
			big: whole(data.net.expenseCents),
			bar: first ? first.shareOfSpending : null,
			barLabel: first ? shortName(first.name) + ' ' + pct(first.shareOfSpending) : null,
			sub: 'No spending yet'
		});
		url = (data.urls && data.urls.categories) || data.url;
	}
} else if (result.problem) {
	url = drawProblem(root, result);
} else {
	const data = result.data;
	const month = monthShort(data);
	const total = data.net.expenseCents;
	url = (data.urls && data.urls.categories) || data.url;

	if (isSmall) {
		const head = root.addStack();
		head.centerAlignContent();
		// The month goes under the total: "Spending · Dec" beside the button was cut to "Spen…".
		addText(head, 'Spending', Font.semiboldSystemFont(13), TEXT, 1);
		head.addSpacer();
		addRefresh(head, result, surface, true);
		root.addSpacer();
		addHero(root, whole(total), 28);
		addMuted(root, 'spent in ' + month, 12, surface);
		root.addSpacer(8);
		const rows = categories(data, 6);
		addStackedBar(root, INNER, 6, barParts(rows), surface.track);
		root.addSpacer(8);
		const first = data.topCategories[0];
		const line = root.addStack();
		line.centerAlignContent();
		if (first) {
			addDot(line, 8, categoryColor(first.colorSlot));
			line.addSpacer(6);
			addText(line, shortName(first.name), Font.semiboldSystemFont(13), TEXT, 1);
			line.addSpacer();
			addText(
				line,
				pct(first.shareOfSpending),
				Font.semiboldRoundedSystemFont(13),
				surface.muted,
				1
			);
		} else addMuted(line, 'No spending yet', 12, surface);
	} else if (isMedium) {
		const head = addHeader(root, 'Top spending', month);
		head.size = new Size(INNER, 0);
		head.addSpacer();
		addNumber(head, whole(total), 15);
		head.addSpacer(8);
		addRefresh(head, result, surface, false, true);
		root.addSpacer(8);
		// As many rows (about 26 pt each) as fit under the header and bar, up to 3.
		const fit = Math.max(1, Math.min(3, Math.floor((SIZE.height - PAD * 2 - 50) / 26)));
		const rows = categories(data, fit);
		addStackedBar(root, INNER, 6, barParts(categories(data, 6)), surface.track);
		if (data.topCategories.length === 0) addEmpty(root, month);
		else {
			root.addSpacer();
			const shown = rows.filter(function (r) {
				return !r.other;
			});
			for (let i = 0; i < shown.length; i++) {
				addRow(root, shown[i], INNER, 24, shown[0].spentCents);
				if (i < shown.length - 1) root.addSpacer(shown.length === fit ? null : 8);
			}
			root.addSpacer();
		}
	} else if (!isXL) {
		const head = addHeader(root, 'Top spending', month);
		head.size = new Size(INNER, 0);
		head.addSpacer();
		addRefresh(head, result, surface, false);
		root.addSpacer(8);
		addHero(root, whole(total), 34);
		addMuted(
			root,
			data.net.incomeCents > 0
				? 'spent of ' + whole(data.net.incomeCents) + ' earned'
				: 'spent this month',
			12.5,
			surface
		);
		root.addSpacer(10);
		// The bar shows the top 6 and Other; the rows, as many (about 40 pt each) as fit, up to 6.
		const fit = Math.max(1, Math.min(6, Math.floor((SIZE.height - PAD * 2 - 130) / 40)));
		const rows = categories(data, fit);
		addStackedBar(root, INNER, 10, barParts(categories(data, 6)), surface.track);
		if (data.topCategories.length === 0) addEmpty(root, month);
		else {
			root.addSpacer(12);
			const shown = rows.filter(function (r) {
				return !r.other;
			});
			for (let i = 0; i < shown.length; i++) {
				addRow(root, shown[i], INNER, 28, shown[0].spentCents);
				if (i < shown.length - 1) root.addSpacer(shown.length === fit ? null : 10);
			}
			root.addSpacer();
		}
	} else {
		// Extra large: header, donut and refresh | a grid of category tiles.
		const height = SIZE.height - PAD * 2;
		const row = root.addStack();
		const left = row.addStack();
		left.layoutVertically();
		const leftWidth = Math.round(INNER * 0.38);
		left.size = new Size(leftWidth, height);
		addHeader(left, 'Top spending', month);
		left.addSpacer();
		const rows = categories(data, 6);
		const donutSize = Math.min(220, height - 90, leftWidth);
		const donutRow = left.addStack();
		donutRow.size = new Size(leftWidth, donutSize);
		const donut = donutRow.addStack();
		donut.size = new Size(donutSize, donutSize);
		donut.layoutVertically();
		donut.centerAlignContent();
		if (total > 0) donut.backgroundImage = donutImage(donutSize, 22, rows, total);
		else donut.backgroundImage = ringImage(donutSize, 22, 0, '#9AA79E');
		donut.addSpacer();
		const amountRow = donut.addStack();
		amountRow.addSpacer();
		addHero(amountRow, whole(total), 30);
		amountRow.addSpacer();
		const note = donut.addStack();
		note.addSpacer();
		addMuted(
			note,
			data.net.incomeCents > 0
				? 'spent · ' + pct(total / data.net.incomeCents) + ' of earned'
				: 'spent',
			11.5,
			surface
		);
		note.addSpacer();
		donut.addSpacer();
		donutRow.addSpacer();
		left.addSpacer();
		addRefresh(left, result, surface, false);

		row.addSpacer(20);
		const gridWidth = INNER - leftWidth - 20;
		const grid = row.addStack();
		grid.layoutVertically();
		grid.size = new Size(gridWidth, height);
		if (data.topCategories.length === 0) addEmpty(grid, month);
		else {
			const tiles = rows.slice();
			tiles.push({ largest: true });
			const tileWidth = (gridWidth - 10) / 2;
			const lines = Math.ceil(tiles.length / 2);
			const tileHeight = (height - 10 * (lines - 1)) / lines;
			for (let i = 0; i < tiles.length; i += 2) {
				const line = grid.addStack();
				for (let j = i; j < i + 2 && j < tiles.length; j++) {
					const c = tiles[j];
					const tile = line.addStack();
					tile.size = new Size(tileWidth, tileHeight);
					tile.layoutVertically();
					tile.cornerRadius = 14;
					tile.backgroundColor = dynA('#E3E7E4', '#34312D', 0.4);
					tile.setPadding(8, 12, 8, 12);
					if (c.largest) {
						const top = rows[0];
						addMuted(tile, 'Largest', 12, surface);
						tile.addSpacer();
						addText(
							tile,
							shortName(top.name) + ' is ' + pct(top.shareOfSpending) + ' of spending',
							Font.semiboldSystemFont(13.5),
							TEXT,
							2
						);
					} else {
						if (c.url) tile.url = c.url;
						const head = tile.addStack();
						head.centerAlignContent();
						addCategoryBadge(head, c, 22);
						head.addSpacer(8);
						addText(head, shortName(c.name), Font.semiboldSystemFont(13), TEXT, 1);
						head.addSpacer();
						addText(
							head,
							figureFor(c).text,
							Font.semiboldRoundedSystemFont(13),
							figureFor(c).over ? RED_TEXT : surface.muted,
							1
						);
						tile.addSpacer();
						addNumber(tile, amount(c.spentCents), 15);
					}
					if (j === i) line.addSpacer(10);
				}
				if (i + 2 < tiles.length) grid.addSpacer(10);
			}
		}
	}
}

await finish(shell, url);
