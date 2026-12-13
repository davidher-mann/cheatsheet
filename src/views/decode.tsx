import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useHistory, useLocation } from 'react-router-dom';
import classNames from 'classnames';

import { DecodedEvent, DecodedField, DecodeResult, SelfDescribingJson, decodePayload, looksLikeRequest } from '../utils/decode/decode';
import { copyTextToClipboard } from '../utils/copyTextToClipboard';
import { isActiveSearch } from '../utils/filterCheatsheet';
import igluCentralVendors from '../modules/iglu-central-vendors.json';
import { parameterLink, withSearchParam } from '../utils/parameterLink';
import { Theme, applyTheme, getInitialTheme } from '../utils/theme';
import { trackRoutePageView, updateCheatsheetContext } from '../tracking/snowplow';

import Header from '../components/header';
import Footer from '../components/footer';
import { Toast } from '../components/toast';
import { ChevronRightIcon, CopyIcon, InfoIcon, WarningIcon } from '../components/icons';

const TITLE = 'Decode a tracker request · Tracker Protocol cheat sheet';

// A page view as the JavaScript tracker v4 sends it with GET, with a Base64 entity (cx).
export const EXAMPLE_REQUEST = 'https://collector.example.com/i?e=pv'
    + '&url=https%3A%2F%2Fwww.example.com%2Fpricing%3Fplan%3Dpro&page=Pricing%20%7C%20Example'
    + '&refr=https%3A%2F%2Fwww.google.com%2F&tv=js-4.1.0&tna=sp&aid=example-web&p=web&cookie=1'
    + '&cs=UTF-8&lang=de-CH&res=1920x1080&cd=24&tz=Europe%2FZurich&vp=1280x720&ds=1265x3400&vid=3'
    + '&sid=9c65e7f3-8e8e-470d-b243-910b5b300da0&duid=85094061-f702-4b62-a46d-20f7226b4741'
    + '&cx=eyJzY2hlbWEiOiJpZ2x1OmNvbS5zbm93cGxvd2FuYWx5dGljcy5zbm93cGxvdy9jb250ZXh0cy9qc29uc2NoZW1hLzEtMC0wIiwiZGF0YSI6W3sic2NoZW1hIjoiaWdsdTpjb20uc25vd3Bsb3dhbmFseXRpY3Muc25vd3Bsb3cvY2xpZW50X3NpZGVfYm90X2RldGVjdGlvbi9qc29uc2NoZW1hLzEtMC0wIiwiZGF0YSI6eyJib3QiOmZhbHNlLCJraW5kIjpudWxsfX1dfQ'
    + '&eid=606adff6-9ccc-41f4-8807-db8fdb600df8&dtm=1733990400000&stm=1733990400123';

// Where a request handed over from the search waits: router state lives in history.state, never in
// the URL, so the payload can't be shared, bookmarked or logged with the address.
export type DecodeLocationState = { input?: string } | undefined;

type Outcome = { result?: DecodeResult; error?: string };

const decode = (text: string): Outcome => {
    if (!text.trim()) return {};
    try {
        return { result: decodePayload(text) };
    } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        return { error: message.charAt(0).toUpperCase() + message.slice(1) };
    }
};

// Keeps the toast short for long Base64 / URL-encoded values.
const preview = (text: string): string => text.length > 40 ? text.slice(0, 37) + '…' : text;

// A size split into its columns ({dvce_screenwidth: 1920, …}) reads as one "column: value" line each;
// anything else that isn't text (JSON that didn't have the expected shape) as JSON.
const asText = (value: unknown, splitColumns: boolean): string => {
    if (typeof value === 'string') return value;
    if (splitColumns && value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length > 0
        && Object.values(value).every(v => typeof v === 'number')) {
        return Object.entries(value).map(([column, v]) => `${column}: ${v}`).join('\n');
    }
    return JSON.stringify(value);
};

