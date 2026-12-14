import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useHistory, useLocation } from 'react-router-dom';

import Category from '../modules/models/category';
import cheatsheetData from '../modules/cheatsheet.json';
import docsCheck from '../modules/docs-check.json';
import { OPERATORS, filterCheatsheet, isActiveSearch, parseQuery } from '../utils/filterCheatsheet';
import { formatCheckDate } from '../utils/formatCheckDate';
import { looksLikeRequest } from '../utils/decode/decode';
import { readSearchParam, withSearchParam } from '../utils/parameterLink';
import { Theme, applyTheme, getInitialTheme } from '../utils/theme';
import { dispatch } from '../utils/bus';
import {
    trackBulkAction,
    trackCheatsheetSearch,
    trackRoutePageView,
    updateCheatsheetContext,
} from '../tracking/snowplow';

import Header from '../components/header';
import Categories from '../components/categories';
import Footer from '../components/footer';
import { CollapseIcon, ExpandIcon, InfoIcon } from '../components/icons';
import { DecodeLocationState } from './decode';

const json = cheatsheetData as Category[];

const countParameters = (categories: Category[]) =>
    categories.reduce((sum, category) => sum + category.content.filter(subcategory => subcategory.table.length > 0).length, 0);

const TOTAL_PARAMETERS = countParameters(json);

const countCategories = (categories: Category[]) =>
    categories.filter(category => category.content.some(subcategory => subcategory.table.length > 0)).length;

// A search is tracked once the visitor has stopped typing for this long, not on every keystroke.
const SEARCH_TRACK_DELAY_MS = 650;

const toolbarButton = "inline-flex items-center gap-1.5 px-2.5 h-8 text-sm font-medium text-gray-600 rounded-lg hover:text-gray-900 hover:bg-gray-200/70 dark:text-gray-300 dark:hover:text-white dark:hover:bg-gray-800 transition-colors";

// The search lives in the URL as ?q=, so a search can be shared as a link and the page can be added
// to a browser as a search engine (public/opensearch.xml). A pasted tracker request never does:
// a URL gets shared, bookmarked and logged, and a payload carries user IDs, session IDs and page
// URLs. It stays in the field, and the page offers to decode it instead. It never becomes the
// search query either, so the usage tracking below never sees it.
// If public/index.html stripped a request from ?q= before load, consume it once here.
const consumeInitialRequest = (): string => {
    const win = window as unknown as { __initialRequest?: string };
    const stashed = win.__initialRequest ?? '';
    delete win.__initialRequest;
    return stashed;
};

