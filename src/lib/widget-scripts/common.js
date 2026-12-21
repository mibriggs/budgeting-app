// ─── Shared by all CentJar widgets. Nothing to change below this line. ───
//
// Not a module: Settings → Widget joins a short header (TOKEN, BASE_URL, PREVIEW), this file
// and one widget's file into a single script for Scriptable (https://scriptable.app).
// Plain function syntax only, and no template literals, so the text can be pasted as is.
//
// Look: "Evergreen" (design canvas "CentJar widget family", page 1d). Colours follow the phone's
// light/dark setting, except in drawn images (rings, donut, chart), which Scriptable can't
// switch, so those use colours that read on both.

const CACHE_FILE = 'centjar-widget.json';
const VIEW_FILE = 'centjar-widget-view.json';
const files = FileManager.local();
const cachePath = files.joinPath(files.documentsDirectory(), CACHE_FILE);
const viewPath = files.joinPath(files.documentsDirectory(), VIEW_FILE);
// The size picked on the Home Screen (it can be changed there without touching the code), or
// PREVIEW when run in the app. The Lock Screen sizes ('accessoryInline', 'accessoryCircular',
// 'accessoryRectangular') are drawn by drawAccessory and tinted by iOS.
const family = String(config.widgetFamily || PREVIEW || 'medium');
const isSmall = family === 'small';
const isMedium = family === 'medium';
const isXL = family === 'extraLarge';
// iPadOS 27's tall extra large gets the large layout.
const isLarge = family === 'large' || isXL || family === 'extraLargePortrait';
const isAccessory = family.indexOf('accessory') === 0;

// ─── Colour tokens ───

function dyn(light, dark) {
	return Color.dynamic(new Color(light), new Color(dark));
}
function dynA(light, dark, alpha) {
	return Color.dynamic(new Color(light, alpha), new Color(dark, alpha));
}
const TEXT = dyn('#141915', '#F4F2EF');
const GREEN_TEXT = dyn('#1E7F3A', '#5BD07A');
const RED_TEXT = dyn('#C2352D', '#FF6B5E');
// Amber: the numbers are old (offline, a failed update, or not from today).
const WARN = dyn('#B45309', '#FBBF24');
const GREEN = dyn('#3DAA5C', '#4CB868');
const RED = dyn('#DE4A40', '#E5483F');
// The refresh pill's fill: see-through, so it stays a step off whatever is behind it. iPadOS lays
// a light sheen over the top of every widget, and a solid grey vanished into it there.
const PILL = Color.dynamic(new Color('#000000', 0.07), new Color('#FFFFFF', 0.12));
const SEPARATOR = Color.dynamic(new Color('#0F231A', 0.12), new Color('#FFFFFF', 0.08));
const WHITE = new Color('#FFFFFF');
// For drawn images (one colour for light and dark).
const GREEN_HEX = '#3DAA5C';
const RED_HEX = '#DE4A40';
const GRID_HEX = '#8E9A92';

/**
 * A surface and the colours that go with it. Only Net cash flow is tinted: 'positive' (net ≥ 0)
 * or 'negative'. Everything else, and every widget without real data, is 'neutral'.
 */
const SURFACES = {
	neutral: {
		background: dyn('#F7F8F7', '#201E1C'),
		muted: dyn('#5A625C', '#ADA69D'),
		track: dyn('#E3E7E4', '#34312D'),
		// The chart switch. Light: the track with the selected segment on the surface colour (as in
		// the mockup). Dark: a darker track and a lighter selected segment, so the choice stands out.
		switchTrack: Color.dynamic(new Color('#E3E7E4'), new Color('#000000', 0.28)),
		switchOn: Color.dynamic(new Color('#F7F8F7'), new Color('#FFFFFF', 0.16))
	},
	positive: {
		background: dyn('#E2F2E6', '#18261E'),
		muted: dyn('#445F4E', '#A2B5A8'),
		track: dyn('#C8E1CE', '#2A3B31'),
		switchTrack: Color.dynamic(new Color('#C8E1CE'), new Color('#000000', 0.28)),
		switchOn: Color.dynamic(new Color('#E2F2E6'), new Color('#FFFFFF', 0.16))
	},
	negative: {
		background: dyn('#FBEDEB', '#2C1A19'),
		muted: dyn('#6E4A46', '#CDB0AC'),
		track: dyn('#F1D7D3', '#44292A'),
		switchTrack: Color.dynamic(new Color('#F1D7D3'), new Color('#000000', 0.28)),
		switchOn: Color.dynamic(new Color('#FBEDEB'), new Color('#FFFFFF', 0.16))
	}
};

// Category colours: slot 1–15, kept by the category for good (stored in CentJar). Null is the
// grey "Other". [light, dark].
const SLOTS = [
	null,
	['#2D6BD1', '#5A95F5'],
	['#E0892B', '#F0A245'],
	['#8C5BD6', '#A77CF0'],
	['#1F9AA8', '#3FB8C4'],
	['#3DAA5C', '#4CB868'],
	['#D9487A', '#F06A97'],
	['#C9A21B', '#E6C34A'],
	['#5856D6', '#7D7AFF'],
	['#2E8B7A', '#4FB8A3'],
	['#A0703F', '#C48D5A'],
	['#3A9BDC', '#6CC0F2'],
	['#7C8F2A', '#A5B94A'],
	['#A0428F', '#C96BB8'],
	['#5E7794', '#8CA3BF'],
	['#B9935A', '#D6B27A']
];
const OTHER_SLOT = ['#9AA79E', '#6E8276'];
function slotPair(slot) {
	return (slot && SLOTS[slot]) || OTHER_SLOT;
}
function categoryColor(slot) {
	const p = slotPair(slot);
	return dyn(p[0], p[1]);
}
/** The category colour at 15%, for the circle behind its icon. */
function categoryTint(slot) {
	const p = slotPair(slot);
	return dynA(p[0], p[1], 0.15);
}
function categoryHex(slot) {
	return slotPair(slot)[0];
}

