// Expense category colour slots for the Home Screen widgets. Each category takes one of 15 slots
// when it's made (the lowest free one) and keeps it, so its colour never changes with rank. The
// colours themselves live in the Scriptable scripts (src/lib/widget-scripts/common.js).

/** How many colour slots there are; the 16th category and later show the grey "Other". */
export const COLOR_SLOTS = 15;

/**
 * The lowest `count` free slots, given the slots already taken. Null for each one past the 15th
 * (all slots in use).
 */
export function freeColorSlots(taken: Iterable<number | null>, count: number): (number | null)[] {
	const used = new Set(taken);
	const free: (number | null)[] = [];
	for (let slot = 1; slot <= COLOR_SLOTS && free.length < count; slot++)
		if (!used.has(slot)) free.push(slot);
	while (free.length < count) free.push(null);
	return free;
}
