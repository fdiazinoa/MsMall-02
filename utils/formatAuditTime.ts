export function formatAuditTime(time?: string | null): string {
    if (!time) return '';
    const match = /^([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(?:\.(\d+))?$/.exec(time);
    if (!match) return time;

    const [, hours, minutes, seconds, fraction = ''] = match;
    const wholeSeconds = Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
    const centiseconds = Number(fraction.padEnd(2, '0').slice(0, 2)) + (Number(fraction[2]) >= 5 ? 1 : 0);
    const rounded = (wholeSeconds * 100 + centiseconds) % (24 * 3600 * 100);
    const twoDigits = (value: number) => String(value).padStart(2, '0');
    return `${twoDigits(Math.floor(rounded / 360000))}:${twoDigits(Math.floor(rounded / 6000) % 60)}:${twoDigits(Math.floor(rounded / 100) % 60)}.${twoDigits(rounded % 100)}`;
}