// Short names where space is tight.
const SHORT_NAMES = {
	'Entertainment & Eating Out': 'Eating out',
	Transportation: 'Transport',
	'Medical & Health': 'Health',
	'Personal & Misc.': 'Personal'
};
function shortName(name) {
	return SHORT_NAMES[name] || name;
}

// ─── Sizes ───

/**
 * The widget's size in points (Apple's published sizes per screen). Scriptable can't tell a script
 * its widget's real size, so this is an estimate from the screen, a little under so nothing spills
 * over the edges. Used for bars, charts and columns that need a width.
 */
function widgetSize() {
	const s = Device.screenSize();
	const w = Math.min(s.width, s.height);
	const h = Math.max(s.width, s.height);
	// [small, medium/large width, large height, extra large width]
	let t;
	// A Mac runs Scriptable as its iPad app, so it says it's an iPad. Mac screens are wider for
	// their height (about 1.5:1 or more) than any iPad but the mini, which is under 800 pt.
	if (Device.isPad() && w >= 800 && h / w >= 1.5) t = [170, 364, 382, 752];
	else if (Device.isPad()) {
		if (w >= 1024) t = [170, 378, 378, 795];
		else if (w >= 820) t = [155, 342, 342, 715];
		else if (w >= 810) t = [146, 320, 320, 669];
		else t = [141, 305, 305, 634];
	} else if (w >= 428) t = [170, 364, 382];
	else if (w >= 414) t = [169, 360, 379];
	else if (w >= 390) t = [158, 338, 354];
	else if (h <= 667) t = [148, 321, 324];
	else t = [155, 329, 345];
	// Slack: Home Screen settings (larger icons, iPad's layout) can make widgets a bit smaller.
	const slack = 0.97;
	let size;
	if (family === 'small') size = [t[0], t[0]];
	else if (family === 'medium') size = [t[1], t[0]];
	else if (family === 'extraLarge') size = [t[3] || t[1] * 2, t[2]];
	else if (family === 'extraLargePortrait') size = [t[2], t[3] || t[2] * 2];
	else size = [t[1], t[2]];
	return new Size(Math.floor(size[0] * slack), Math.floor(size[1] * slack));
}
const PAD = isXL ? 20 : 16;
const SIZE = widgetSize();
/**
 * 0.6 while showing the saved numbers (offline or a failed update), 1 otherwise: amounts,
 * percentages and rings are dimmed, still readable, visibly not current. Set by load().
 */
let DIM = 1;
/** Width inside the padding. */
const INNER = SIZE.width - PAD * 2;

// ─── Data ───

// Saved last good response, shown when a new one can't be had.
function readCache() {
	try {
		if (files.fileExists(cachePath)) return JSON.parse(files.readString(cachePath));
	} catch (e) {
		// Unreadable: treat as nothing saved.
	}
	return null;
}
function writeCache(data) {
	try {
		files.writeString(cachePath, JSON.stringify(data));
	} catch (e) {
		// Not saving only means no fallback next time.
	}
}
function clearCache() {
	try {
		if (files.fileExists(cachePath)) files.remove(cachePath);
	} catch (e) {
		// Nothing to do.
	}
}

function looksRight(d) {
	return (
		!!d &&
		typeof d.asOf === 'string' &&
		!!d.net &&
		typeof d.net.netCents === 'number' &&
		Array.isArray(d.topCategories)
	);
}

/**
 * Fetches this month's numbers. Returns { data } when fresh; { data, notice } with the saved
 * copy when offline ('offline') or the server answered badly ('error'); or { problem } when
 * there's nothing to show: 'no-token', 'token' (revoked or wrong), 'offline', 'error'.
 */
async function load() {
	if (!TOKEN || TOKEN === 'PASTE_TOKEN_HERE') return { problem: 'no-token' };
	const req = new Request(BASE_URL + '/api/widget');
	req.headers = { Authorization: 'Bearer ' + TOKEN };
	req.timeoutInterval = 15;
	let body;
	try {
		body = await req.loadString();
	} catch (e) {
		const saved = readCache();
		if (saved) DIM = 0.6;
		return saved ? { data: saved, notice: 'offline' } : { problem: 'offline' };
	}
	const status = req.response ? req.response.statusCode : 0;
	if (status === 401) {
		// Revoked: stop showing the numbers.
		clearCache();
		return { problem: 'token' };
	}
	let data = null;
	if (status === 200) {
		try {
			data = JSON.parse(body);
		} catch (e) {
			data = null;
		}
	}
	if (looksRight(data)) {
		writeCache(data);
		return { data: data };
	}
	const saved = readCache();
	if (saved) DIM = 0.6;
	return saved ? { data: saved, notice: 'error' } : { problem: 'error' };
}

// ─── Chart switch ("This month" | "6 months"), remembered per widget ───