const button = "inline-flex items-center gap-1.5 px-2.5 h-8 text-sm font-medium text-gray-600 rounded-lg hover:text-gray-900 hover:bg-gray-200/70 dark:text-gray-300 dark:hover:text-white dark:hover:bg-gray-800 transition-colors";
const card = "overflow-hidden bg-white border border-gray-200 shadow-sm rounded-xl dark:bg-gray-900 dark:border-gray-800 dark:shadow-none";
const sectionHeading = "px-4 py-3 text-sm font-semibold text-gray-900 border-b border-gray-100 dark:text-gray-100 dark:border-gray-800";
const copyable = "text-left break-all rounded cursor-copy hover:bg-primary-50 dark:hover:bg-primary-400/10";
const copyCodeButton = "inline-flex items-center gap-1 px-2 py-1 font-sans text-xs font-medium rounded-md text-gray-600 bg-white/90 border border-gray-200 hover:text-gray-900 hover:bg-gray-100 dark:text-gray-300 dark:bg-gray-900/90 dark:border-gray-700 dark:hover:text-white dark:hover:bg-gray-800 transition-colors";

type CopyFn = (text: string) => void;

const Warnings = ({ warnings, bordered = true }: { warnings: string[]; bordered?: boolean }) => warnings.length === 0 ? null : (
    <ul className={classNames(
        'px-4 py-3 space-y-1 text-sm leading-relaxed text-amber-900 bg-amber-50 dark:text-amber-200 dark:bg-amber-400/10',
        bordered && 'border-b border-amber-200 dark:border-amber-400/25',
    )}>
        {warnings.map((warning, index) => (
            <li key={index} className="flex items-start gap-2">
                <WarningIcon className="size-4 mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
                <span>{warning}</span>
            </li>
        ))}
    </ul>
);

// The value column: the decoded value when it differs, with the value as sent beneath it.
// Uses field.section (set only when ue_px/ue_pr or cx/co decoded cleanly) so raw URL-decoded text
// never masquerades as a pointer.
const FieldValue = ({ field, hasEntities, copy }: { field: DecodedField; hasEntities: boolean; copy: CopyFn }) => {
    // An envelope with an empty list (or only entities without a schema) has no section below.
    const pointer = field.section === 'entities' ? (hasEntities ? 'Entities, below ↓' : 'No entities')
        : field.section === 'self_describing_event' ? 'Self-describing event, below ↓'
        : undefined;
    const splitColumns = Boolean(field.column_name && / and /.test(field.column_name));
    const rawDecoded = field.decoded === undefined || pointer ? undefined : asText(field.decoded, splitColumns);
    const decoded = rawDecoded !== undefined && rawDecoded !== field.value ? rawDecoded : undefined;
    return (
        <div className="flex flex-col items-start gap-0.5">
            {decoded !== undefined && (
                <button type="button" onClick={() => copy(decoded)} title="Click to copy" className={classNames(copyable, 'whitespace-pre-line text-gray-900 dark:text-gray-100')}>
                    {decoded}
                </button>
            )}
            {pointer && <span className="font-sans text-xs text-gray-500 dark:text-gray-400">{pointer}</span>}
            {field.value === '' ? (
                <span className="font-sans italic text-gray-400">empty</span>
            ) : (
                <button
                    type="button"
                    onClick={() => copy(field.value)}
                    title={decoded !== undefined || pointer ? 'As sent. Click to copy' : 'Click to copy'}
                    className={classNames(copyable, decoded !== undefined || pointer
                        ? 'text-xs text-gray-500 dark:text-gray-400 line-clamp-3'
                        : 'text-gray-900 dark:text-gray-100')}
                >
                    {field.value}
                </button>
            )}
        </div>
    );
};

