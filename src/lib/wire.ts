// Sends data with Temporal dates (and Infinity, Maps…) from an endpoint to the browser, the way
// load functions already do through the `transport` hook in src/hooks.ts.

import * as devalue from 'devalue';
import { Temporal } from '#lib/dates.ts';

const reducers = {
	PlainDate: (value: unknown) => value instanceof Temporal.PlainDate && value.toString(),
	PlainYearMonth: (value: unknown) => value instanceof Temporal.PlainYearMonth && value.toString()
};

const revivers = {
	PlainDate: (value: string) => Temporal.PlainDate.from(value),
	PlainYearMonth: (value: string) => Temporal.PlainYearMonth.from(value)
};

export const encode = (value: unknown): string => devalue.stringify(value, reducers);

export const decode = <T>(text: string): T => devalue.parse(text, revivers) as T;
