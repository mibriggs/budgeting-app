// ─── Budget widget ───
// This month's budgets together as a ring ("$2,871 of $3,900"), green, or red once the budgeted
// spending is over the total. Medium lists three budgeted categories with what's left; large
// adds each category's own ring, the biggest categories with no budget, and what was spent with
// no budget; iPad's extra large adds a callout when a category is over. Small shows the ring and
// how many are over. The Lock Screen sizes show a gauge and the same numbers in the system tint.
// Not a module: joined after common.js (see that file).

const result = await load();
const surface = SURFACES.neutral;
const shell = newWidget('neutral');
const root = shell.root;

function hasLimit(c) {
	return c.limitCents !== null && c.limitCents !== undefined && c.limitCents > 0;
}
function isOver(c) {
	return hasLimit(c) && c.spentCents > c.limitCents;
}
/** "All used", "$89 over" or "$138 left". */
function status(c) {
	const left = c.limitCents - c.spentCents;
	if (left === 0) return 'All used';
	return left < 0 ? whole(-left) + ' over' : whole(left) + ' left';
}
/** Budgeted categories, most spent first. Older servers send no `budgets`: use the top ones. */
function budgetRows(data) {
	if (data.budgets) return data.budgets;
	return data.topCategories.concat(data.moreCategories || []).filter(hasLimit);
}
function unbudgetedRows(data) {
	if (data.unbudgeted) return data.unbudgeted;
	return data.topCategories.concat(data.moreCategories || []).filter(function (c) {
		return !hasLimit(c);
	});
}

/** The big ring with the share used in it. */
function addTotalRing(parent, budget, size, stroke, textSize) {
	const fraction = budget.spentCents / budget.limitCents;
	const over = budget.spentCents > budget.limitCents;
	const ring = addRing(parent, size, stroke, fraction, over ? RED_HEX : GREEN_HEX);
	addNumber(ring, pct(fraction), textSize, over ? RED_TEXT : TEXT);
	return ring;
}
/** A category's icon inside its own 30 pt ring (red when over). */
function addCategoryRing(parent, c, size) {
	const over = isOver(c);
	const hex = over ? RED_HEX : categoryHex(c.colorSlot);
	const ring = addRing(parent, size, 3, c.spentCents / c.limitCents, hex);
	addSymbol(
		ring,
		c.sfSymbol || 'tag',
		Math.round(size * 0.42),
		over ? RED : categoryColor(c.colorSlot)
	);
	return ring;
}
/** Medium rows: name and status over a 4 pt bar. */
function addSlimRow(parent, c, width) {
	const row = parent.addStack();
	row.layoutVertically();
	row.size = new Size(width, 0);
	if (c.url) row.url = c.url;
	const line = row.addStack();
	addText(line, shortName(c.name), Font.semiboldSystemFont(13), TEXT, 1);
	line.addSpacer();
	addText(line, status(c), Font.semiboldSystemFont(12), isOver(c) ? RED_TEXT : surface.muted, 1);
	row.addSpacer(4);
	addBar(
		row,
		width,
		c.spentCents / c.limitCents,
		isOver(c) ? RED : categoryColor(c.colorSlot),
		surface.track,
		4
	);
}
/** Large and XL rows: ring around the icon, name and status, "$339 of $250". */
function addRingRow(parent, c, width) {
	const row = parent.addStack();
	row.size = new Size(width, 0);
	row.centerAlignContent();
	if (c.url) row.url = c.url;
	addCategoryRing(row, c, 30);
	row.addSpacer(10);
	const words = row.addStack();
	words.layoutVertically();
	addText(words, shortName(c.name), Font.semiboldSystemFont(14), TEXT, 1);
	addText(words, status(c), Font.mediumSystemFont(12), isOver(c) ? RED_TEXT : surface.muted, 1);
	row.addSpacer();
	addNumber(row, whole(c.spentCents), 14, isOver(c) ? RED_TEXT : TEXT, 'semibold');
	addText(row, ' of ' + whole(c.limitCents), Font.mediumSystemFont(12), surface.muted, 1);
}
/** A "No budget" chip: icon, name, amount. */
function addChip(parent, c, width) {
	const chip = parent.addStack();
	chip.size = new Size(width, 0);
	chip.backgroundColor = dynA('#E3E7E4', '#34312D', 0.6);
	chip.cornerRadius = 10;
	chip.setPadding(6, 8, 6, 8);
	chip.centerAlignContent();
	if (c.url) chip.url = c.url;
	addCategoryBadge(chip, c, 20);
	chip.addSpacer(6);
	const words = chip.addStack();
	words.layoutVertically();
	addText(words, shortName(c.name), Font.semiboldSystemFont(11.5), TEXT, 1).minimumScaleFactor =
		0.8;
	addNumber(words, whole(c.spentCents), 12, TEXT, 'semibold');
	return chip;
}
function addTotalsLine(parent, label, cents, width) {
	const line = parent.addStack();
	if (width) line.size = new Size(width, 0);
	line.centerAlignContent();
	addMuted(line, label, 12, surface);
	line.addSpacer();
	addNumber(line, whole(cents), 14, TEXT);
	return line;
}
/** "Budget · Dec", "$2,871", "of $3,900" and days left (or "· days left" on one line). */
function addSummary(parent, data, budget, heroSize, oneLine) {
	addLabel(parent, 'Budget · ' + monthShort(data));
	parent.addSpacer(2);
	addHero(parent, whole(budget.spentCents), heroSize);
	if (oneLine)
		addMuted(parent, 'of ' + whole(budget.limitCents) + ' · ' + daysLeftText(data), 12, surface);
	else {
		addMuted(parent, 'of ' + whole(budget.limitCents), 12, surface);
		addMuted(parent, daysLeftText(data), 12, surface);
	}
}
/** No budgets yet: a prompt that opens Budgets. */
function addSetBudget(parent, data) {
	const head = parent.addStack();
	head.centerAlignContent();
	addBadge(head, 'chart.pie', isSmall ? 30 : 34, surface.track, surface.muted);
	head.addSpacer();
	addRefresh(head, result, surface, true);
	parent.addSpacer();
	addText(parent, 'Set a budget', Font.semiboldSystemFont(15), TEXT, 1);
	addMuted(parent, 'All spending ' + whole(data.net.expenseCents), 12, surface);
}

