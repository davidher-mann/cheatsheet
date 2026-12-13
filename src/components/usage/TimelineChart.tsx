import React from 'react';

export interface TimelinePoint {
    date: string;
    good: number;
    bad: number;
    pageViews: number;
    pagePings: number;
    unstruct: number;
}

const TimelineChart = ({ data }: { data: TimelinePoint[] }) => {
    if (data.length === 0) {
        return (
            <div className="flex items-center justify-center h-48 text-sm text-gray-500 border border-dashed rounded-lg border-gray-300 dark:border-gray-700 dark:text-gray-400">
                No daily events recorded in this window yet. Interact with the cheatsheet or fire a lab event below.
            </div>
        );
    }

    const maxTotal = Math.max(
        1,
        ...data.map((d) => d.good + d.bad)
    );
    const height = 160;
    const width = Math.max(320, data.length * 36);
    const barGap = 8;
    const maxBarWidth = 40;
    const barWidth = Math.min(
        maxBarWidth,
        Math.max(12, Math.floor((width - barGap * (data.length + 1)) / data.length))
    );
    const totalBarsWidth = data.length * barWidth + Math.max(0, data.length - 1) * barGap;
    const startX = Math.max(barGap, Math.floor((width - totalBarsWidth) / 2));

    return (
        <div>
            <div className="overflow-x-auto">
                <svg
                    viewBox={`0 0 ${width} ${height + 28}`}
                    className="w-full h-48"
                    role="img"
                    aria-label="Daily Snowplow good and bad events timeline"
                >
                    {[0.25, 0.5, 0.75, 1].map((ratio) => {
                        const y = height - ratio * (height - 12);
                        return (
                            <line
                                key={ratio}
                                x1={0}
                                x2={width}
                                y1={y}
                                y2={y}
                                stroke="currentColor"
                                className="text-gray-200 dark:text-gray-700"
                                strokeDasharray="3 3"
                            />
                        );
                    })}
                    {data.map((point, idx) => {
                        const x = startX + idx * (barWidth + barGap);
                        const usableHeight = height - 12;
                        const pvH = (point.pageViews / maxTotal) * usableHeight;
                        const ppH = (point.pagePings / maxTotal) * usableHeight;
                        const ueH = (point.unstruct / maxTotal) * usableHeight;
                        const badH = (point.bad / maxTotal) * usableHeight;

                        const yPv = height - pvH;
                        const yPp = yPv - ppH;
                        const yUe = yPp - ueH;
                        const yBad = yUe - badH;

                        const topSegment = badH > 0 ? 'bad' : ueH > 0 ? 'ue' : ppH > 0 ? 'pp' : 'pv';
                        const segmentRx = (kind: string, segH: number) =>
                            topSegment === kind ? Math.min(2, Number((segH / 2).toFixed(2))) : 0;

                        return (
                            <g key={point.date}>
                                <title>
                                    {`${point.date}: ${point.good} good (pv=${point.pageViews}, pp=${point.pagePings}, ue=${point.unstruct}), ${point.bad} bad`}
                                </title>
                                {pvH > 0 && (
                                    <rect x={x} y={yPv} width={barWidth} height={pvH} rx={segmentRx('pv', pvH)} fill="#6638b8" />
                                )}
                                {ppH > 0 && (
                                    <rect x={x} y={yPp} width={barWidth} height={ppH} rx={segmentRx('pp', ppH)} fill="#38bdf8" />
                                )}
                                {ueH > 0 && (
                                    <rect x={x} y={yUe} width={barWidth} height={ueH} rx={segmentRx('ue', ueH)} fill="#34d399" />
                                )}
                                {badH > 0 && (
                                    <rect x={x} y={yBad} width={barWidth} height={badH} rx={segmentRx('bad', badH)} fill="#f87171" />
                                )}
                                {(data.length <= 12 || idx % Math.ceil(data.length / 8) === 0 || idx === data.length - 1) && (
                                    <text
                                        x={x + barWidth / 2}
                                        y={height + 18}
                                        textAnchor="middle"
                                        fontSize="10"
                                        fill="currentColor"
                                        className="text-gray-500 dark:text-gray-400 font-mono"
                                    >
                                        {point.date.slice(5)}
                                    </text>
                                )}
                            </g>
                        );
                    })}
                </svg>
            </div>

            <div className="flex flex-wrap items-center gap-4 mt-3 text-xs text-gray-600 dark:text-gray-400">
                <span className="flex items-center space-x-1.5">
                    <span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: '#6638b8' }} />
                    <span>Page View (pv)</span>
                </span>
                <span className="flex items-center space-x-1.5">
                    <span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: '#38bdf8' }} />
                    <span>Page Ping (pp)</span>
                </span>
                <span className="flex items-center space-x-1.5">
                    <span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: '#34d399' }} />
                    <span>Self-Describing (ue)</span>
                </span>
                <span className="flex items-center space-x-1.5">
                    <span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: '#f87171' }} />
                    <span>Bad / Quarantined</span>
                </span>
            </div>
        </div>
    );
};

export default TimelineChart;