const FieldsTable = ({ fields, hasEntities, copy }: { fields: DecodedField[]; hasEntities: boolean; copy: CopyFn }) => (
    // Wide on purpose: on a phone the table scrolls sideways instead of squeezing the values.
    <div className="overflow-x-auto">
        <table className="w-full min-w-[40rem] text-sm text-left">
            <thead className="text-xs text-gray-500 dark:text-gray-400">
                <tr className="border-b border-gray-100 dark:border-gray-800">
                    <th scope="col" className="px-4 py-2 font-medium">Parameter</th>
                    <th scope="col" className="px-4 py-2 font-medium">Title</th>
                    <th scope="col" className="px-4 py-2 font-medium">Column</th>
                    <th scope="col" className="px-4 py-2 font-medium">Value</th>
                </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                {fields.map((field, index) => (
                    <tr key={`${index}:${field.parameter}`} className="align-baseline">
                        <td className="px-4 py-2 font-mono text-[0.8125rem] whitespace-nowrap">
                            {field.known
                                ? <Link to={parameterLink(field.parameter, '')} title={`Open ${field.parameter} in the cheat sheet`} className="font-medium rounded text-primary-700 hover:underline dark:text-primary-300">{field.parameter}</Link>
                                : <span className="font-medium text-gray-900 dark:text-gray-100">{field.parameter}</span>}
                        </td>
                        <td className="px-4 py-2 text-gray-700 dark:text-gray-300">
                            {field.known
                                ? field.title
                                : <span className="inline-flex px-1.5 text-xs font-medium whitespace-nowrap rounded py-0.5 text-amber-900 bg-amber-100 dark:text-amber-200 dark:bg-amber-400/15">Not in the cheat sheet</span>}
                        </td>
                        <td className="px-4 py-2 font-mono text-[0.8125rem] text-gray-700 dark:text-gray-300">
                            {field.column_name ?? <span className="text-gray-400 dark:text-gray-600">–</span>}
                        </td>
                        <td className="px-4 py-2 font-mono text-[0.8125rem] leading-5 w-1/2">
                            <FieldValue field={field} hasEntities={hasEntities} copy={copy} />
                        </td>
                    </tr>
                ))}
            </tbody>
        </table>
    </div>
);

// Schemas from Iglu Central, Snowplow's public schema registry (github.com/snowplow/iglu-central).
// Only for a well-formed Iglu URI (all URL-safe characters) whose vendor has schemas there, per
// src/modules/iglu-central-vendors.json (yarn update-iglu-vendors). A private schema's name never
// leaves the page: it gets no "Show schema". A public one leaves only when clicked.
// The name starts with a letter or digit, so it can't be a "." or ".." path segment.
const IGLU_URI = /^iglu:([A-Za-z0-9_.-]+)\/([A-Za-z0-9][A-Za-z0-9_.-]*)\/jsonschema\/(\d+-\d+-\d+)$/;
const IGLU_CENTRAL_VENDORS = new Set<string>(igluCentralVendors.vendors);

export const igluCentral = (schema: string): { name: string; version: string; raw: string } | undefined => {
    const match = IGLU_URI.exec(schema);
    if (!match || !IGLU_CENTRAL_VENDORS.has(match[1])) return undefined;
    const [, vendor, name, version] = match;
    return {
        name,
        version,
        raw: `https://raw.githubusercontent.com/snowplow/iglu-central/refs/heads/master/schemas/${vendor}/${name}/jsonschema/${version}`,
    };
};

type SchemaState = { status: 'loading' }
    | { status: 'loaded'; text: string; description?: string }
    | { status: 'missing' }
    | { status: 'failed' };

// Fetched schemas, by URL, for this visit only: showing one again, or for another entity, doesn't
// fetch it again. No cookies and no referrer go with the request: only the schema's address.
const schemaCache = new Map<string, Promise<SchemaState>>();
export const clearSchemaCache = () => schemaCache.clear();
const fetchSchema = (url: string): Promise<SchemaState> => {
    let pending = schemaCache.get(url);
    if (!pending) {
        pending = fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' })
            .then(async response => {
                if (response.status === 404) return { status: 'missing' } as SchemaState;
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
                const text = await response.text();
                try {
                    const parsed = JSON.parse(text);
                    const description = parsed && typeof parsed.description === 'string' ? parsed.description : undefined;
                    return { status: 'loaded', text: JSON.stringify(parsed, null, 2), description } as SchemaState;
                } catch (e) {
                    return { status: 'loaded', text } as SchemaState;
                }
            })
            .catch(() => {
                schemaCache.delete(url);
                return { status: 'failed' } as SchemaState;
            });
        schemaCache.set(url, pending);
    }
    return pending;
};

