// #280: how a print job status looks as a badge: a label, a tone and an icon.
// Research rule: a status is never shown by colour alone (icon + text), and colour is only used for problems.

// neutral = normal work (calm grey), done = printed (grey with a green check),
// danger = a problem (red), attention = needs to go first (amber, for reprints)
export type BadgeTone = 'neutral' | 'done' | 'danger' | 'attention';
export type BadgeIcon = 'waiting' | 'ready' | 'in-progress' | 'check' | 'warning' | 'reprint' | 'dot';

export interface Badge {
	label: string;
	tone: BadgeTone;
	icon: BadgeIcon;
}

// The tone and icon of every status from the status table
const STATUS_LOOK: Record<string, { tone: BadgeTone; icon: BadgeIcon }> = {
	waiting_for_blanks: { tone: 'neutral', icon: 'waiting' },
	ready_to_print: { tone: 'neutral', icon: 'ready' },
	started: { tone: 'neutral', icon: 'in-progress' },
	printed: { tone: 'done', icon: 'check' },
	machine_breakdown: { tone: 'danger', icon: 'warning' }
};

// The badge for a status. The label comes from the API (status_label, from the status table);
// without one we make the code readable, e.g. ready_to_print -> "ready to print".
export function statusBadge(status: string, label?: string | null): Badge {
	const look = STATUS_LOOK[status] ?? { tone: 'neutral', icon: 'dot' };
	return { label: label || status.replaceAll('_', ' '), ...look };
}

// The badge for a reprint (US-PR-11): "Reprint" for the first one, "Reprint #2" from the second one on
export function reprintBadge(reprintNumber: number): Badge {
	return { label: reprintNumber > 1 ? `Reprint #${reprintNumber}` : 'Reprint', tone: 'attention', icon: 'reprint' };
}