const Home = () => {
    const location = useLocation();
    const history = useHistory();
    // A search from the URL is a finished search: filter at once, without the typing pause.
    // A request found there (an old link) moves into the field, and out of the URL (effect below).
    const [initialQuery] = useState(() => consumeInitialRequest() || readSearchParam(location.search));
    const [input, setInput] = useState(initialQuery);
    const [query, setQuery] = useState(() => looksLikeRequest(initialQuery) ? '' : initialQuery);
    const [searchPanelOpen, setSearchPanelOpen] = useState(false);
    const [theme, setTheme] = useState<Theme>(getInitialTheme);

    useEffect(() => {
        applyTheme(theme);
        updateCheatsheetContext({ theme });
    }, [theme]);

    // Filtering redraws many elements, so short queries wait for a typing pause
    // instead of re-rendering on every keystroke. Operator queries wait too, including while the
    // operator itself is typed: "colum" and "column:pag" match nothing yet, and would flash
    // "No parameters match".
    useEffect(() => {
        const text = input.trim();
        // A request is no search: nothing to filter, and nothing to write to the URL.
        if (looksLikeRequest(text)) {
            setQuery('');
            return;
        }
        const typed = text.toLowerCase();
        const isOperator = text.length > 0 && (parseQuery(text).text === ''
            || OPERATORS.some(operator => `${operator}:`.startsWith(typed)));
        if (text.length === 0 || (text.length >= 5 && !isOperator)) {
            setQuery(text);
            return;
        }
        const timer = window.setTimeout(() => setQuery(text), 300);
        return () => window.clearTimeout(timer);
    }, [input]);

    // Follow the search in the URL. Replace, don't push: every typing pause would otherwise become
    // a Back button step.
    useEffect(() => {
        if (readSearchParam(history.location.search) === query) return;
        history.replace({ ...history.location, search: withSearchParam(history.location.search, query) });
    }, [query, history]);

    // And the other way: a URL change this page didn't make (the header logo links to "/", Back and
    // Forward) sets the search. The ref keeps this from running on query changes, which would undo
    // a new query before the effect above has written it to the URL.
    const queryRef = useRef(query);
    queryRef.current = query;
    useEffect(() => {
        const fromUrl = readSearchParam(location.search);
        if (fromUrl === queryRef.current) return;
        setInput(fromUrl);
        if (looksLikeRequest(fromUrl)) {
            setQuery('');
            history.replace({ ...history.location, search: withSearchParam(history.location.search, '') });
            return;
        }
        setQuery(fromUrl);
    }, [location.search, history]);

    const cheatsheet = useMemo(() => filterCheatsheet(json, query), [query]);
    const matches = useMemo(() => countParameters(cheatsheet), [cheatsheet]);
    // A bare "parameter:" filters nothing yet: the page stays the overview, without "60 of 60 match".
    const searching = isActiveSearch(query);
    // While the search panel still offers a way to finish the search ("column:con" → contexts_…),
    // "No parameters match" would only report a half-typed name: hold it back until the panel closes.
    const awaitingPick = searchPanelOpen && searching && matches === 0;
    const clearSearch = () => {
        setInput('');
        trackBulkAction('clear_search');
    };

    // Usage tracking. The context entity sent with every event describes the page as it is now;
    // it is set before the page view, and a search from the URL is already part of it.
    const activeFilterLength = searching ? query.length : 0;
    useEffect(() => {
        updateCheatsheetContext({
            view: 'cheatsheet',
            active_filter_length: activeFilterLength,
            visible_parameter_count: matches,
        });
    }, [activeFilterLength, matches]);

    useEffect(() => {
        trackRoutePageView('cheatsheet', 'Snowplow Tracker Protocol Cheat Sheet');
    }, []);

    // A half-typed operator ("column:con", while the panel still offers names) is not a search yet.
    useEffect(() => {
        if (!searching || awaitingPick) return;
        const categories = countCategories(cheatsheet);
        const timer = window.setTimeout(() => trackCheatsheetSearch(query, matches, categories), SEARCH_TRACK_DELAY_MS);
        return () => window.clearTimeout(timer);
    }, [query, searching, awaitingPick, matches, cheatsheet]);

    const request = looksLikeRequest(input);
    // Router state, not the URL: see comment above.
    const openDecoder = (raw: string = input) => {
        const state: DecodeLocationState = { input: raw.trim() };
        setInput('');
        history.push('/decode', state);
    };
    // A value picked from the suggestions (or submitted with Enter) is a finished search: show it
    // at once, unless it looks like a request (which opens /decode instead of reaching ?q=).
    const search = (text: string, immediate = false) => {
        setInput(text);
        if (!immediate) return;
        if (looksLikeRequest(text)) {
            openDecoder(text);
        } else {
            setQuery(text.trim());
        }
    };

    return (
        <div className="flex flex-col min-h-screen font-sans">
            <Header
                search={input}
                onSearch={search}
                onClearSearch={clearSearch}
                onHomeClick={() => setInput('')}
                onSearchPanelOpenChange={setSearchPanelOpen}
                theme={theme}
                onToggleTheme={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
            />

            <main className="flex-1 w-full px-4 mx-auto max-w-screen-2xl sm:px-6">
                <div className="max-w-6xl pt-6 pb-6 sm:pt-14 sm:pb-8">
                    <h1 className="text-2xl font-bold tracking-tight text-gray-900 sm:text-4xl dark:text-white">
                        Tracker Protocol cheat sheet <span className="text-gray-500 dark:text-gray-400">for Snowplow</span>
                    </h1>
                    <p className="mt-2 text-base leading-relaxed text-gray-600 sm:mt-3 sm:text-lg dark:text-gray-400">
                        The main tracker payload parameters with their type, warehouse column and an example value. Click any value to copy it.
                    </p>
                    <div role="note" className="flex items-start gap-2.5 px-4 py-3 mt-5 text-sm leading-relaxed border rounded-xl text-gray-700 bg-white border-gray-200 dark:text-gray-300 dark:bg-white/5 dark:border-gray-800">
                        <InfoIcon className="size-5 shrink-0 text-primary-700 dark:text-primary-300" />
                        <p>
                            <strong className="font-semibold text-gray-900 dark:text-gray-100">Unofficial community project</strong>, compiled from the{' '}
                            <a
                                href="https://docs.snowplow.io/docs/fundamentals/canonical-event/"
                                target="_blank"
                                rel="noopener noreferrer"
                                className="font-medium underline underline-offset-2 decoration-primary-400/60 hover:decoration-current"
                            >
                                official Snowplow docs
                            </a> (last checked <time dateTime={docsCheck.checkedAt}>{formatCheckDate(docsCheck.checkedAt)}</time>). When in doubt, trust the docs.
                        </p>
                    </div>
                </div>

                {request ? (
                    <div className="flex flex-col items-center px-4 py-16 text-center" aria-live="polite">
                        <p className="font-medium text-gray-900 dark:text-gray-100">This looks like a tracker request.</p>
                        <p className="max-w-md mt-1 text-sm text-gray-500 dark:text-gray-400">
                            The decoder shows every field with its title, warehouse column and decoded value. It runs in your browser and keeps the request out of the address bar.
                        </p>
                        <button
                            type="button"
                            onClick={() => openDecoder()}
                            className="inline-flex items-center gap-1.5 px-4 py-2 mt-5 text-sm font-semibold text-white rounded-lg shadow-sm bg-primary hover:bg-primary-800"
                        >
                            Decode this request
                            <span aria-hidden="true">→</span>
                        </button>
                    </div>
                ) : <>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                    <p className="text-sm text-gray-500 dark:text-gray-400" aria-live="polite">
                        {awaitingPick
                            ? <>Keep typing or pick a suggestion</>
                            : searching
                            ? <><span className="font-medium text-gray-900 dark:text-gray-100 tabular-nums">{matches}</span> of {TOTAL_PARAMETERS} parameters match “{query}”</>
                            : <><span className="font-medium text-gray-900 dark:text-gray-100 tabular-nums">{TOTAL_PARAMETERS}</span> parameters in {json.length} categories<span aria-hidden="true"> · <span className="font-semibold text-primary-700 dark:text-primary-300">*</span> required</span></>}
                    </p>
                    {matches > 0 && <div className="flex items-center gap-1 -mx-2.5 sm:mx-0 sm:-mr-2.5">
                        <button type="button" onClick={() => { dispatch('ui/expand'); trackBulkAction('expand_all'); }} className={toolbarButton}>
                            <ExpandIcon className="size-4" />
                            Expand all
                        </button>
                        <button type="button" onClick={() => { dispatch('ui/collapse'); trackBulkAction('collapse_all'); }} className={toolbarButton}>
                            <CollapseIcon className="size-4" />
                            Collapse all
                        </button>
                    </div>}
                </div>

                {!awaitingPick && <Categories cheatsheet={cheatsheet} query={query} onClearSearch={clearSearch} />}
                </>}
            </main>

            <Footer />
        </div>
    );
}

export default Home;
