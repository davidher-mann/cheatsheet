export interface UsageOverviewData {
    generatedAt: string;
    windowDays: number;
    pipeline: {
        goodEvents: number;
        badEvents: number;
        validityRate: number;
        uniqueSessions: number;
        pageViews: number;
        pagePings: number;
        unstructEvents: number;
        estimatedEngagedMinutes: number;
        totalSearches: number;
        zeroResultSearches: number;
        zeroResultRate: number;
    };
    dailyTimeline: Array<{
        date: string;
        good: number;
        bad: number;
        pageViews: number;
        pagePings: number;
        unstruct: number;
    }>;
    topSearches: Array<{
        term: string;
        count: number;
        avgResults: number;
    }>;
    zeroResultSearches: Array<{
        term: string;
        count: number;
    }>;
    topParameters: Array<{
        parameter: string;
        category: string;
        expands: number;
        copies: number;
        docClicks: number;
        total: number;
    }>;
    topCopiedFields: Array<{
        field: string;
        count: number;
    }>;
    schemaMetrics: Array<{
        schemaUri: string;
        goodCount: number;
        badCount: number;
        lastSeen: string | null;
    }>;
    breakdowns: {
        countries: Array<{ label: string; count: number }>;
        devices: Array<{ label: string; count: number }>;
        browsers: Array<{ label: string; count: number }>;
        referrers: Array<{ label: string; count: number }>;
    };
    recentGood: Array<{
        event_id: string;
        derived_tstamp: string;
        event: string;
        event_name: string | null;
        schema_uri: string | null;
        page_urlpath: string | null;
        geo_country: string;
        dvce_type: string;
        br_family: string;
        summary: string;
    }>;
    recentBad: Array<{
        id: string;
        collector_tstamp: string;
        failure_type: string;
        schema_key: string | null;
        error_summary: string;
        raw_payload_snippet: string;
    }>;
}
