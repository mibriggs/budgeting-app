// ─── Upcoming bills widget ───
// Recurring expenses due in the next 30 days (from tomorrow; today's are already added). Small
// shows the next one; medium the next three with the total; large the total, then this week's
// bills (with how many days away and the card) and the later ones; iPad's and the Mac's extra
// large put the total and the next bill beside "This week" and "Later" columns. The Lock Screen
// sizes show the next bill in the system tint.
// Not a module: joined after common.js (see that file).

const result = await load();
const surface = SURFACES.neutral;
const shell = newWidget('neutral');
const root = shell.root;

const MONTHS_SHORT = [
	'JAN',
	'FEB',
	'MAR',
	'APR',
	'MAY',
	'JUN',
	'JUL',
	'AUG',
	'SEP',
	'OCT',
	'NOV',
	'DEC'
];
// The month on the calendar tiles is red, like the Calendar app's icon.
const TILE_MONTH = RED_TEXT;

/** Older servers send no `bills`: treated as none. */
function billsOf(data) {
	return data.bills || { days: 30, totalCents: 0, upcoming: [], nextLater: null };
}
/** "Dec 23". */
function dayText(bill) {
	const m = Number(bill.date.slice(5, 7));
	const d = Number(bill.date.slice(8, 10));
	const name = MONTHS_SHORT[m - 1];
	return name.charAt(0) + name.slice(1).toLowerCase() + ' ' + d;
}
/** "tomorrow", "in 2 days". */
function awayText(bill) {
	return bill.daysAway === 1 ? 'tomorrow' : 'in ' + bill.daysAway + ' days';
}
/** "Upcoming bills" or "Next bill" on the left; returns the row so the caller can add to its right. */
function addHeader(parent, title) {
	const head = parent.addStack();
	head.size = new Size(INNER, 26);
	head.centerAlignContent();
	addLabel(head, title, 13);
	head.addSpacer();
	return head;
}
/** The calendar tile: "DEC" over "23" on a rounded square. */
function addTile(parent, bill, size) {
	const tile = parent.addStack();
	tile.size = new Size(size, size);
	tile.cornerRadius = 8;
	tile.backgroundColor = surface.track;
	// One fixed-size row per line, with no spacers and no padding: a stack with a set size
	// centres what's in it (checked on a phone). Spacers made it worse: iOS keeps about 8 pt for
	// each, which in a small tile cut "DEC" to "D…".
	tile.layoutVertically();
	const small = size < 26;
	const monthSize = small ? 7 : 8;
	const daySize = size >= 30 ? 13 : small ? 10 : 11;
	const lines = [
		[
			MONTHS_SHORT[Number(bill.date.slice(5, 7)) - 1],
			Font.boldSystemFont(monthSize),
			TILE_MONTH,
			monthSize + 2
		],
		[String(Number(bill.date.slice(8, 10))), Font.boldRoundedSystemFont(daySize), TEXT, daySize + 3]
	];
	for (let i = 0; i < lines.length; i++) {
		const line = tile.addStack();
		line.size = new Size(size, lines[i][3]);
		line.centerAlignContent();
		addText(line, lines[i][0], lines[i][1], lines[i][2], 1).minimumScaleFactor = 0.8;
	}
	return tile;
}
/**
 * A bill row: tile, the category icon and name (with "in 2 days · Apple Card" under it when
 * `sub`), the amount on the right.
 */
function addBillRow(parent, bill, width, tileSize, sub) {
	const row = parent.addStack();
	row.size = new Size(width, 0);
	row.centerAlignContent();
	addTile(row, bill, tileSize);
	row.addSpacer(10);
	const words = row.addStack();
	words.layoutVertically();
	const name = words.addStack();
	name.centerAlignContent();
	addSymbol(name, bill.sfSymbol || 'repeat', 12, categoryColor(bill.colorSlot));
	name.addSpacer(6);
	addText(name, bill.name, Font.semiboldSystemFont(13.5), TEXT, 1);
	if (sub) {
		words.addSpacer(2);
		addMuted(words, sub, 11.5, surface);
	}
	row.addSpacer();
	addNumber(row, amount(bill.amountCents), 14, TEXT, 'semibold');
	return row;
}
/** "in 2 days · Apple Card", or without the card when none is recorded or `noCard`. */
function subText(bill, noCard) {
	return awayText(bill) + (bill.paymentMethodName && !noCard ? ' · ' + bill.paymentMethodName : '');
}
/** The next bill: icon and name, amount, "Dec 23 · in 2 days". */
function addNext(parent, bill, amountSize) {
	const who = parent.addStack();
	who.centerAlignContent();
	addCategoryBadge(who, { colorSlot: bill.colorSlot, sfSymbol: bill.sfSymbol || 'repeat' }, 26);
	who.addSpacer(8);
	addText(who, bill.name, Font.semiboldSystemFont(14), TEXT, 1);
	parent.addSpacer(6);
	addHero(parent, amount(bill.amountCents), amountSize);
	parent.addSpacer(3);
	addMuted(parent, dayText(bill) + ' · ' + awayText(bill), 12, surface);
}
/** Nothing due in the window: says so, and names the next one after it if there is one. */
function addNothingDue(parent, bills) {
	parent.addSpacer();
	addText(parent, 'Nothing due in ' + bills.days + ' days', Font.semiboldSystemFont(14), TEXT, 2);
	parent.addSpacer(2);
	const later = bills.nextLater;
	addMuted(
		parent,
		later ? 'Next: ' + later.name + ', ' + dayText(later) : 'Add bills in Settings → Recurring',
		12,
		surface
	).lineLimit = 2;
}
/** A section label ("This week", "Later"). */
function addSectionLabel(parent, text) {
	addText(parent, text, Font.semiboldSystemFont(11.5), surface.muted, 1);
}

