import React from 'react';

export interface BarItem {
    label: string;
    count: number;
    meta?: string;
}

const HorizontalBars = ({
    title,
    subtitle,
    items,
    emptyText,
    barColorClass = 'bg-primary',
}: {
    title: string;
    subtitle?: string;
    items: BarItem[];
    emptyText: string;
    barColorClass?: string;
}) => {
    const maxCount = Math.max(1, ...items.map((item) => item.count));

    return (
        <div className="p-5 bg-white border border-gray-200 rounded-lg dark:bg-gray-800 dark:border-gray-700">
            <h3 className="text-sm font-semibold tracking-wider uppercase text-gray-700 dark:text-gray-200">
                {title}
            </h3>
            {subtitle && (
                <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{subtitle}</p>
            )}
            {items.length === 0 ? (
                <p className="mt-4 text-xs italic text-gray-500 dark:text-gray-400">{emptyText}</p>
            ) : (
                <div className="mt-4 space-y-3">
                    {items.map((item) => {
                        const pct = Math.max(4, Math.round((item.count / maxCount) * 100));
                        return (
                            <div key={item.label}>
                                <div className="flex items-center justify-between text-xs">
                                    <span className="font-mono text-gray-800 truncate dark:text-gray-200" title={item.label}>
                                        {item.label}
                                    </span>
                                    <span className="ml-2 font-mono text-gray-500 whitespace-nowrap dark:text-gray-400">
                                        {item.meta ? `${item.meta} · ` : ''}{item.count}
                                    </span>
                                </div>
                                <div className="w-full h-2 mt-1 overflow-hidden bg-gray-200 rounded-full dark:bg-gray-700">
                                    <div
                                        className={`h-full rounded-full ${barColorClass}`}
                                        style={{ width: `${pct}%` }}
                                    />
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
};

export default HorizontalBars;
