import React, { useEffect, useRef, useState } from 'react';
import { fireLabEvent, LabEventKind, LabEventResult } from '../../tracking/snowplow';

const PipelineLab = ({ onEventSent }: { onEventSent: () => void }) => {
    const [busyKind, setBusyKind] = useState<LabEventKind | null>(null);
    const [lastResult, setLastResult] = useState<LabEventResult | null>(null);
    const isMountedRef = useRef<boolean>(true);

    useEffect(() => {
        isMountedRef.current = true;
        return () => {
            isMountedRef.current = false;
        };
    }, []);

    const trigger = async (kind: LabEventKind) => {
        setBusyKind(kind);
        try {
            const result = await fireLabEvent(kind);
            if (!isMountedRef.current) {
                return;
            }
            setLastResult(result);
            if (!result.offline) {
                onEventSent();
            }
        } finally {
            if (isMountedRef.current) {
                setBusyKind(null);
            }
        }
    };

    return (
        <div className="p-5 bg-white border border-gray-200 rounded-lg dark:bg-gray-800 dark:border-gray-700">
            <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                    <h2 className="text-base font-semibold text-gray-800 dark:text-gray-100">
                        Interactive Iglu Validation &amp; Bad-Event Quarantine Lab
                    </h2>
                    <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                        Test Snowplow&apos;s defining data-quality guarantee live: valid events enrich into <code className="font-mono">atomic_events</code>; schema violations &amp; unknown SchemaVer URIs are quarantined into <code className="font-mono">bad_events</code> instead of polluting analytics.
                    </p>
                </div>
            </div>

            <div className="grid grid-cols-1 gap-3 mt-4 sm:grid-cols-3">
                <button
                    type="button"
                    disabled={busyKind !== null}
                    onClick={() => trigger('valid')}
                    className="p-3 text-left transition-colors border rounded-lg border-green-500/40 bg-green-500/10 hover:bg-green-500/20 disabled:opacity-50"
                >
                    <div className="text-xs font-semibold text-green-700 dark:text-green-300">
                        {busyKind === 'valid' ? 'Sending...' : '1. Fire Valid TP2 Event'}
                    </div>
                    <div className="mt-1 text-[11px] font-mono text-gray-600 dark:text-gray-400">
                        parameter_interaction/1-0-0 → atomic_events
                    </div>
                </button>

                <button
                    type="button"
                    disabled={busyKind !== null}
                    onClick={() => trigger('schema_violation')}
                    className="p-3 text-left transition-colors border rounded-lg border-yellow-500/40 bg-yellow-500/10 hover:bg-yellow-500/20 disabled:opacity-50"
                >
                    <div className="text-xs font-semibold text-yellow-700 dark:text-yellow-300">
                        {busyKind === 'schema_violation' ? 'Sending...' : '2. Trigger Schema Violation'}
                    </div>
                    <div className="mt-1 text-[11px] font-mono text-gray-600 dark:text-gray-400">
                        Invalid enum + extra key → bad_events
                    </div>
                </button>

                <button
                    type="button"
                    disabled={busyKind !== null}
                    onClick={() => trigger('unknown_schema')}
                    className="p-3 text-left transition-colors border rounded-lg border-red-500/40 bg-red-500/10 hover:bg-red-500/20 disabled:opacity-50"
                >
                    <div className="text-xs font-semibold text-red-700 dark:text-red-300">
                        {busyKind === 'unknown_schema' ? 'Sending...' : '3. Trigger Unknown Schema'}
                    </div>
                    <div className="mt-1 text-[11px] font-mono text-gray-600 dark:text-gray-400">
                        nonexistent_event/9-9-9 → bad_events
                    </div>
                </button>
            </div>

            {lastResult && (
                <div
                    className={`p-3 mt-4 text-xs font-mono rounded-md border ${
                        lastResult.offline
                            ? 'bg-yellow-900/20 border-yellow-500/40 text-yellow-700 dark:text-yellow-200'
                            : lastResult.kind === 'valid'
                                ? 'bg-green-900/20 border-green-500/40 text-green-700 dark:text-green-200'
                                : 'bg-red-900/20 border-red-500/40 text-red-700 dark:text-red-200'
                    }`}
                >
                    {lastResult.summary}
                </div>
            )}
        </div>
    );
};

export default PipelineLab;