let url = BASE_URL;
if (isAccessory) {
	if (result.problem) drawAccessory(shell.widget, accessoryProblem(result.problem));
	else {
		const data = result.data;
		const bills = billsOf(data);
		const next = bills.upcoming[0];
		drawAccessory(shell.widget, {
			inline: next
				? next.name + ' ' + exact(next.amountCents) + ' · ' + awayText(next)
				: 'No bills due soon',
			symbol: 'calendar',
			circle: next
				? { big: compact(next.amountCents), small: dayText(next) }
				: { big: '–', small: 'bills' },
			title: 'Next bill',
			titleRight: next ? dayText(next) : '',
			big: next ? next.name + ' ' + exact(next.amountCents) : 'No bills due soon',
			sub: next
				? awayText(next).charAt(0).toUpperCase() +
					awayText(next).slice(1) +
					' · ' +
					whole(bills.totalCents) +
					' in ' +
					bills.days +
					' days'
				: 'Nothing in the next ' + bills.days + ' days'
		});
		url = (data.urls && data.urls.bills) || data.url;
	}
} else if (result.problem) {
	url = drawProblem(root, result);
} else {
	const data = result.data;
	const bills = billsOf(data);
	const list = bills.upcoming;
	const next = list[0];
	url = (data.urls && data.urls.bills) || data.url;
	const height = SIZE.height - PAD * 2;

	if (isSmall) {
		const head = addHeader(root, 'Next bill');
		addRefresh(head, result, surface, true);
		if (!next) addNothingDue(root, bills);
		else {
			root.addSpacer();
			addNext(root, next, 26);
		}
	} else if (isMedium) {
		const head = addHeader(root, 'Upcoming bills');
		if (next) {
			addNumber(head, whole(bills.totalCents), 14, TEXT, 'semibold');
			head.addSpacer(8);
		}
		addRefresh(head, result, surface, true);
		if (!next) addNothingDue(root, bills);
		else {
			root.addSpacer();
			const count = Math.min(list.length, 3);
			// Most phones' medium widgets are a few points shorter than three 26 pt rows need (seen
			// on an iPhone 12 Pro), so they get 24 pt tiles 5 pt apart; the taller ones keep 26 and 6.
			const tight = height < 130;
			for (let i = 0; i < count; i++) {
				addBillRow(root, list[i], INNER, tight ? 24 : 26, null);
				if (i < count - 1) root.addSpacer(tight ? 5 : 6);
			}
		}
	} else if (!isXL) {
		const head = addHeader(root, 'Upcoming bills');
		addRefresh(head, result, surface, false);
		if (!next) addNothingDue(root, bills);
		else {
			root.addSpacer(6);
			const hero = root.addStack();
			hero.bottomAlignContent();
			addHero(hero, whole(bills.totalCents), 32);
			hero.addSpacer(8);
			const due = hero.addStack();
			due.setPadding(0, 0, 3, 0);
			addMuted(due, 'due in the next ' + bills.days + ' days', 12.5, surface);
			// As many rows as fit, up to 6: this week's are 32 pt with their label, later ones 26.
			let used = 26 + 6 + 36;
			let soonCount = 0;
			let laterCount = 0;
			for (let i = 0; i < list.length && i < 6; i++) {
				const isSoon = list[i].daysAway <= 7;
				let cost;
				if (isSoon) cost = (soonCount === 0 ? 10 + 20 : 5) + 32;
				else if (laterCount === 0) cost = (soonCount > 0 ? 10 + 1 + 8 : 10) + 20 + 26;
				else cost = 5 + 26;
				if (used + cost > height) break;
				used += cost;
				if (isSoon) soonCount++;
				else laterCount++;
			}
			const shown = list.slice(0, soonCount + laterCount);
			// Room left under the rows goes into the gaps between them (up to 16 pt each), not all
			// at the bottom. 90% of it, since the real widget can be a little shorter than SIZE.
			const gaps = Math.max(0, soonCount - 1) + Math.max(0, laterCount - 1);
			const rowGap = gaps > 0 ? Math.min(16, 5 + Math.floor(((height - used) * 0.9) / gaps)) : 5;
			const soon = shown.filter(function (b) {
				return b.daysAway <= 7;
			});
			const later = shown.filter(function (b) {
				return b.daysAway > 7;
			});
			if (soon.length > 0) {
				root.addSpacer(10);
				addSectionLabel(root, 'This week');
				root.addSpacer(6);
				for (let i = 0; i < soon.length; i++) {
					addBillRow(root, soon[i], INNER, 30, subText(soon[i]));
					if (i < soon.length - 1) root.addSpacer(rowGap);
				}
			}
			if (later.length > 0) {
				root.addSpacer(10);
				if (soon.length > 0) {
					addSeparator(root, INNER);
					root.addSpacer(8);
				}
				addSectionLabel(root, soon.length > 0 ? 'Later' : 'Next ' + bills.days + ' days');
				root.addSpacer(6);
				for (let i = 0; i < later.length; i++) {
					addBillRow(root, later[i], INNER, 26, null);
					if (i < later.length - 1) root.addSpacer(rowGap);
				}
			}
			root.addSpacer();
		}
	} else {
		// Extra large: total and the next bill | this week | later.
		const head = addHeader(root, 'Upcoming bills');
		addRefresh(head, result, surface, false);
		root.addSpacer(12);
		const body = height - 26 - 12;
		if (!next) {
			const box = root.addStack();
			box.layoutVertically();
			box.size = new Size(INNER, body);
			addNothingDue(box, bills);
		} else {
			const row = root.addStack();
			row.size = new Size(INNER, body);
			const leftWidth = 170;
			const colWidth = Math.floor((INNER - leftWidth - 22 * 4 - 2) / 2);
			const left = row.addStack();
			left.layoutVertically();
			left.size = new Size(leftWidth, body);
			addHero(left, whole(bills.totalCents), 34);
			left.addSpacer(4);
			addMuted(left, 'due in the next ' + bills.days + ' days', 12, surface);
			left.addSpacer();
			const card = left.addStack();
			card.layoutVertically();
			card.size = new Size(leftWidth, 0);
			card.backgroundColor = dynA('#E3E7E4', '#34312D', 0.4);
			card.cornerRadius = 14;
			card.setPadding(12, 12, 12, 12);
			addSectionLabel(card, 'Next');
			card.addSpacer(6);
			addNext(card, next, 22);

			const soon = list.filter(function (b) {
				return b.daysAway <= 7;
			});
			const later = list.filter(function (b) {
				return b.daysAway > 7;
			});
			// Too many rows push the label off the top, so count what iOS really uses: 22 pt for the
			// label and its gap, 33 a row (two lines of text, taller than the 30 pt tile) and about 8
			// for the flexible spacer at the bottom. Rows are 8 pt apart, down to 5 to fit one more.
			const rowsRoom = body - 22 - 8;
			const fit = Math.max(1, Math.floor((rowsRoom + 5) / (33 + 5)));
			// The same gap in both columns, so their rows line up.
			const most = Math.min(fit, Math.max(soon.length, later.length));
			const rowGap = most > 1 ? Math.min(8, Math.floor((rowsRoom - most * 33) / (most - 1))) : 8;
			const columns = [
				['This week', soon, 'Nothing due this week'],
				['Later', later, 'Nothing else in ' + bills.days + ' days']
			];
			for (let c = 0; c < columns.length; c++) {
				row.addSpacer(22);
				addSeparator(row, body, true);
				row.addSpacer(22);
				const col = row.addStack();
				col.layoutVertically();
				col.size = new Size(colWidth, body);
				addSectionLabel(col, columns[c][0]);
				col.addSpacer(8);
				const rows = columns[c][1];
				if (rows.length === 0) addMuted(col, columns[c][2], 12, surface);
				for (let i = 0; i < rows.length && i < fit; i++) {
					addBillRow(col, rows[i], colWidth, 30, subText(rows[i], true));
					if (i < Math.min(rows.length, fit) - 1) col.addSpacer(rowGap);
				}
				col.addSpacer();
			}
		}
	}
}

await finish(shell, url);