const schemaButton = "inline-flex items-center gap-1 px-2 py-0.5 ml-3 font-sans text-xs font-medium whitespace-nowrap align-baseline transition-colors border rounded-md text-primary-800 bg-primary-50 border-primary-200 hover:bg-primary-100 dark:text-primary-200 dark:bg-primary-400/10 dark:border-primary-400/30 dark:hover:bg-primary-400/20";

const Row = ({ label, value, extra, copy }: { label: string; value?: string; extra?: React.ReactNode; copy: CopyFn }) => value === undefined ? null : (
    <div className="grid grid-cols-[7.5rem_1fr] items-baseline gap-3">
        <dt className="text-xs text-gray-500 dark:text-gray-400">{label}</dt>
        <dd className="font-mono text-[0.8125rem] leading-5 text-gray-900 dark:text-gray-100">
            <button type="button" onClick={() => copy(value)} title="Click to copy" className={copyable}>{value}</button>
            {extra}
        </dd>
    </div>
);

// Basic JSON highlighting for text from JSON.stringify (so always valid JSON): keys, strings,
// numbers and true/false/null get a color each, the rest (braces, commas) is muted. Tokens become
// React elements, never HTML, so pasted content can't inject markup.
const JSON_TOKEN = /("(?:\\.|[^"\\])*")(\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
const JSON_COLORS = {
    key: 'text-primary-700 dark:text-primary-300',
    string: 'text-gray-900 dark:text-gray-100',
    literal: 'text-sky-700 dark:text-sky-300',
    punctuation: 'text-gray-400 dark:text-gray-500',
};

export const highlightJson = (text: string): React.ReactNode[] => {
    const nodes: React.ReactNode[] = [];
    let last = 0;
    let match: RegExpExecArray | null;
    const plain = (end: number) => {
        if (end > last) nodes.push(<span key={`p${last}`} className={JSON_COLORS.punctuation}>{text.slice(last, end)}</span>);
    };
    JSON_TOKEN.lastIndex = 0;
    while ((match = JSON_TOKEN.exec(text)) !== null) {
        plain(match.index);
        const [token, string, colon] = match;
        if (string !== undefined && colon !== undefined) {
            nodes.push(<span key={match.index} className={JSON_COLORS.key}>{string}</span>);
            nodes.push(<span key={`c${match.index}`} className={JSON_COLORS.punctuation}>{colon}</span>);
        } else {
            nodes.push(<span key={match.index} className={string !== undefined ? JSON_COLORS.string : JSON_COLORS.literal}>{token}</span>);
        }
        last = match.index + token.length;
    }
    plain(text.length);
    return nodes;
};

const codeBlock = "p-3 pr-20 overflow-x-auto font-mono text-[0.8125rem] leading-5 text-gray-900 bg-gray-50 rounded-lg dark:text-gray-100 dark:bg-gray-950";

