import React, { useState } from 'react';
import { CapturedTP2Event, clearCapturedEvents } from '../../tracking/eventLog';

const ProtocolInspector = ({ events }: { events: CapturedTP2Event[] }) => {
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const selected = events.find((ev) => ev.id === selectedId) || events[0] || null;

    return (
        <div className="p-5 bg-white border border-gray-200 rounded-lg dark:bg-gray-800 dark:border-gray-700">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                    <h2 className="text-base font-semibold text-gray-800 dark:text-gray-100">
                        Live Browser Tracker Protocol v2 Inspector
                    </h2>
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                        Captured directly via a custom <code className="font-mono">@snowplow/browser-tracker</code> plugin (<code className="font-mono">afterTrack</code>) in your current browser session.
                    </p>
                </div>
                {events.length > 0 && (
                    <button
                        type="button"
                        onClick={() => {
                            clearCapturedEvents();
                            setSelectedId(null);
                        }}
                        className="px-3 py-1 text-xs text-gray-600 border border-gray-300 rounded hover:bg-gray-100 dark:text-gray-300 dark:border-gray-600 dark:hover:bg-gray-700"
                    >
                        Clear Local Log
                    </button>
                )}
            </div>

            {events.length === 0 ? (
                <div className="p-6 mt-4 text-xs text-center text-gray-500 border border-dashed rounded-lg border-gray-300 dark:border-gray-700 dark:text-gray-400">
                    No client events captured in this session yet. Navigate to the cheatsheet, expand a parameter, or trigger an event in the Pipeline Lab above.
                </div>
            ) : (
                <div className="grid grid-cols-1 gap-4 mt-4 lg:grid-cols-3">
                    <div className="space-y-1.5 max-h-96 overflow-y-auto pr-1">
                        {events.map((ev) => {
                            const isSelected = selected && ev.id === selected.id;
                            return (
                                <button
                                    key={ev.id}
                                    type="button"
                                    aria-pressed={Boolean(isSelected)}
                                    onClick={() => setSelectedId(ev.id)}
                                    className={`w-full text-left p-2.5 rounded-md border transition-colors ${
                                        isSelected
                                            ? 'border-primary bg-primary/10 dark:bg-purple-900/30'
                                            : 'border-gray-200 hover:bg-gray-50 dark:border-gray-700 dark:hover:bg-gray-700/50'
                                    }`}
                                >
                                    <div className="flex items-center justify-between gap-2">
                                        <span className="inline-flex items-center space-x-1.5">
                                            <span className="px-1.5 py-0.5 text-[10px] font-bold font-mono uppercase rounded bg-primary text-white">
                                                e={ev.eventType}
                                            </span>
                                            <span className="text-xs font-medium text-gray-800 truncate dark:text-gray-100">
                                                {ev.eventName}
                                            </span>
                                        </span>
                                        {ev.labStatus === 'quarantined' && (
                                            <span className="px-1.5 py-0.5 text-[10px] font-mono rounded bg-red-500/20 text-red-700 dark:text-red-300">
                                                bad
                                            </span>
                                        )}
                                        {ev.labStatus === 'accepted' && (
                                            <span className="px-1.5 py-0.5 text-[10px] font-mono rounded bg-green-500/20 text-green-700 dark:text-green-300">
                                                good
                                            </span>
                                        )}
                                        {ev.labStatus === 'offline' && (
                                            <span
                                                className={`px-1.5 py-0.5 text-[10px] font-mono rounded ${
                                                    ev.labKind === 'schema_violation' || ev.labKind === 'unknown_schema'
                                                        ? 'bg-red-500/15 text-red-700 dark:text-red-300'
                                                        : 'bg-yellow-500/20 text-amber-800 dark:text-yellow-300'
                                                }`}
                                            >
                                                {ev.labKind === 'schema_violation' || ev.labKind === 'unknown_schema'
                                                    ? 'offline (bad)'
                                                    : 'offline'}
                                            </span>
                                        )}
                                    </div>
                                    <div className="mt-1 text-[11px] font-mono text-gray-500 truncate dark:text-gray-400">
                                        {ev.schemaUri || ev.rawPayload.url || ev.capturedAt}
                                    </div>
                                </button>
                            );
                        })}
                    </div>

                    {selected && (
                        <div className="space-y-4 lg:col-span-2">
                            {selected.labDetail && (
                                <div className={`p-3 text-xs rounded-md border ${
                                    selected.labStatus === 'quarantined'
                                        ? 'bg-red-500/10 border-red-500/40 text-red-800 dark:text-red-200'
                                        : selected.labStatus === 'accepted'
                                            ? 'bg-green-500/10 border-green-500/40 text-green-800 dark:text-green-200'
                                            : 'bg-yellow-500/10 border-yellow-500/40 text-amber-800 dark:text-yellow-200'
                                }`}>
                                    {selected.labDetail}
                                </div>
                            )}

                            {selected.decodedUnstruct && (
                                <div>
                                    <h3 className="text-xs font-semibold tracking-wider uppercase text-gray-500 dark:text-gray-400">
                                        Decoded Self-Describing Event (ue_px)
                                    </h3>
                                    <pre className="p-3 mt-1.5 overflow-x-auto text-xs font-mono text-green-300 bg-gray-900 rounded-md border border-gray-700">
                                        {JSON.stringify(selected.decodedUnstruct, null, 2)}
                                    </pre>
                                </div>
                            )}

                            {selected.decodedContexts.length > 0 && (
                                <div>
                                    <h3 className="text-xs font-semibold tracking-wider uppercase text-gray-500 dark:text-gray-400">
                                        Attached Entities / Contexts (cx)
                                    </h3>
                                    <pre className="p-3 mt-1.5 overflow-x-auto text-xs font-mono text-sky-300 bg-gray-900 rounded-md border border-gray-700">
                                        {JSON.stringify(selected.decodedContexts, null, 2)}
                                    </pre>
                                </div>
                            )}

                            <div>
                                <h3 className="text-xs font-semibold tracking-wider uppercase text-gray-500 dark:text-gray-400">
                                    Raw Tracker Protocol v2 Wire Parameters
                                </h3>
                                <div className="mt-1.5 overflow-x-auto border border-gray-200 rounded-md dark:border-gray-700">
                                    <table className="w-full text-xs font-mono">
                                        <tbody>
                                            {Object.keys(selected.rawPayload).sort().map((key) => (
                                                <tr key={key} className="border-b border-gray-200 dark:border-gray-700">
                                                    <td className="px-2.5 py-1.5 font-bold text-purple-700 whitespace-nowrap dark:text-purple-300">
                                                        {key}
                                                    </td>
                                                    <td className="px-2.5 py-1.5 text-gray-700 break-all dark:text-gray-300">
                                                        {selected.rawPayload[key]}
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
};

export default ProtocolInspector;
