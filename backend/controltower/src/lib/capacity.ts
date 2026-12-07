export function openCapacityDates(events: {
    messageType: string;
    sentAt: Date;
    envelope: string;
    id: number;
}[]) {
    const latest = new Map<string, {
        open: boolean;
        time: number;
        id: number;
    }>();
    for (const row of events) {
        const data = (JSON.parse(row.envelope) as {
            data: {
                capacity_date?: string;
            };
        }).data;
        if (!data.capacity_date)
            continue;
        const previous = latest.get(data.capacity_date), time = row.sentAt.getTime();
        if (!previous || time > previous.time || (time === previous.time && row.id > previous.id))
            latest.set(data.capacity_date, { open: row.messageType === 'capacity_shortage', time, id: row.id });
    }
    return [...latest].filter(([, state]) => state.open).map(([date]) => date).sort();
}