/** Which saved choice this widget uses: the script, plus the widget's Parameter if it has one. */
function viewKey() {
	const param = args.widgetParameter ? String(args.widgetParameter) : '';
	return Script.name() + (param ? ':' + param : '');
}
function readViews() {
	try {
		if (files.fileExists(viewPath)) return JSON.parse(files.readString(viewPath)) || {};
	} catch (e) {
		// Unreadable: defaults.
	}
	return {};
}
/** 'month' (the default) or 'six'. A tap on the switch saves the new choice first. */
function chartView() {
	const views = readViews();
	const action = args.widgetAction;
	const id = action && action.id ? String(action.id) : '';
	if (id.indexOf('view:') === 0) {
		views[viewKey()] = id === 'view:six' ? 'six' : 'month';
		try {
			files.writeString(viewPath, JSON.stringify(views));
		} catch (e) {
			// Not saved: shows the choice this once.
		}
	}
	return views[viewKey()] === 'six' ? 'six' : 'month';
}

// ─── Numbers and dates ───

function commas(n) {
	return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
/** "$695.77", "$12,345.67". No sign. */
function exact(cents) {
	const c = Math.round(Math.abs(cents));
	const cs = String(c % 100);
	return '$' + commas(Math.floor(c / 100)) + '.' + (cs.length < 2 ? '0' + cs : cs);
}
/** "$4,577". No sign. */
function whole(cents) {
	return '$' + commas(Math.round(Math.abs(cents) / 100));
}
/** Cents under $1,000 ("$339.20"), whole dollars from there ("$2,270"). */
function amount(cents) {
	return Math.abs(cents) < 100000 ? exact(cents) : whole(cents);
}
/** "$4.6K", "$1.2M", whole dollars under $1,000. */
function compact(cents) {
	const d = Math.abs(cents) / 100;
	if (d >= 999950) return '$' + (d / 1000000).toFixed(1) + 'M';
	if (d >= 999.5) return '$' + (d / 1000).toFixed(1) + 'K';
	return '$' + Math.round(d);
}
// Kept for older callers: compact over $1,000, cents under.
function money(cents) {
	return Math.abs(cents) >= 99999.5 ? compact(cents) : exact(cents);
}
/** "+" or the real minus sign (U+2212). */
function sign(cents) {
	return cents < 0 ? '\u2212' : '+';
}
function pct(fraction) {
	return Math.round(fraction * 100) + '%';
}
function monthShort(data) {
	return data.monthLabel.split(' ')[0];
}
function monthLong(d) {
	const f = new DateFormatter();
	f.dateFormat = 'MMMM';
	return f.string(d);
}

function sameDay(a, b) {
	return a.toDateString() === b.toDateString();
}
function isToday(iso) {
	return sameDay(new Date(iso), new Date());
}
// "1:49 PM" today, "Yesterday 1:49 PM", or "Nov 12".
function whenText(iso) {
	const at = new Date(iso);
	const now = new Date();
	const time = new DateFormatter();
	time.dateFormat = 'h:mm a';
	if (sameDay(at, now)) return time.string(at);
	const yesterday = new Date(now.getTime());
	yesterday.setDate(now.getDate() - 1);
	if (sameDay(at, yesterday)) return 'Yesterday ' + time.string(at);
	const day = new DateFormatter();
	day.dateFormat = 'MMM d';
	return day.string(at);
}
/** Days in the month and days so far, from the server, or worked out from `asOf`. */
function monthDays(data) {
	if (data.days) return data.days;
	const y = Number(data.asOf.slice(0, 4));
	const m = Number(data.asOf.slice(5, 7));
	return { inMonth: new Date(y, m, 0).getDate(), elapsed: Number(data.asOf.slice(8, 10)) };
}
function daysLeftText(data) {
	const d = monthDays(data);
	const left = d.inMonth - d.elapsed;
	return left + (left === 1 ? ' day left' : ' days left');
}

// ─── Drawing helpers ───

function addText(parent, value, font, color, lines) {
	const t = parent.addText(value);
	t.font = font;
	t.textColor = color || TEXT;
	if (lines) t.lineLimit = lines;
	// Saved numbers: amounts and percentages dimmed (see DIM).
	if (DIM < 1 && /[$%]/.test(value)) t.textOpacity = DIM;
	return t;
}
/** A hero number: rounded bold, shrinks rather than truncates. */
function addHero(parent, value, size, color) {
	const t = addText(parent, value, Font.boldRoundedSystemFont(size), color || TEXT, 1);
	t.minimumScaleFactor = 0.7;
	return t;
}
function addNumber(parent, value, size, color, weight) {
	const font =
		weight === 'semibold' ? Font.semiboldRoundedSystemFont(size) : Font.boldRoundedSystemFont(size);
	const t = addText(parent, value, font, color || TEXT, 1);
	t.minimumScaleFactor = 0.7;
	return t;
}
function addLabel(parent, value, size) {
	return addText(parent, value, Font.semiboldSystemFont(size || (isXL ? 14 : 13)), TEXT, 1);
}
function addMuted(parent, value, size, surface) {
	return addText(parent, value, Font.mediumSystemFont(size || 12), surface.muted, 1);
}

function symbolImage(name, font) {
	const symbol = SFSymbol.named(name) || SFSymbol.named('tag');
	if (font) symbol.applyFont(font);
	return symbol.image;
}
function addSymbol(parent, name, size, color, weight) {
	const font = weight === 'heavy' ? Font.heavySystemFont(size) : Font.semiboldSystemFont(size);
	const image = parent.addImage(symbolImage(name, font));
	image.imageSize = new Size(size, size);
	image.tintColor = color;
	return image;
}

/** A filled circle with an SF Symbol: the widget badge (white icon, ~56% of the circle). */
function addBadge(parent, name, size, fill, tint) {
	const chip = parent.addStack();
	chip.size = new Size(size, size);
	chip.cornerRadius = size / 2;
	chip.backgroundColor = fill;
	chip.centerAlignContent();
	addSymbol(chip, name, Math.round(size * 0.5), tint || WHITE, 'heavy');
	return chip;
}
/** A category's icon in its colour, on a 15% circle of the same colour. */
function addCategoryBadge(parent, c, size) {
	const chip = parent.addStack();
	chip.size = new Size(size, size);
	chip.cornerRadius = size / 2;
	chip.backgroundColor = categoryTint(c.colorSlot);
	chip.centerAlignContent();
	addSymbol(chip, c.sfSymbol || 'tag', Math.round(size * 0.5), categoryColor(c.colorSlot));
	return chip;
}
function addDot(parent, size, color) {
	const dot = parent.addStack();
	dot.size = new Size(size, size);
	dot.cornerRadius = size / 2;
	dot.backgroundColor = color;
	return dot;
}

/** A capsule bar `width` wide, `fraction` (0–1) filled. */
function addBar(parent, width, fraction, fill, track, height) {
	const h = height || 8;
	const bar = parent.addStack();
	bar.size = new Size(width, h);
	bar.cornerRadius = h / 2;
	bar.backgroundColor = track;
	const filled = Math.max(0, Math.min(1, fraction)) * width;
	if (filled > 0) {
		const part = bar.addStack();
		part.size = new Size(Math.max(filled, h), h);
		part.cornerRadius = h / 2;
		part.backgroundColor = fill;
	}
	bar.addSpacer();
	return bar;
}

/**
 * One segment per category, width by amount, 2 pt gaps, corner radius 3. `parts` is
 * [{ cents, color }], in row order with Other last.
 */
function addStackedBar(parent, width, height, parts, track) {
	const bar = parent.addStack();
	bar.size = new Size(width, height);
	let total = 0;
	const shown = [];
	for (let i = 0; i < parts.length; i++)
		if (parts[i].cents > 0) {
			shown.push(parts[i]);
			total += parts[i].cents;
		}
	if (total <= 0) {
		bar.backgroundColor = track;
		bar.cornerRadius = 3;
		return bar;
	}
	const room = width - 2 * (shown.length - 1);
	for (let i = 0; i < shown.length; i++) {
		const seg = bar.addStack();
		seg.size = new Size(Math.max(2, (shown[i].cents / total) * room), height);
		seg.cornerRadius = 3;
		seg.backgroundColor = shown[i].color;
		if (i < shown.length - 1) bar.addSpacer(2);
	}
	return bar;
}

/** A 1 pt separator line. Vertical when `vertical`, `length` long. */
function addSeparator(parent, length, vertical) {
	const line = parent.addStack();
	line.size = vertical ? new Size(1, length) : new Size(length, 1);
	line.backgroundColor = SEPARATOR;
	return line;
}

/**
 * A ring as an image: `fraction` (0–1) filled from 12 o'clock, clockwise, round caps, on a faint
 * track of the same colour. Drawn at 3x so it stays sharp.
 */
function ringImage(size, stroke, fraction, hex) {
	const scale = 3;
	const d = size * scale;
	const s = stroke * scale;
	const dc = new DrawContext();
	dc.size = new Size(d, d);
	dc.opaque = false;
	dc.respectScreenScale = false;
	dc.setLineWidth(s);
	dc.setStrokeColor(new Color(hex, 0.2 * DIM));
	dc.strokeEllipse(new Rect(s / 2, s / 2, d - s, d - s));
	drawArc(dc, d / 2, (d - s) / 2, s, -Math.PI / 2, Math.max(0, Math.min(1, fraction)), hex, true);
	return dc.getImage();
}
/** An arc from angle `from`, `fraction` of a full turn, as short lines (Scriptable has no arcs). */
function drawArc(dc, mid, r, s, from, fraction, hex, roundCaps) {
	if (fraction <= 0) return;
	const steps = Math.max(2, Math.ceil(fraction * 120));
	const points = [];
	for (let i = 0; i <= steps; i++) {
		const a = from + 2 * Math.PI * fraction * (i / steps);
		points.push(new Point(mid + r * Math.cos(a), mid + r * Math.sin(a)));
	}
	const path = new Path();
	path.addLines(points);
	dc.addPath(path);
	dc.setLineWidth(s);
	dc.setStrokeColor(new Color(hex, DIM));
	dc.strokePath();
	if (roundCaps) {
		dc.setFillColor(new Color(hex, DIM));
		const ends = [points[0], points[points.length - 1]];
		for (let i = 0; i < ends.length; i++)
			dc.fillEllipse(new Rect(ends[i].x - s / 2, ends[i].y - s / 2, s, s));
	}
}
/** A stack with a ring behind it, for text or an icon on top. */
function addRing(parent, size, stroke, fraction, hex) {
	const box = parent.addStack();
	box.size = new Size(size, size);
	box.backgroundImage = ringImage(size, stroke, fraction, hex);
	box.centerAlignContent();
	return box;
}

/**
 * "Updated 2:49 PM" with ↻ as a pill (see PILL); tapping it reloads the
 * widget. When the numbers are old it says why, in amber: "Offline · 2:49 PM" (wifi.slash),
 * "Couldn't update · 2:49 PM" (triangle) or "Updated Yesterday 2:49 PM". `iconOnly` for tight
 * spots: a 26 pt circle. `short` for a narrow row: only the time ("5:02 PM"); the icon still
 * says offline or failed. Drawn here and made tappable with setAction (a plain widget button would
 * draw the system's own capsule); the tap re-runs the script, which loads fresh numbers.
 */
function addRefresh(parent, result, surface, iconOnly, short) {
	const when = result.data ? whenText(result.data.asOf) : '';
	let icon = 'arrow.clockwise';
	let label = 'Updated ' + when;
	if (result.notice === 'offline' || result.problem === 'offline') {
		icon = 'wifi.slash';
		label = when ? 'Offline · ' + when : 'Try again';
	} else if (result.notice === 'error' || result.problem === 'error') {
		icon = 'exclamationmark.triangle';
		label = when ? 'Couldn’t update · ' + when : 'Try again';
	}
	const warn = !!result.notice || (!!result.data && !isToday(result.data.asOf));
	const shown = short && when ? when : label;
	const color = warn ? WARN : TEXT;
	const pill = parent.addStack();
	pill.backgroundColor = PILL;
	pill.cornerRadius = 13;
	pill.centerAlignContent();
	const action = 'Refresh, ' + label.charAt(0).toLowerCase() + label.slice(1);
	if (iconOnly) {
		// The circle is drawn by this stack and the tap goes on one inside it.
		pill.size = new Size(26, 26);
		const tap = pill.addStack();
		tap.size = new Size(26, 26);
		tap.centerAlignContent();
		// ↻'s arrowhead sticks up and right, so a centred image puts the circle of the arrow
		// low and left; nudge it up 1.5 pt and right 0.5 pt so the arc sits in the middle.
		tap.setPadding(0, 1, 3, 0);
		addSymbol(tap, icon, 12, color);
		tap.setAction(action, { id: 'refresh' });
		return pill;
	}
	pill.size = new Size(0, 26);
	pill.setPadding(0, 10, 0, 10);
	addSymbol(pill, icon, 12, color);
	pill.addSpacer(5);
	addText(pill, shown, Font.semiboldSystemFont(11.5), color, 1);
	pill.setAction(action, { id: 'refresh' });
	return pill;
}

/**
 * The chart switch: "This month" | "6 months", the chosen one on a lighter segment (see
 * switchTrack and switchOn in SURFACES). Each segment is a stack drawn here and made tappable with setAction (a
 * plain widget button would draw the system's own capsule); the script saves the tap
 * (chartView).
 */
function addViewSwitch(parent, view, surface) {
	const track = parent.addStack();
	track.backgroundColor = surface.switchTrack;
	track.cornerRadius = 13;
	track.size = new Size(0, 26);
	track.setPadding(2, 2, 2, 2);
	track.centerAlignContent();
	const options = [
		['month', 'This month', 'view:month'],
		['six', '6 months', 'view:six']
	];
	for (let i = 0; i < options.length; i++) {
		const on = options[i][0] === view;
		const seg = track.addStack();
		seg.size = new Size(0, 22);
		seg.cornerRadius = 11;
		seg.setPadding(0, 9, 0, 9);
		seg.centerAlignContent();
		if (on) seg.backgroundColor = surface.switchOn;
		addText(seg, options[i][1], Font.semiboldSystemFont(11.5), on ? TEXT : surface.muted, 1);
		seg.setAction(options[i][1] + (on ? ', selected' : ''), { id: options[i][2] });
	}
	return track;
}

/** Earned / Spent dots, for the chart header. */
function addLegend(parent, surface) {
	const row = parent.addStack();
	row.centerAlignContent();
	addDot(row, 7, GREEN);
	row.addSpacer(4);
	addMuted(row, 'Earned', 11.5, surface);
	row.addSpacer(10);
	addDot(row, 7, RED);
	row.addSpacer(4);
	addMuted(row, 'Spent', 11.5, surface);
	return row;
}

/**
 * This month's running totals (§6): earned as a green step line, spent as a red line with a
 * faint area under it, dashed gridlines at 0, ½ and the top, a line at today, dots at the ends,
 * nothing after today. Then "Dec 1 · Today · Dec 31" under it.
 */
function addMonthChart(parent, data, width, height, surface) {
	const days = monthDays(data);
	const series = data.daily || [];
	let top = Math.max(data.net.incomeCents, data.net.expenseCents, 1);
	for (let i = 0; i < series.length; i++)
		top = Math.max(top, series[i].earnedCents, series[i].spentCents);
	// Round the top up to a tidy number.
	const step = Math.pow(10, Math.floor(Math.log10(top)));
	top = Math.ceil(top / (step / 2)) * (step / 2);

	const scale = 3;
	const w = width * scale;
	const h = height * scale;
	const pad = 4 * scale;
	const dc = new DrawContext();
	dc.size = new Size(w, h);
	dc.opaque = false;
	dc.respectScreenScale = false;
	const x = function (day) {
		return pad + ((day - 1) / Math.max(1, days.inMonth - 1)) * (w - pad * 2);
	};
	const y = function (cents) {
		return h - pad - (cents / top) * (h - pad * 2);
	};

	// Dashed gridlines.
	dc.setStrokeColor(new Color(GRID_HEX, 0.35));
	dc.setLineWidth(scale);
	const grid = [0, top / 2, top];
	for (let g = 0; g < grid.length; g++) {
		const gy = y(grid[g]);
		for (let gx = pad; gx < w - pad; gx += 5 * scale) {
			const dash = new Path();
			dash.addLines([new Point(gx, gy), new Point(Math.min(gx + 2 * scale, w - pad), gy)]);
			dc.addPath(dash);
			dc.strokePath();
		}
	}
	// Today.
	const tx = x(days.elapsed);
	const today = new Path();
	today.addLines([new Point(tx, pad), new Point(tx, h - pad)]);
	dc.addPath(today);
	dc.setStrokeColor(new Color(GRID_HEX, 0.45));
	dc.strokePath();

	if (series.length > 0) {
		// Spent: area, then line.
		const spent = [];
		for (let i = 0; i < series.length; i++)
			spent.push(new Point(x(series[i].day), y(series[i].spentCents)));
		const area = new Path();
		area.addLines(
			[new Point(spent[0].x, y(0))].concat(spent, [new Point(spent[spent.length - 1].x, y(0))])
		);
		area.closeSubpath();
		dc.addPath(area);
		dc.setFillColor(new Color(RED_HEX, 0.12));
		dc.fillPath();
		const line = new Path();
		line.addLines(spent);
		dc.addPath(line);
		dc.setStrokeColor(new Color(RED_HEX));
		dc.setLineWidth(2.2 * scale);
		dc.strokePath();

		// Earned: a step line (flat until the day money arrives, then up).
		const earned = [];
		for (let i = 0; i < series.length; i++) {
			const px = x(series[i].day);
			if (i > 0) earned.push(new Point(px, y(series[i - 1].earnedCents)));
			earned.push(new Point(px, y(series[i].earnedCents)));
		}
		const steps = new Path();
		steps.addLines(earned);
		dc.addPath(steps);
		dc.setStrokeColor(new Color(GREEN_HEX));
		dc.strokePath();

		const r = 3.5 * scale;
		const ends = [
			[spent[spent.length - 1], RED_HEX],
			[earned[earned.length - 1], GREEN_HEX]
		];
		for (let i = 0; i < ends.length; i++) {
			dc.setFillColor(new Color(ends[i][1]));
			dc.fillEllipse(new Rect(ends[i][0].x - r, ends[i][0].y - r, r * 2, r * 2));
		}
	}

	const box = parent.addStack();
	box.layoutVertically();
	const image = box.addImage(dc.getImage());
	image.imageSize = new Size(width, height);
	box.addSpacer(4);
	const labels = box.addStack();
	labels.size = new Size(width, 0);
	const month = monthShort(data);
	addMuted(labels, month + ' 1', 11, surface);
	// "Today" roughly under the today line, unless it would run into the end labels.
	const at = tx / scale / width;
	if (at > 0.22 && at < 0.78) {
		labels.addSpacer(Math.max(0, tx / scale - 44 - 16));
		addMuted(labels, 'Today', 11, surface);
	}
	labels.addSpacer();
	addMuted(labels, month + ' ' + days.inMonth, 11, surface);
	return box;
}

/**
 * The last 6 months (§6b): earned and spent bars side by side, the current month outlined
 * ("so far"), a grey stub and "–" for a month with no data, each month's net under it.
 */
function addSixMonths(parent, data, width, height, surface) {
	const months = data.months || [];
	let most = 1;
	for (let i = 0; i < months.length; i++)
		most = Math.max(most, months[i].incomeCents, months[i].expenseCents);
	const bw = isXL ? 12 : 11;
	const col = width / Math.max(1, months.length);
	const barHeight = function (cents) {
		return Math.max(4, Math.round((cents / most) * height));
	};

	const chart = parent.addStack();
	chart.size = new Size(width, 0);
	for (let i = 0; i < months.length; i++) {
		const m = months[i];
		const isNow = i === months.length - 1;
		const hasData = m.incomeCents > 0 || m.expenseCents > 0;
		const column = chart.addStack();
		column.layoutVertically();
		column.size = new Size(col, 0);

		const bars = column.addStack();
		bars.size = new Size(col, height);
		bars.bottomAlignContent();
		bars.addSpacer();
		if (!hasData) {
			const stub = bars.addStack();
			stub.size = new Size(bw * 2 + 3, 4);
			stub.cornerRadius = 2;
			stub.backgroundColor = surface.track;
		} else {
			const pair = [
				[m.incomeCents, GREEN, ['#3DAA5C', '#4CB868']],
				[m.expenseCents, RED, ['#DE4A40', '#E5483F']]
			];
			for (let j = 0; j < pair.length; j++) {
				const b = bars.addStack();
				b.size = new Size(bw, barHeight(pair[j][0]));
				b.cornerRadius = 3;
				if (isNow) {
					// In progress: 30% fill with an outline in the full colour.
					b.backgroundColor = dynA(pair[j][2][0], pair[j][2][1], 0.3);
					b.borderColor = pair[j][1];
					b.borderWidth = 1.5;
				} else b.backgroundColor = pair[j][1];
				if (j === 0) bars.addSpacer(3);
			}
		}
		bars.addSpacer();

		column.addSpacer(5);
		const name = column.addStack();
		name.size = new Size(col, 0);
		name.addSpacer();
		addText(
			name,
			m.label,
			isNow ? Font.boldSystemFont(11.5) : Font.mediumSystemFont(11.5),
			isNow ? TEXT : surface.muted,
			1
		);
		name.addSpacer();
		const netRow = column.addStack();
		netRow.size = new Size(col, 0);
		netRow.addSpacer();
		if (hasData) {
			const diff = m.incomeCents - m.expenseCents;
			const t = addText(
				netRow,
				sign(diff) + whole(diff),
				Font.semiboldRoundedSystemFont(10.5),
				diff >= 0 ? GREEN_TEXT : RED_TEXT,
				1
			);
			t.minimumScaleFactor = 0.7;
		} else addMuted(netRow, '–', 10.5, surface);
		netRow.addSpacer();
		if (isNow && hasData) {
			const sofar = column.addStack();
			sofar.size = new Size(col, 0);
			sofar.addSpacer();
			addText(sofar, 'so far', Font.mediumSystemFont(9.5), surface.muted, 1);
			sofar.addSpacer();
		}
	}
	return chart;
}

/**
 * The chart area of Large and XL Net cash flow: the switch and the legend, then the chosen chart.
 */
function addChartSection(parent, data, view, width, height, surface) {
	const head = parent.addStack();
	head.size = new Size(width, 0);
	head.centerAlignContent();
	addViewSwitch(head, view, surface);
	head.addSpacer();
	// The switch and legend need about 270 pt side by side; narrower, the legend goes under it.
	if (width >= 270) addLegend(head, surface);
	else {
		parent.addSpacer(6);
		addLegend(parent, surface);
	}
	parent.addSpacer(8);
	if (view === 'six') addSixMonths(parent, data, width, height, surface);
	else addMonthChart(parent, data, width, height, surface);
}

// ─── Modes without numbers ───

const PROBLEMS = {
	'no-token': ['key', 'Paste your token', 'Make one in CentJar: Settings → Widget'],
	token: ['key', 'Widget needs a new token', 'Make one in CentJar: Settings → Widget'],
	offline: ['wifi.slash', 'Can’t reach CentJar', 'Check your connection.'],
	error: ['exclamationmark.triangle', 'Couldn’t load data', 'CentJar didn’t answer properly.']
};

/**
 * The whole widget is a message: nothing to show, or old numbers would mislead. Neutral surface,
 * the problem's symbol in a muted badge, and a retry button when trying again could help.
 * Returns where a tap goes.
 */
function drawProblem(root, result) {
	const problem = result.problem;
	const p = PROBLEMS[problem];
	const surface = SURFACES.neutral;
	const canRetry = problem === 'offline' || problem === 'error';
	const head = root.addStack();
	head.centerAlignContent();
	addBadge(head, p[0], isSmall ? 30 : 34, surface.track, surface.muted);
	head.addSpacer();
	if (canRetry && !isSmall) addRefresh(head, result, surface, false);
	else if (canRetry) addRefresh(head, result, surface, true);
	root.addSpacer();
	addText(root, p[1], Font.semiboldSystemFont(isSmall ? 14 : 15), TEXT, 2);
	root.addSpacer(2);
	addText(root, p[2], Font.mediumSystemFont(12), surface.muted, 2);
	return problem === 'no-token' || problem === 'token' ? BASE_URL + '/settings/widget' : BASE_URL;
}

// ─── Lock Screen ───
// iOS draws these in one tint over the wallpaper, so no brand colours.

/** The ¾ gauge for the circular budget widget (drawn; iOS tints it). */
function gaugeImage(size, fraction) {
	const scale = 3;
	const d = size * scale;
	const s = 4 * scale;
	const dc = new DrawContext();
	dc.size = new Size(d, d);
	dc.opaque = false;
	dc.respectScreenScale = false;
	const start = Math.PI * 0.75;
	const mid = d / 2;
	const r = (d - s) / 2;
	// Track: ¾ of a turn, faint; value on top.
	const trackPts = [];
	for (let i = 0; i <= 90; i++) {
		const a = start + 1.5 * Math.PI * (i / 90);
		trackPts.push(new Point(mid + r * Math.cos(a), mid + r * Math.sin(a)));
	}
	const track = new Path();
	track.addLines(trackPts);
	dc.addPath(track);
	dc.setLineWidth(s);
	dc.setStrokeColor(new Color('#FFFFFF', 0.3));
	dc.strokePath();
	drawArc(dc, mid, r, s, start, 0.75 * Math.max(0, Math.min(1, fraction)), '#FFFFFF', true);
	return dc.getImage();
}

/**
 * `a` = { inline, symbol, circle: { gauge?, big, small }, title, big, bar?, barLabel, sub }.
 * Inline: symbol + one line. Circular: a ¾ gauge (or the symbol) with a big and a small line.
 * Rectangular: symbol + title, a big number, then a bar with a note (or a line of text).
 */
function drawAccessory(widget, a) {
	if (family === 'accessoryInline') {
		const row = widget.addStack();
		addSymbol(row, a.symbol, 12, TEXT);
		addText(row, ' ' + a.inline, Font.semiboldSystemFont(12), TEXT, 1);
		return;
	}
	if (family === 'accessoryCircular') {
		widget.addAccessoryWidgetBackground = true;
		const c = a.circle;
		const box = widget.addStack();
		box.size = new Size(60, 60);
		box.layoutVertically();
		box.centerAlignContent();
		if (c.gauge !== undefined && c.gauge !== null) box.backgroundImage = gaugeImage(60, c.gauge);
		box.addSpacer();
		if (c.gauge === undefined || c.gauge === null) {
			const icon = box.addStack();
			icon.addSpacer();
			addSymbol(icon, a.symbol, 12, TEXT, 'heavy');
			icon.addSpacer();
		}
		const big = box.addStack();
		big.addSpacer();
		const hasGauge = c.gauge !== undefined && c.gauge !== null;
		const t = addText(big, c.big, Font.boldRoundedSystemFont(hasGauge ? 19 : 16), TEXT, 1);
		t.minimumScaleFactor = 0.5;
		big.addSpacer();
		const small = box.addStack();
		small.addSpacer();
		addText(small, c.small, Font.mediumSystemFont(10), TEXT, 1);
		small.addSpacer();
		box.addSpacer();
		return;
	}
	const head = widget.addStack();
	head.centerAlignContent();
	addSymbol(head, a.symbol, 12, TEXT, 'heavy');
	head.addSpacer(4);
	// "(old)" as before when the numbers are the saved ones.
	addText(head, a.title + (DIM < 1 ? ' (old)' : ''), Font.semiboldSystemFont(13), TEXT, 1);
	if (a.titleRight) {
		head.addSpacer();
		addText(head, a.titleRight, Font.mediumSystemFont(12), TEXT, 1).textOpacity = 0.75;
	}
	const big = addText(widget, a.big, Font.boldRoundedSystemFont(22), TEXT, 1);
	big.minimumScaleFactor = 0.6;
	if (a.bar !== undefined && a.bar !== null) {
		const row = widget.addStack();
		row.centerAlignContent();
		addBar(row, a.barLabel ? 92 : 150, a.bar, TEXT, new Color('#FFFFFF', 0.3), 6);
		if (a.barLabel) {
			row.addSpacer(6);
			addText(row, a.barLabel, Font.mediumSystemFont(11), TEXT, 1);
		}
	} else if (a.sub) addText(widget, a.sub, Font.mediumSystemFont(12), TEXT, 1);
}

/**
 * The pre-redesign Lock Screen look (kept for Net cash flow by request): plain lines of text the
 * system tints. `a` = { inline, symbol, circle, title, lines }: the one-line version, the
 * circular version's symbol and short text, and the rectangular version's title and up to three
 * lines.
 */
function drawAccessoryLines(widget, a) {
	if (family === 'accessoryInline') {
		addText(widget, a.inline, Font.systemFont(12), TEXT, 1);
		return;
	}
	if (family === 'accessoryCircular') {
		widget.addSpacer();
		const iconRow = widget.addStack();
		iconRow.addSpacer();
		const image = iconRow.addImage(symbolImage(a.symbol));
		image.imageSize = new Size(16, 16);
		image.tintColor = TEXT;
		iconRow.addSpacer();
		const textRow = widget.addStack();
		textRow.addSpacer();
		const t = addText(textRow, a.circle, Font.boldSystemFont(12), TEXT, 1);
		t.minimumScaleFactor = 0.5;
		textRow.addSpacer();
		widget.addSpacer();
		return;
	}
	addText(widget, a.title, Font.semiboldSystemFont(12), TEXT, 1);
	for (let i = 0; i < a.lines.length && i < 3; i++) {
		const t = addText(
			widget,
			a.lines[i],
			i === 0 ? Font.boldSystemFont(14) : Font.systemFont(12),
			TEXT,
			1
		);
		t.minimumScaleFactor = 0.7;
	}
}

/** A problem on the Lock Screen: just its title (see PROBLEMS). */
function accessoryProblem(problem) {
	const p = PROBLEMS[problem];
	return {
		inline: 'CentJar: ' + p[1],
		symbol: p[0],
		circle: { big: '!', small: 'CentJar' },
		title: 'CentJar',
		big: p[1],
		sub: p[2]
	};
}

// ─── Widget shell ───

/**
 * A new widget on `surface` with the family's padding, and the root stack everything goes in.
 * The tap target goes on the root stack, not the widget, so buttons inside still work.
 */
function newWidget(surfaceName) {
	const widget = new ListWidget();
	// The Lock Screen sizes draw straight onto the widget (drawAccessory).
	if (isAccessory) return { widget: widget, root: widget };
	const root = widget.addStack();
	root.layoutVertically();
	widget.backgroundColor = SURFACES[surfaceName].background;
	widget.setPadding(PAD, PAD, PAD, PAD);
	root.size = new Size(INNER, SIZE.height - PAD * 2);
	return { widget: widget, root: root };
}

/** Shows the widget (or a preview when run in the app) and tells iOS when to check again. */
async function finish(shell, url) {
	if (isAccessory) shell.widget.url = url;
	else shell.root.url = url;
	// Every 15 minutes, and just after midnight so "days left" and "Today" roll over.
	const soon = new Date(Date.now() + 15 * 60 * 1000);
	const midnight = new Date();
	midnight.setHours(24, 0, 30, 0);
	shell.widget.refreshAfterDate = midnight < soon ? midnight : soon;
	if (config.runsInWidget) Script.setWidget(shell.widget);
	else if (PREVIEW === 'small') await shell.widget.presentSmall();
	else if (PREVIEW === 'large') await shell.widget.presentLarge();
	else if (PREVIEW === 'extraLarge') await shell.widget.presentExtraLarge();
	else if (PREVIEW === 'extraLargePortrait') await shell.widget.presentExtraLargePortrait();
	else await shell.widget.presentMedium();
	Script.complete();
}
