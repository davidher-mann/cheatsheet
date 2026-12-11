// Formats a YYYY-MM-DD date from src/modules/docs-check.json as "11 Dec 2026".
// Read and formatted in UTC, so the day doesn't shift with the reader's time zone.
export const formatCheckDate = (isoDate: string): string =>
    new Date(`${isoDate}T00:00:00Z`).toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
    });