// Rendered with the schema in its key, so a different schema gets fresh state (closed, nothing fetched).
const SelfDescribing = React.memo(({ json, copy }: { json: SelfDescribingJson; copy: CopyFn }) => {
    const data = useMemo(() => JSON.stringify(json.data, null, 2) ?? 'undefined', [json.data]);
    const highlightedData = useMemo(() => highlightJson(data), [data]);
    const central = useMemo(() => igluCentral(json.schema), [json.schema]);
    const [open, setOpen] = useState(false);
    const [schema, setSchema] = useState<SchemaState | undefined>();
    const highlightedSchema = useMemo(
        () => schema?.status === 'loaded' ? highlightJson(schema.text) : undefined,
        [schema],
    );
    // A schema that arrives after the input changed (and this entity went away) is dropped.
    const mounted = useRef(true);
    useEffect(() => {
        mounted.current = true;
        return () => { mounted.current = false; };
    }, []);
    const loadSchema = () => {
        if (!central) return;
        setSchema({ status: 'loading' });
        fetchSchema(central.raw).then(result => { if (mounted.current) setSchema(result); });
    };
    // Fetched only on a click, never on decoding.
    const toggle = () => {
        if (!central) return;
        const next = !open;
        setOpen(next);
        if (next && (!schema || schema.status === 'failed')) loadSchema();
    };
    return (
        <div className="px-4 py-3">
            <dl className="space-y-1">
                <Row label="Schema" value={json.schema} copy={copy} extra={central && (
                    <button type="button" onClick={toggle} aria-expanded={open} title={open ? undefined : 'Load this schema from Iglu Central on GitHub'} className={schemaButton}>
                        <ChevronRightIcon className={classNames('size-3 transition-transform', open && 'rotate-90')} />
                        {open ? 'Hide schema' : 'Show schema'}
                    </button>
                )} />
                <Row label="Column" value={json.column_name} copy={copy} />
            </dl>
            <div className="relative mt-2">
                <button
                    type="button"
                    onClick={() => copy(data)}
                    aria-label="Copy JSON data"
                    title="Copy JSON"
                    className={classNames(copyCodeButton, 'absolute top-2 right-2')}
                >
                    <CopyIcon className="size-3.5" />
                    Copy
                </button>
                <pre className={codeBlock}><code>{highlightedData}</code></pre>
            </div>
            {open && schema && central && (
                // The schema the data should match, set apart from the data above in the accent color.
                <section aria-label="JSON Schema from Iglu Central" className="mt-3 overflow-hidden border rounded-lg border-primary-200 dark:border-primary-400/25">
                    <header className="px-3 py-2 border-b bg-primary-50 border-primary-200 dark:bg-primary-400/10 dark:border-primary-400/25">
                        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                                <h4 className="text-sm font-semibold text-gray-900 dark:text-white">JSON Schema</h4>
                                <span className="text-xs text-gray-600 dark:text-gray-300">
                                    from Iglu Central · <span className="font-mono">{central.name} {central.version}</span>
                                </span>
                            </div>
                            {schema.status === 'loaded' && (
                                <button
                                    type="button"
                                    onClick={() => copy(schema.text)}
                                    aria-label="Copy JSON Schema"
                                    title="Copy JSON Schema"
                                    className={copyCodeButton}
                                >
                                    <CopyIcon className="size-3.5" />
                                    Copy
                                </button>
                            )}
                        </div>
                        {schema.status === 'loaded' && schema.description && (
                            <p className="mt-0.5 text-sm text-gray-700 dark:text-gray-300">{schema.description}</p>
                        )}
                    </header>
                    {schema.status === 'loaded' ? (
                        <pre className="p-3 overflow-auto font-mono text-[0.8125rem] leading-5 text-gray-900 bg-white max-h-96 dark:text-gray-100 dark:bg-gray-950">
                            <code>{highlightedSchema}</code>
                        </pre>
                    ) : (
                        <p className="px-3 py-3 text-sm text-gray-600 bg-white dark:text-gray-400 dark:bg-gray-950" aria-live="polite">
                            {schema.status === 'loading' ? 'Loading the schema from Iglu Central…'
                                : schema.status === 'missing' ? 'This version is not in Iglu Central.'
                                : <>
                                    Could not load the schema from Iglu Central.{' '}
                                    <button type="button" onClick={loadSchema} className="font-medium underline rounded text-primary-700 hover:text-primary-900 dark:text-primary-300 dark:hover:text-primary-200">
                                        Try again
                                    </button>
                                </>}
                        </p>
                    )}
                </section>
            )}
        </div>
    );
});

const EventCard = React.memo(({ event, index, count, format, copy }: { event: DecodedEvent; index: number; count: number; format: string; copy: CopyFn }) => (
    <section className={classNames(card, 'mb-4')} aria-label={`Event ${index + 1}`}>
        <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-3 border-b border-gray-100 dark:border-gray-800">
            <h2 className="text-base font-semibold text-gray-900 dark:text-white">
                {count > 1 && <span className="text-gray-500 dark:text-gray-400">Event {index + 1} of {count} · </span>}
                {event.event_type ?? 'No event type (e)'}
            </h2>
            <span className="text-xs text-gray-500 dark:text-gray-400">{format}</span>
        </header>
        <Warnings warnings={event.warnings} />
        <FieldsTable fields={event.fields} hasEntities={!!event.entities && event.entities.length > 0} copy={copy} />
        {event.self_describing_event && <>
            <h3 className={classNames(sectionHeading, 'border-t')}>Self-describing event</h3>
            <SelfDescribing key={event.self_describing_event.schema} json={event.self_describing_event} copy={copy} />
        </>}
        {event.entities && event.entities.length > 0 && <>
            <h3 className={classNames(sectionHeading, 'border-t')}>Entities ({event.entities.length})</h3>
            <div className="divide-y divide-gray-100 dark:divide-gray-800">
                {event.entities.map((entity, i) => <SelfDescribing key={`${i}:${entity.schema}`} json={entity} copy={copy} />)}
            </div>
        </>}
    </section>
));

