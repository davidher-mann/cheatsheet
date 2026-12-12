import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useHistory, useLocation } from 'react-router-dom';
import classNames from 'classnames';

import { DecodedEvent, DecodedField, DecodeResult, SelfDescribingJson, decodePayload, looksLikeRequest } from '../utils/decode/decode';
import { copyTextToClipboard } from '../utils/copyTextToClipboard';
import { filterCheatsheet, isActiveSearch, splitOperator } from '../utils/filterCheatsheet';
import Category from '../modules/models/category';
import cheatsheetData from '../modules/cheatsheet.json';
import { parameterLink } from '../utils/parameterLink';
import { Theme, applyTheme, getInitialTheme } from '../utils/theme';

import Header from '../components/header';
import { operatorFor } from '../components/searchBar';
import Footer from '../components/footer';
import { Toast } from '../components/toast';
import { InfoIcon, WarningIcon } from '../components/icons';

const TITLE = 'Decode a tracker request · Tracker Protocol cheat sheet';

const findsAnything = (query: string) => filterCheatsheet(cheatsheetData as Category[], query)
    .some(category => category.content.some(subcategory => subcategory.table.length > 0));

// A page view as the JavaScript tracker v4 sends it with GET, with a Base64 entity (cx).
export const EXAMPLE_REQUEST = 'https://collector.example.com/i?e=pv'
    + '&url=https%3A%2F%2Fwww.example.com%2Fpricing%3Fplan%3Dpro&page=Pricing%20%7C%20Example'
    + '&refr=https%3A%2F%2Fwww.google.com%2F&tv=js-4.1.0&tna=sp&aid=example-web&p=web&cookie=1'
    + '&cs=UTF-8&lang=de-CH&res=1920x1080&cd=24&tz=Europe%2FZurich&vp=1280x720&ds=1265x3400&vid=3'
    + '&sid=9c65e7f3-8e8e-470d-b243-910b5b300da0&duid=85094061-f702-4b62-a46d-20f7226b4741'
    + '&cx=eyJzY2hlbWEiOiJpZ2x1OmNvbS5zbm93cGxvd2FuYWx5dGljcy5zbm93cGxvdy9jb250ZXh0cy9qc29uc2NoZW1hLzEtMC0wIiwiZGF0YSI6W3sic2NoZW1hIjoiaWdsdTpjb20uc25vd3Bsb3dhbmFseXRpY3Muc25vd3Bsb3cvY2xpZW50X3NpZGVfYm90X2RldGVjdGlvbi9qc29uc2NoZW1hLzEtMC0wIiwiZGF0YSI6eyJib3QiOmZhbHNlLCJraW5kIjpudWxsfX1dfQ'
    + '&eid=606adff6-9ccc-41f4-8807-db8fdb600df8&dtm=1733990400000&stm=1733990400123';

// Where a request handed over from the search waits: router state lives in history.state, never in
// the URL, so the payload can't reach analytics through the address (the page loads GTM).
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
const asText = (value: unknown): string => {
    if (typeof value === 'string') return value;
    if (value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length > 0
        && Object.values(value).every(v => typeof v === 'number')) {
        return Object.entries(value).map(([column, v]) => `${column}: ${v}`).join('\n');
    }
    return JSON.stringify(value);
};

const button = "inline-flex items-center gap-1.5 px-2.5 h-8 text-sm font-medium text-gray-600 rounded-lg hover:text-gray-900 hover:bg-gray-200/70 dark:text-gray-300 dark:hover:text-white dark:hover:bg-gray-800 transition-colors";
const card = "overflow-hidden bg-white border border-gray-200 shadow-sm rounded-xl dark:bg-gray-900 dark:border-gray-800 dark:shadow-none";
const sectionHeading = "px-4 py-3 text-sm font-semibold text-gray-900 border-b border-gray-100 dark:text-gray-100 dark:border-gray-800";
const copyable = "text-left break-all rounded cursor-copy hover:bg-primary-50 dark:hover:bg-primary-400/10";