let url = BASE_URL;
if (isAccessory) {
	if (result.problem) drawAccessory(shell.widget, accessoryProblem(result.problem));
	else {
		const data = result.data;
		const budget = data.budget || { limitCents: 0, spentCents: 0 };
		const has = budget.limitCents > 0;
		const fraction = has ? budget.spentCents / budget.limitCents : 0;
		drawAccessory(shell.widget, {
			inline: has
				? 'Budget ' +
					pct(fraction) +
					' · ' +
					whole(budget.spentCents) +
					' of ' +
					whole(budget.limitCents)
				: 'Set a budget',
			symbol: 'chart.pie',
			circle: has
				? { gauge: fraction, big: pct(fraction), small: monthShort(data) }
				: { big: '–', small: 'budget' },
			title: 'Budget',
			titleRight: daysLeftText(data),
			big: has ? whole(budget.spentCents) + ' of ' + whole(budget.limitCents) : 'Set a budget',
			bar: has ? Math.min(1, fraction) : null,
			sub: 'All spending ' + whole(data.net.expenseCents)
		});
		url = (data.urls && data.urls.budgets) || data.url;
	}
} else if (result.problem) {
	url = drawProblem(root, result);
} else {
	const data = result.data;
	// Missing on a server older than the Budget widget: shown as "Set a budget".
	const budget = data.budget || { limitCents: 0, spentCents: 0 };
	const has = budget.limitCents > 0;
	const rows = budgetRows(data);
	const free = unbudgetedRows(data);
	const overCount = rows.filter(isOver).length;
	const notBudgeted = data.net.expenseCents - budget.spentCents;
	url = (data.urls && data.urls.budgets) || data.url;

	if (!has) addSetBudget(root, data);
	else if (isSmall) {
		const top = root.addStack();
		top.centerAlignContent();
		// Smaller widgets (iPad, small iPhones: under ~135 pt inside) get a smaller ring and
		// "11d left", so the text fits across and everything fits down.
		const narrow = INNER < 135;
		const ring = narrow ? 54 : 62;
		addTotalRing(top, budget, ring, 7, narrow ? 13 : 15);
		top.addSpacer();
		const corner = top.addStack();
		corner.layoutVertically();
		corner.size = new Size(0, ring);
		addRefresh(corner, result, surface, true);
		corner.addSpacer();
		root.addSpacer();
		addHero(root, whole(budget.spentCents), 26);
		const days = monthDays(data);
		const left = narrow ? days.inMonth - days.elapsed + 'd left' : daysLeftText(data);
		addMuted(
			root,
			'of ' + whole(budget.limitCents) + ' · ' + left,
			11.5,
			surface
		).minimumScaleFactor = 0.8;
		if (overCount > 0) {
			root.addSpacer(3);
			const over = root.addStack();
			over.centerAlignContent();
			addDot(over, 7, RED);
			over.addSpacer(5);
			addText(over, overCount + ' over budget', Font.semiboldSystemFont(12), RED_TEXT, 1);
		}
	} else if (isMedium) {
		const height = SIZE.height - PAD * 2;
		const row = root.addStack();
		row.centerAlignContent();
		addTotalRing(row, budget, 84, 10, 18);
		row.addSpacer(14);
		const words = row.addStack();
		words.layoutVertically();
		addSummary(words, data, budget, 26, false);
		row.addSpacer(14);
		const listWidth = INNER - 84 - 14 - 14 - 96;
		const list = row.addStack();
		list.layoutVertically();
		list.size = new Size(listWidth, height);
		const head = list.addStack();
		head.addSpacer();
		addRefresh(head, result, surface, true);
		list.addSpacer(4);
		// As many rows (about 32 pt each) as fit under the button, up to 3.
		const fit = Math.max(1, Math.min(3, Math.floor((height - 30) / 32)));
		for (let i = 0; i < rows.length && i < fit; i++) {
			addSlimRow(list, rows[i], listWidth);
			if (i < fit - 1) list.addSpacer(8);
		}
		list.addSpacer();
	} else if (!isXL) {
		const head = root.addStack();
		head.size = new Size(INNER, 0);
		head.centerAlignContent();
		addTotalRing(head, budget, 84, 10, 18);
		head.addSpacer(14);
		const words = head.addStack();
		words.layoutVertically();
		addSummary(words, data, budget, 28, true);
		head.addSpacer();
		const all = head.addStack();
		all.layoutVertically();
		all.size = new Size(0, 84);
		const a1 = all.addStack();
		a1.addSpacer();
		addNumber(a1, whole(data.net.expenseCents), 14);
		const a2 = all.addStack();
		a2.addSpacer();
		addMuted(a2, 'all spending', 11, surface);
		all.addSpacer();
		root.addSpacer(10);
		addSeparator(root, INNER);
		root.addSpacer(10);
		// As many rows (38 pt each) as fit with the header, the "No budget" chips and the footer.
		const fixed = 84 + 21 + (free.length > 0 ? 74 : 0) + 36;
		const fit = Math.max(1, Math.floor((SIZE.height - PAD * 2 - fixed + 8) / 38));
		const shown = Math.min(rows.length, 3, fit);
		for (let i = 0; i < shown; i++) {
			addRingRow(root, rows[i], INNER);
			if (i < shown - 1) root.addSpacer(8);
		}
		root.addSpacer();
		if (free.length > 0) {
			addText(root, 'No budget', Font.semiboldSystemFont(12), surface.muted, 1);
			root.addSpacer(6);
			const chips = root.addStack();
			const count = Math.min(free.length, 3);
			const chipWidth = (INNER - 8 * 2) / 3;
			for (let i = 0; i < count; i++) {
				addChip(chips, free[i], chipWidth);
				if (i < count - 1) chips.addSpacer(8);
			}
			root.addSpacer(8);
		}
		const foot = root.addStack();
		foot.size = new Size(INNER, 0);
		foot.centerAlignContent();
		addMuted(foot, 'Not budgeted', 12, surface);
		foot.addSpacer(6);
		addNumber(foot, whole(notBudgeted), 14);
		foot.addSpacer();
		addRefresh(foot, result, surface, false);
	} else {
		// Extra large: ring and summary | budgets and a callout | no budget and totals.
		const height = SIZE.height - PAD * 2;
		const row = root.addStack();
		const left = row.addStack();
		left.layoutVertically();
		// Columns in proportion to the width (iPad widths run from about 615 to 770 pt).
		const leftWidth = Math.round(INNER * 0.25);
		const rightWidth = Math.round(INNER * 0.24);
		const middleWidth = INNER - leftWidth - rightWidth - 61;
		left.size = new Size(leftWidth, height);
		addLabel(left, 'Budget · ' + monthShort(data));
		left.addSpacer();
		addTotalRing(left, budget, Math.min(150, height - 110, leftWidth), 14, 30);
		left.addSpacer();
		addHero(left, whole(budget.spentCents), 34);
		addMuted(left, 'of ' + whole(budget.limitCents) + ' · ' + daysLeftText(data), 12.5, surface);

		row.addSpacer(20);
		const middle = row.addStack();
		middle.layoutVertically();
		middle.size = new Size(middleWidth, height);
		const mhead = middle.addStack();
		mhead.size = new Size(middleWidth, 0);
		mhead.centerAlignContent();
		addLabel(mhead, 'Budgets');
		mhead.addSpacer();
		addRefresh(mhead, result, surface, false);
		middle.addSpacer(10);
		const worst = rows.filter(isOver).sort(function (a, b) {
			return b.spentCents / b.limitCents - a.spentCents / a.limitCents;
		})[0];
		// As many rows (38 pt each) as fit under the header and above the callout, up to 5.
		const fit = Math.floor((height - 36 - (worst ? 48 : 0) + 8) / 38);
		const shown = Math.min(rows.length, 5, Math.max(1, fit));
		for (let i = 0; i < shown; i++) {
			addRingRow(middle, rows[i], middleWidth);
			if (i < shown - 1) middle.addSpacer(8);
		}
		middle.addSpacer();
		if (worst) {
			const callout = middle.addStack();
			callout.size = new Size(middleWidth, 0);
			callout.backgroundColor = dynA('#DE4A40', '#E5483F', 0.12);
			callout.cornerRadius = 12;
			callout.setPadding(8, 10, 8, 10);
			callout.centerAlignContent();
			addSymbol(callout, 'exclamationmark.triangle', 13, RED_TEXT);
			callout.addSpacer(8);
			addText(
				callout,
				shortName(worst.name) +
					' is ' +
					pct(worst.spentCents / worst.limitCents - 1) +
					' over its budget',
				Font.semiboldSystemFont(12.5),
				RED_TEXT,
				2
			);
			callout.addSpacer();
		}

		row.addSpacer(20);
		addSeparator(row, height, true);
		row.addSpacer(20);
		const right = row.addStack();
		right.layoutVertically();
		right.size = new Size(rightWidth, height);
		addText(right, 'No budget', Font.semiboldSystemFont(12), surface.muted, 1);
		right.addSpacer(8);
		for (let i = 0; i < free.length && i < 4; i++) {
			const line = right.addStack();
			line.size = new Size(rightWidth, 0);
			line.centerAlignContent();
			if (free[i].url) line.url = free[i].url;
			addCategoryBadge(line, free[i], 22);
			line.addSpacer(8);
			addText(line, shortName(free[i].name), Font.semiboldSystemFont(13), TEXT, 1);
			line.addSpacer();
			addNumber(line, whole(free[i].spentCents), 13, TEXT, 'semibold');
			right.addSpacer(8);
		}
		right.addSpacer();
		addTotalsLine(right, 'Not budgeted', notBudgeted, rightWidth);
		right.addSpacer(4);
		addTotalsLine(right, 'All spending', data.net.expenseCents, rightWidth);
	}
}

await finish(shell, url);