const Decode = () => {
    const location = useLocation<DecodeLocationState>();
    const history = useHistory();
    // A request handed over from the search (router state, not the URL) is decoded at once.
    const [initial] = useState(() => location.state?.input ?? '');
    const [input, setInput] = useState(initial);
    const [text, setText] = useState(initial);
    const [search, setSearch] = useState('');
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const toastIdRef = useRef(0);
    const [theme, setTheme] = useState<Theme>(getInitialTheme);
    const [toast, setToast] = useState<{ text: string; isError: boolean; id: number } | undefined>();

    useEffect(() => {
        applyTheme(theme);
        updateCheatsheetContext({ theme });
    }, [theme]);

    useEffect(() => {
        const previousTitle = document.title;
        document.title = TITLE;
        const canonical = document.querySelector('link[rel="canonical"]');
        const previousCanonical = canonical?.getAttribute('href');
        if (canonical && previousCanonical) {
            canonical.setAttribute('href', new URL('/decode', previousCanonical).toString());
        }
        return () => {
            document.title = previousTitle;
            if (canonical && previousCanonical) canonical.setAttribute('href', previousCanonical);
        };
    }, []);

    // Usage tracking: that the page was opened, and nothing else. What is pasted or decoded here is
    // never tracked: no event carries the field's content, a count of it, or anything derived from it.
    useEffect(() => {
        trackRoutePageView('decode', TITLE);
    }, []);

    // Wide screens focus the decoder's field, not the header search (see SearchBar's autoFocus), so
    // a request pasted right after arriving is decoded here. Phones focus nothing: no keyboard pop-up.
    useEffect(() => {
        if (window.matchMedia?.('(min-width: 1024px)').matches) textareaRef.current?.focus();
    }, []);

    // Consume a request handed over from the search once, then drop it from router state so the
    // payload never lingers in browser session history (Back/Forward or tab restore).
    useEffect(() => {
        if ((history.location.state as DecodeLocationState)?.input !== undefined) {
            history.replace({ ...history.location, state: undefined });
        }
    }, [history]);

    // Decoding redraws the whole result, so it waits for a typing pause, like the search.
    useEffect(() => {
        if (input === text) return;
        const timer = window.setTimeout(() => setText(input), 300);
        return () => window.clearTimeout(timer);
    }, [input, text]);

    useEffect(() => {
        if (!toast) return;
        const timer = window.setTimeout(() => setToast(undefined), 5000);
        return () => window.clearTimeout(timer);
    }, [toast]);

    // A request pasted into the header search is decoded here immediately, so it never reaches the URL.
    // Normal cheat-sheet searches wait for Enter or a picked suggestion (see Header onSearch below) so
    // pausing mid-word never navigates away and wipes a pasted request.
    useEffect(() => {
        const query = search.trim();
        if (!query || !looksLikeRequest(query)) return;
        setSearch('');
        setInput(query);
        setText(query);
        // Out of the header search, which would otherwise show its tips for the emptied field.
        textareaRef.current?.focus();
    }, [search]);

    const { result, error } = useMemo(() => decode(text), [text]);

    const copy: CopyFn = useCallback(async value => {
        const id = ++toastIdRef.current;
        try {
            await copyTextToClipboard(value);
            setToast({ text: `Copied "${preview(value)}" to clipboard`, isError: false, id });
        } catch (err) {
            setToast({ text: `Failed to copy "${preview(value)}" to clipboard`, isError: true, id });
        }
    }, []);

    const fill = (value: string) => {
        setInput(value);
        setText(value);
    };

    return (
        <div className="flex flex-col min-h-screen font-sans">
            {toast && <Toast key={toast.id} text={toast.text} isError={toast.isError} />}
            <Header
                search={search}
                onSearch={(value, immediate) => {
                    setSearch(value);
                    const query = value.trim();
                    if (immediate && isActiveSearch(query) && !looksLikeRequest(query)) {
                        history.push(`/${withSearchParam('', query)}`);
                    }
                }}
                onClearSearch={() => setSearch('')}
                autoFocusSearch={false}
                theme={theme}
                onToggleTheme={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
            />

            <main className="flex-1 w-full px-4 mx-auto max-w-screen-2xl sm:px-6">
                <div className="max-w-6xl pt-6 pb-6 sm:pt-14 sm:pb-8">
                    <h1 className="text-2xl font-bold tracking-tight text-gray-900 sm:text-4xl dark:text-white">
                        Decode a tracker request
                    </h1>
                    <p className="mt-2 text-base leading-relaxed text-gray-600 sm:mt-3 sm:text-lg dark:text-gray-400">
                        Paste a collector URL, a query string or a POST body (one event or a batch) to see every field with its title, warehouse column and decoded value, including Base64 events and entities.
                    </p>
                    <div role="note" className="flex items-start gap-2.5 px-4 py-3 mt-5 text-sm leading-relaxed border rounded-xl text-gray-700 bg-white border-gray-200 dark:text-gray-300 dark:bg-white/5 dark:border-gray-800">
                        <InfoIcon className="size-5 shrink-0 text-primary-700 dark:text-primary-300" />
                        <p>
                            <strong className="font-semibold text-gray-900 dark:text-gray-100">Decoded in your browser.</strong> Nothing you paste is sent anywhere or kept. “Show schema” loads a public schema from Iglu Central on GitHub, sending only the schema’s name.
                        </p>
                    </div>
                </div>

                <div className="max-w-6xl mb-8">
                    <label htmlFor="decode-input" className="block mb-2 text-sm font-medium text-gray-900 dark:text-gray-100">Tracker request</label>
                    <textarea
                        ref={textareaRef}
                        id="decode-input"
                        rows={6}
                        value={input}
                        onChange={event => setInput(event.target.value)}
                        spellCheck={false}
                        autoCapitalize="off"
                        autoComplete="off"
                        autoCorrect="off"
                        placeholder="https://collector.example.com/i?e=pv&url=…   or   {&quot;schema&quot;: &quot;iglu:…/payload_data/…&quot;, &quot;data&quot;: [ … ]}"
                        className="block w-full font-mono text-[0.8125rem] leading-5 text-gray-900 placeholder-gray-400 bg-white border-gray-300 rounded-lg dark:bg-gray-900 dark:text-gray-100 dark:placeholder-gray-500 dark:border-gray-700 focus:border-primary-700 dark:focus:border-primary-400 focus:ring-2 focus:ring-primary-500/20 focus-visible:ring-offset-0"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2 mt-2">
                        <p className="text-sm text-gray-600 dark:text-gray-400" aria-live="polite">
                            {error
                                ? <span className="inline-flex items-start gap-1.5"><WarningIcon className="size-4 mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />{error}</span>
                                : result
                                ? <>{result.events.length} {result.events.length === 1 ? 'event' : 'events'} · {result.format}</>
                                : null}
                        </p>
                        <div className="flex items-center gap-1 -mx-2.5 sm:mx-0 sm:-mr-2.5">
                            <button type="button" onClick={() => fill(EXAMPLE_REQUEST)} className={button}>Try an example</button>
                            {input && <button type="button" onClick={() => fill('')} className={button}>Clear</button>}
                        </div>
                    </div>
                </div>

                {result && <div className="max-w-6xl">
                    {result.warnings.length > 0 && <div className={classNames(card, 'mb-4')}><Warnings warnings={result.warnings} bordered={false} /></div>}
                    {result.events.map((event, index) => (
                        <EventCard key={index} event={event} index={index} count={result.events.length} format={result.format} copy={copy} />
                    ))}
                </div>}
            </main>

            <Footer />
        </div>
    );
};

export default Decode;