type CopyFn = (text: string) => void;

const Warnings = ({ warnings }: { warnings: string[] }) => warnings.length === 0 ? null : (
    <ul className="px-4 py-3 space-y-1 text-sm leading-relaxed border-b text-amber-900 bg-amber-50 border-amber-200 dark:text-amber-200 dark:bg-amber-400/10 dark:border-amber-400/25">
        {warnings.map((warning, index) => (
            <li key={index} className="flex items-start gap-2">
                <WarningIcon className="size-4 mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
                <span>{warning}</span>
            </li>
        ))}
    </ul>
);

// The value column: the decoded value when it differs, with the value as sent beneath it.
// The decoder points ue_px/ue_pr and cx/co at the sections below with these two strings; any other
// field that decodes to the same text (page=see%20entities) is just text.
const POINTER_FIELDS = ['ue_px', 'ue_pr', 'cx', 'co'];
const FieldValue = ({ field, hasEntities, copy }: { field: DecodedField; hasEntities: boolean; copy: CopyFn }) => {
    // An envelope with an empty list (or only entities without a schema) has no section below.
    const pointer = POINTER_FIELDS.indexOf(field.parameter) === -1 ? undefined
        : field.decoded === 'see entities' ? (hasEntities ? 'Entities, below ↓' : 'No entities')
        : field.decoded === 'see self_describing_event' ? 'Self-describing event, below ↓'
        : undefined;
    const decoded = field.decoded === undefined || pointer ? undefined : asText(field.decoded);
    return (
        <div className="flex flex-col items-start gap-0.5">
            {decoded !== undefined && (
                <button type="button" onClick={() => copy(decoded)} title="Click to copy" className={classNames(copyable, 'whitespace-pre-line text-gray-900 dark:text-gray-100')}>
                    {decoded}
                </button>
            )}
            {pointer && <span className="font-sans text-xs text-gray-500 dark:text-gray-400">{pointer}</span>}
            <button
                type="button"
                onClick={() => copy(field.value)}
                title={decoded !== undefined || pointer ? 'As sent. Click to copy' : 'Click to copy'}
                className={classNames(copyable, decoded !== undefined || pointer
                    ? 'text-xs text-gray-500 dark:text-gray-400 line-clamp-3'
                    : 'text-gray-900 dark:text-gray-100')}
            >
                {field.value === '' ? <span className="font-sans italic text-gray-400">empty</span> : field.value}
            </button>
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
                    <tr key={field.parameter + index} className="align-baseline">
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

const Row = ({ label, value, copy }: { label: string; value?: string; copy: CopyFn }) => value === undefined ? null : (
    <div className="grid grid-cols-[7.5rem_1fr] items-baseline gap-3">
        <dt className="text-xs text-gray-500 dark:text-gray-400">{label}</dt>
        <dd className="font-mono text-[0.8125rem] leading-5 text-gray-900 dark:text-gray-100">
            <button type="button" onClick={() => copy(value)} title="Click to copy" className={copyable}>{value}</button>
        </dd>
    </div>
);

const SelfDescribing = ({ json, copy }: { json: SelfDescribingJson; copy: CopyFn }) => {
    const data = JSON.stringify(json.data, null, 2) ?? 'undefined';
    return (
        <div className="px-4 py-3">
            <dl className="space-y-1">
                <Row label="Schema" value={json.schema} copy={copy} />
                <Row label="Column" value={json.column_name} copy={copy} />
            </dl>
            <pre className="p-3 mt-2 overflow-x-auto font-mono text-[0.8125rem] leading-5 text-gray-900 bg-gray-50 rounded-lg dark:text-gray-100 dark:bg-gray-950">
                <button type="button" onClick={() => copy(data)} title="Click to copy" className="text-left rounded cursor-copy">{data}</button>
            </pre>
        </div>
    );
};

const EventCard = ({ event, index, count, format, copy }: { event: DecodedEvent; index: number; count: number; format: string; copy: CopyFn }) => (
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
            <SelfDescribing json={event.self_describing_event} copy={copy} />
        </>}
        {event.entities && event.entities.length > 0 && <>
            <h3 className={classNames(sectionHeading, 'border-t')}>Entities ({event.entities.length})</h3>
            <div className="divide-y divide-gray-100 dark:divide-gray-800">
                {event.entities.map((entity, i) => <SelfDescribing key={i} json={entity} copy={copy} />)}
            </div>
        </>}
    </section>
);

const Decode = () => {
    const location = useLocation<DecodeLocationState>();
    const history = useHistory();
    // A request handed over from the search (router state, not the URL) is decoded at once.
    const [initial] = useState(() => location.state?.input ?? '');
    const [input, setInput] = useState(initial);
    const [text, setText] = useState(initial);
    const [search, setSearch] = useState('');
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const [theme, setTheme] = useState<Theme>(getInitialTheme);
    const [toast, setToast] = useState<{ text: string; isError: boolean; id: number } | undefined>();

    useEffect(() => applyTheme(theme), [theme]);

    useEffect(() => {
        const previous = document.title;
        document.title = TITLE;
        return () => { document.title = previous; };
    }, []);

    // Wide screens focus the decoder's field, not the header search (see SearchBar's autoFocus), so
    // a request pasted right after arriving is decoded here. Phones focus nothing: no keyboard pop-up.
    useEffect(() => {
        if (window.matchMedia?.('(min-width: 1024px)').matches) textareaRef.current?.focus();
    }, []);

    // A request handed over from the search waits in router state. Once the field holds something
    // else, drop it, so Back to this page doesn't bring back a request that was edited or replaced.
    useEffect(() => {
        const handedOver = (history.location.state as DecodeLocationState)?.input;
        if (handedOver !== undefined && handedOver !== text) history.replace({ ...history.location, state: undefined });
    }, [text, history]);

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

    // The header search searches the cheat sheet: a search typed here opens it on the home page,
    // after the same typing pause. It waits while the search isn't finished: while an operator is
    // being typed ("par" → "parameter:"; Enter there searches the text at once), while only an
    // operator is typed ("parameter:"), and while an operator search finds nothing yet
    // ("column:con": pick a suggestion), also after the field loses focus, so clicking into the
    // decoder doesn't jump away. A request pasted into it is decoded here instead, so it never
    // reaches the URL.
    useEffect(() => {
        const query = search.trim();
        if (!query) return;
        if (looksLikeRequest(query)) {
            setSearch('');
            setInput(query);
            setText(query);
            // Out of the header search, which would otherwise show its tips for the emptied field.
            textareaRef.current?.focus();
            return;
        }
        // operatorFor gets the text as typed, as SearchBar does: "par " (with a space) is no operator.
        if (!isActiveSearch(query) || operatorFor(search) || (splitOperator(query) && !findsAnything(query))) return;
        const timer = window.setTimeout(() => history.push(`/?q=${encodeURIComponent(query).replace(/%3A/gi, ':')}`), 300);
        return () => window.clearTimeout(timer);
    }, [search, history]);

    const { result, error } = useMemo(() => decode(text), [text]);

    const copy: CopyFn = async value => {
        try {
            await copyTextToClipboard(value);
            setToast({ text: `Copied "${preview(value)}" to clipboard`, isError: false, id: Date.now() });
        } catch (err) {
            setToast({ text: `Failed to copy "${preview(value)}" to clipboard`, isError: true, id: Date.now() });
        }
    };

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
                    if (immediate && value.trim() && !looksLikeRequest(value)) history.push(`/?q=${encodeURIComponent(value.trim()).replace(/%3A/gi, ':')}`);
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
                            <strong className="font-semibold text-gray-900 dark:text-gray-100">Decoded in your browser.</strong> Nothing you paste is sent anywhere or kept.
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
                    {result.warnings.length > 0 && <div className={classNames(card, 'mb-4')}><Warnings warnings={result.warnings} /></div>}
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
