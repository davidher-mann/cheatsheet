import React, { useRef, useEffect, useState } from 'react';
import classNames from 'classnames';
import { LightBulbIcon, SearchIcon, XIcon } from './icons';
import Highlight from './highlight';
import { OPERATORS, Operator, Suggestion, filterCheatsheet, operatorValues, splitOperator, suggestValues } from '../utils/filterCheatsheet';
import Category from '../modules/models/category';
import cheatsheet from '../modules/cheatsheet.json';

type Props = {
    value: string;
    // `immediate` is true when a whole value was picked from the suggestions: the search is done,
    // so the results needn't wait for a typing pause.
    onChange: (text: string, immediate?: boolean) => void;
    onClear: () => void;
    // Told whenever the panel under the field opens or closes, so the page can hold back its
    // "No parameters match" while the panel still offers a way to finish the search.
    onPanelOpenChange?: (open: boolean) => void;
    // Focus the field on load (wide screens only). Off on /decode, where a paste must land in the
    // decoder's own field: one landing here would be searched, and so written to the URL.
    autoFocus?: boolean;
};

const isTyping = (target: EventTarget | null) =>
    target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

const HINT_ID = 'search-tips';
const OPTIONS_ID = 'search-tips-options';
const HELP_ID = 'search-help';

// `operator` is what clicking the row (or Tab, or Arrow keys + Enter) puts into the field.
// `completes` explains the operator when it is suggested for the start of its name ("param").
type Tip = { operator?: string; value: string; description: React.ReactNode; completes?: string };
const TIPS: Tip[] = [
    { value: 'timestamp', description: 'Any word from names, descriptions, columns and examples' },
    {
        operator: 'parameter:', value: 'url',
        description: <>Only the parameter named exactly <code className="font-mono">url</code></>,
        completes: 'Search by exact parameter name, e.g. parameter:url',
    },
    {
        operator: 'column:', value: 'page_url',
        description: 'Only the parameter stored in that column',
        completes: 'Search by exact warehouse column, e.g. column:page_url',
    },
];
const OPERATOR_TIPS = TIPS.filter(tip => tip.operator);

const json = cheatsheet as Category[];
const VALUES: Record<Operator, Suggestion[]> = {
    parameter: operatorValues(json, 'parameter'),
    column: operatorValues(json, 'column'),
};
const PARAMETERS = new Set(VALUES.parameter.map(suggestion => suggestion.value.toLowerCase()));
const NOUNS: Record<Operator, [string, string]> = { parameter: ['parameter', 'parameters'], column: ['column', 'columns'] };

// How many parameters the text finds as a plain search.
const countTextMatches = (text: string) => filterCheatsheet(json, text)
    .reduce((sum, category) => sum + category.content.filter(subcategory => subcategory.table.length > 0).length, 0);

// A row of the panel that can be picked: `insert` replaces the whole search, and `done` says the
// search is then complete (the panel closes) rather than waiting for more typing.
type Option = { id: string; insert: string; done: boolean };

// A touch on a suggestion is a tap only if it lifts within TAP_MAX_MS, having moved at most
// TAP_MAX_MOVE pixels, and starts at least SCROLL_SETTLE_MS after the list last scrolled.
const TAP_MAX_MS = 400;
const TAP_MAX_MOVE = 10;
const SCROLL_SETTLE_MS = 150;

const Key = ({ children }: { children: React.ReactNode }) => (
    <kbd className="px-1 font-sans text-[0.6875rem] leading-4 text-gray-500 bg-white border border-gray-300 rounded dark:bg-gray-900 dark:text-gray-400 dark:border-gray-700">{children}</kbd>
);

// The operator the text typed so far is the start of ("par" → "parameter:"), if any.
// Needs 3 letters, and never completes a real parameter name: "co" and "p" are parameters,
// and Tab after them must move focus as usual instead of replacing the search.
export const operatorFor = (value: string): string | undefined => {
    const typed = value.toLowerCase();
    if (typed.length < 3 || PARAMETERS.has(typed)) return undefined;
    return OPERATORS.map(operator => `${operator}:`).find(operator => operator.startsWith(typed) && operator !== typed);
};

// A panel under the field helps with the search. While the field is empty it explains the search
// and offers the operators. While the text so far is the start of an operator ("param") it
// suggests that operator, as an autocomplete, and offers to keep the text as a plain search if it
// finds anything; if it finds nothing, Enter completes the operator. After "parameter:" or "column:" it suggests
// the names that match what is typed after it.
// It opens on click, typing or "/", never on focus alone: the field is focused on load and
// again whenever the window regains focus, and the panel must not pop up over the page then.
const SearchBar = ({ value, onChange, onClear, onPanelOpenChange, autoFocus = true }: Props) => {
    const inputRef = useRef<HTMLInputElement>(null);
    const [hintOpen, setHintOpen] = useState(false);
    // Index into `options` of the row picked with the arrow keys, -1 for none.
    const [active, setActive] = useState(-1);

    const completion = operatorFor(value);
    const typedOperator = splitOperator(value);
    const suggestions = typedOperator ? suggestValues(VALUES[typedOperator.operator], typedOperator.value, typedOperator.operator) : [];
    // Every operator in the tips of the empty field, only the one being typed otherwise (none if none is).
    const operatorTips = value === '' ? OPERATOR_TIPS : OPERATOR_TIPS.filter(tip => tip.operator === completion);
    // While an operator is being typed, the text may just as well be meant as a plain search.
    const textMatches = completion ? countTextMatches(value) : 0;
    const textOption: Option | undefined = textMatches > 0 ? { id: 'search-all-text', insert: value, done: true } : undefined;
    const options: Option[] = typedOperator
        ? suggestions.map((suggestion, index) => ({
            id: `search-value-${index}`,
            insert: `${typedOperator.operator}:${suggestion.insert}`,
            done: suggestion.complete,
        }))
        : [
            ...operatorTips.map(tip => ({ id: `search-tip-${tip.operator!.replace(':', '')}`, insert: tip.operator!, done: false })),
            ...(textOption ? [textOption] : []),
        ];
    const showHint = hintOpen && options.length > 0;
    const activeOption = showHint ? options[active] : undefined;

    // What Tab puts in: the highlighted row, else the operator being typed, else the first
    // suggested value, unless what is typed is already a whole value ("parameter:e" is a
    // parameter, and Tab must move on rather than turn it into "eid"). A template whose start is
    // already typed would change nothing, so Tab skips it and moves on.
    const typedIsWhole = typedOperator !== undefined && VALUES[typedOperator.operator]
        .some(suggestion => suggestion.complete && suggestion.value.toLowerCase() === typedOperator.value.toLowerCase());
    const typedSearch = typedOperator && `${typedOperator.operator}:${typedOperator.value}`;
    const tabOption = !showHint ? undefined
        : activeOption
        ?? (completion ? options.find(option => option.insert === completion) : undefined)
        ?? (typedOperator && typedOperator.value && !typedIsWhole ? options.find(option => option.insert !== typedSearch) : undefined);

    const closeHint = () => {
        setHintOpen(false);
        setActive(-1);
    };

    useEffect(() => {
        // Focus on wide screens only; on phones it would pop up the keyboard.
        if (autoFocus && window.matchMedia?.('(min-width: 1024px)').matches) {
            inputRef.current?.focus();
        }

        // "/" jumps to the search field from anywhere on the page.
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === '/' && !event.metaKey && !event.ctrlKey && !event.altKey && !isTyping(event.target)) {
                event.preventDefault();
                inputRef.current?.focus();
                inputRef.current?.select();
                setHintOpen(true);
            }
        };
        document.addEventListener('keydown', onKeyDown);
        return () => document.removeEventListener('keydown', onKeyDown);
        // Only on mount: focus is for arriving on the page.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => onPanelOpenChange?.(showHint), [showHint, onPanelOpenChange]);

    // Keep the row picked with the arrow keys in view when the list scrolls.
    const activeId = activeOption?.id;
    useEffect(() => {
        if (activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: 'nearest' });
    }, [activeId]);

    const clear = () => {
        onClear();
        inputRef.current?.focus();
    };

    const pick = (option: Option) => {
        onChange(option.insert, option.done);
        setActive(-1);
        // A whole value ends the search; an operator or the start of a column name opens the next suggestions.
        setHintOpen(!option.done);
        inputRef.current?.focus();
    };

    // A mouse (or pen) picks on press, not on click: on touch screens the field can lose focus between
    // the two, which closes the panel and loses the click. A finger picks only on a tap: it lifts soon,
    // without having moved, and the list was not scrolling. A touch that stops a scrolling list, a
    // swipe and a long press (to read a title) pick nothing. Cancelling touchend also cancels the
    // tap's click, which would otherwise land on the result under the panel once it closes.
    // Times are the events' own timeStamps (when the input happened), not when the handlers ran:
    // a re-render of the results while the finger is down must not turn a quick tap into a long press.
    const touchStart = useRef<{ x: number; y: number; time: number; scrollTop: number } | undefined>();
    const listRef = useRef<HTMLDivElement>(null);
    const lastScroll = useRef(-Infinity);
    const onListScroll = (event: React.UIEvent) => { lastScroll.current = event.timeStamp; };
    const pickHandlers = (option: Option) => ({
        onPointerDown: (event: React.PointerEvent) => {
            if (event.pointerType === 'touch' || event.button !== 0) return;
            event.preventDefault();
            pick(option);
        },
        onTouchStart: (event: React.TouchEvent) => {
            const touch = event.touches[0];
            const now = event.timeStamp;
            touchStart.current = touch && event.touches.length === 1 && now - lastScroll.current > SCROLL_SETTLE_MS
                ? { x: touch.clientX, y: touch.clientY, time: now, scrollTop: listRef.current?.scrollTop ?? 0 }
                : undefined;
        },
        onTouchMove: (event: React.TouchEvent) => {
            const touch = event.touches[0];
            const start = touchStart.current;
            if (touch && start && Math.hypot(touch.clientX - start.x, touch.clientY - start.y) > TAP_MAX_MOVE) {
                touchStart.current = undefined;
            }
        },
        onTouchEnd: (event: React.TouchEvent) => {
            const start = touchStart.current;
            touchStart.current = undefined;
            if (!start
                || event.timeStamp - start.time > TAP_MAX_MS
                || (listRef.current?.scrollTop ?? 0) !== start.scrollTop) return;
            event.preventDefault();
            pick(option);
        },
        onTouchCancel: () => { touchStart.current = undefined; },
    });

    const tabBadge = (option: Option) => option === tabOption && (
        <span className="self-center hidden sm:block"><Key>Tab</Key></span>
    );

    const tipContent = (tip: Tip) => <>
        <code className="w-36 font-mono text-[0.8125rem] shrink-0">
            {tip.operator && <span className="font-semibold text-emerald-700 dark:text-emerald-400">{tip.operator}</span>}
            <span className="text-gray-900 dark:text-gray-100">{tip.value}</span>
        </code>
        <span className="flex-1 text-gray-600 dark:text-gray-400">{tip.description}</span>
    </>;

    const optionClass = (id: string) => classNames(
        'flex items-baseline w-full gap-3 px-2.5 py-1.5 text-left rounded-lg cursor-pointer hover:bg-emerald-100/70 dark:hover:bg-emerald-400/10',
        id === activeOption?.id && 'bg-emerald-100/70 dark:bg-emerald-400/10',
    );

    // The operators on offer, `operatorTips[index]` being `options[index]`.
    const operatorList = (content: (tip: Tip) => React.ReactNode) => (
        <div id={OPTIONS_ID} role="listbox" aria-label={textOption ? 'Search options' : 'Search operators'}>
            {operatorTips.map((tip, index) => (
                <div
                    key={tip.operator}
                    id={options[index].id}
                    role="option"
                    aria-selected={options[index] === activeOption}
                    {...pickHandlers(options[index])}
                    className={optionClass(options[index].id)}
                >
                    {content(tip)}
                    {tabBadge(options[index])}
                </div>
            ))}
            {textOption && (
                <div
                    id={textOption.id}
                    role="option"
                    aria-selected={activeOption?.id === textOption.id}
                    {...pickHandlers(textOption)}
                    className={optionClass(textOption.id)}
                >
                    <code className="w-28 font-mono text-[0.8125rem] text-gray-900 break-all shrink-0 dark:text-gray-100">{value}</code>
                    <span className="flex-1 text-gray-600 dark:text-gray-400">
                        Search all text · {textMatches} {textMatches === 1 ? 'parameter' : 'parameters'}
                    </span>
                    {tabBadge(textOption)}
                </div>
            )}
        </div>
    );

    const [singular, plural] = typedOperator ? NOUNS[typedOperator.operator] : ['', ''];

    return (
        <div className="relative w-full">
            <SearchIcon className="absolute text-gray-400 -translate-y-1/2 pointer-events-none size-4 left-3 top-1/2" />
            <input
                ref={inputRef}
                type="search"
                name="search"
                aria-label="Search parameters"
                // A combobox so the rows can be picked with the arrow keys while focus stays here.
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={showHint}
                aria-controls={showHint ? OPTIONS_ID : undefined}
                aria-activedescendant={activeOption?.id}
                aria-describedby={HELP_ID}
                placeholder="Search, e.g. timestamp or parameter:url"
                autoComplete="off"
                spellCheck={false}
                value={value}
                onChange={event => {
                    setHintOpen(true);
                    setActive(-1);
                    onChange(event.target.value);
                }}
                onClick={() => setHintOpen(true)}
                onBlur={closeHint}
                onKeyDown={event => {
                    if (event.key === 'Escape' && showHint && typedOperator) {
                        // Suggestions first close, so a half-typed name isn't lost; a second Escape clears.
                        event.preventDefault();
                        closeHint();
                    } else if (event.key === 'Escape' && value) {
                        event.preventDefault();
                        clear();
                        closeHint();
                    } else if (event.key === 'Escape' && showHint) {
                        event.preventDefault();
                        closeHint();
                    } else if (event.key === 'Tab' && !event.shiftKey && tabOption) {
                        event.preventDefault();
                        pick(tabOption);
                    } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && options.length > 0) {
                        // Opens the panel if needed and moves the highlight, wrapping around.
                        event.preventDefault();
                        const count = options.length;
                        const from = showHint ? active : -1;
                        setHintOpen(true);
                        setActive(event.key === 'ArrowDown' ? (from + 1) % count : (from <= 0 ? count : from) - 1);
                    } else if (event.key === 'Enter' && activeOption) {
                        event.preventDefault();
                        pick(activeOption);
                    } else if (event.key === 'Enter' && showHint && completion) {
                        // Enter with no row highlighted means "search for what I typed",
                        // or completes the operator when the text itself finds nothing.
                        event.preventDefault();
                        pick(textOption ?? options[0]);
                    } else if (event.key === 'Enter' && value.trim() && (!typedOperator || typedOperator.value !== '')) {
                        // Submit what is typed as-is (e.g. from /decode, or an operator query with no suggestions).
                        event.preventDefault();
                        closeHint();
                        onChange(value, true);
                    }
                }}
                className="w-full h-10 text-sm text-gray-900 placeholder-gray-400 bg-gray-100 border-transparent rounded-lg pl-9 pr-10 dark:bg-gray-900 dark:text-gray-100 dark:placeholder-gray-500 dark:border-gray-800 focus:bg-white dark:focus:bg-gray-950 focus:border-primary-700 dark:focus:border-primary-400 focus:ring-2 focus:ring-primary-500/20 focus-visible:ring-offset-0"
            />
            <span id={HELP_ID} className="sr-only">Use parameter: or column: for an exact match, for example parameter:url. Matching names are suggested as you type.</span>
            {value ? (
                <button
                    type="button"
                    onClick={clear}
                    aria-label="Clear search"
                    className="absolute p-1 text-gray-400 -translate-y-1/2 rounded-md right-2 top-1/2 hover:text-gray-700 hover:bg-gray-200 dark:hover:text-gray-200 dark:hover:bg-gray-800"
                >
                    <XIcon className="size-4" />
                </button>
            ) : (
                <kbd className="absolute hidden px-1.5 font-sans text-xs text-gray-400 -translate-y-1/2 border border-gray-300 rounded pointer-events-none sm:block right-3 top-1/2 dark:border-gray-700 dark:text-gray-500" title="Press / to search">
                    /
                </kbd>
            )}
            {showHint && (
                <div
                    id={HINT_ID}
                    // Keep focus in the field when the panel is clicked, so it doesn't close first.
                    onMouseDown={event => event.preventDefault()}
                    // Styled as a helper, not as another content card: green accent line on the left,
                    // a faint green wash, a labelled header and a keyboard footer.
                    className="absolute inset-x-0 z-50 mt-2 overflow-hidden text-sm bg-white border shadow-xl top-full rounded-xl border-emerald-200 shadow-emerald-900/10 dark:bg-gray-950 dark:border-emerald-500/25 dark:shadow-black/50"
                >
                    <div aria-hidden="true" className="absolute inset-y-0 left-0 w-1 bg-gradient-to-b from-emerald-400 to-emerald-600" />
                    <div className="py-2 pl-3 pr-1.5 bg-gradient-to-br from-emerald-50 via-white to-white dark:from-emerald-500/10 dark:via-gray-950 dark:to-gray-950">
                        {typedOperator ? <>
                            <p className="flex items-center gap-1.5 px-2.5 pt-0.5 pb-1.5 text-[0.6875rem] font-semibold tracking-wider uppercase text-emerald-700 dark:text-emerald-400">
                                <SearchIcon className="size-3.5" />
                                {suggestions.length} {suggestions.length === 1 ? singular : plural}
                            </p>
                            <div ref={listRef} onScroll={onListScroll} id={OPTIONS_ID} role="listbox" aria-label={`Matching ${plural}`} className="overflow-y-auto max-h-72 overscroll-contain">
                                {suggestions.map((suggestion, index) => (
                                    <div
                                        key={suggestion.value}
                                        id={options[index].id}
                                        role="option"
                                        aria-selected={options[index] === activeOption}
                                        {...pickHandlers(options[index])}
                                        className={optionClass(options[index].id)}
                                    >
                                        <code className={classNames('font-mono text-[0.8125rem] text-gray-900 break-all shrink-0 dark:text-gray-100',
                                            typedOperator.operator === 'parameter' ? 'w-28' : 'w-40 sm:w-64')}>
                                            <Highlight text={suggestion.value} query={typedOperator.value} />
                                        </code>
                                        <span className="flex-1 text-gray-600 dark:text-gray-400">{suggestion.title}</span>
                                        {tabBadge(options[index])}
                                    </div>
                                ))}
                            </div>
                        </> : value !== '' ? <>
                            <p className="flex items-center gap-1.5 px-2.5 pt-0.5 pb-1.5 text-[0.6875rem] font-semibold tracking-wider uppercase text-emerald-700 dark:text-emerald-400">
                                <SearchIcon className="size-3.5" />
                                {textOption ? 'Search operator or all text' : 'Search operator'}
                            </p>
                            {operatorList(tip => <>
                                <code className="w-28 font-mono text-[0.8125rem] font-semibold shrink-0 text-emerald-700 dark:text-emerald-400">
                                    <Highlight text={tip.operator!} query={value} />
                                </code>
                                <span className="flex-1 text-gray-600 dark:text-gray-400">{tip.completes}</span>
                            </>)}
                        </> : <>
                            <p className="flex items-center gap-1.5 px-2.5 pt-0.5 pb-1.5 text-[0.6875rem] font-semibold tracking-wider uppercase text-emerald-700 dark:text-emerald-400">
                                <LightBulbIcon className="size-3.5" />
                                Search tips
                            </p>
                            {TIPS.filter(tip => !tip.operator).map(tip => (
                                <div key={tip.value} className="flex items-baseline gap-3 px-2.5 py-1.5">{tipContent(tip)}</div>
                            ))}
                            {operatorList(tipContent)}
                        </>}
                    </div>
                    <p className="hidden sm:flex items-center gap-1.5 py-1.5 pl-[1.375rem] pr-3 text-xs text-gray-500 border-t bg-emerald-50/60 border-emerald-100 dark:bg-emerald-500/[0.04] dark:border-emerald-500/15 dark:text-gray-500">
                        {typedOperator
                            ? <>Click or <Key>↓</Key> to pick a {singular} · <Key>Tab</Key> completes · <Key>Esc</Key> closes</>
                            : textOption
                            ? activeOption?.id === textOption.id
                                ? <><Key>Tab</Key> or <Key>Enter</Key> searches all text</>
                                : activeOption
                                    ? <><Key>Tab</Key> or <Key>Enter</Key> completes the operator</>
                                    : <><Key>Tab</Key> completes the operator · <Key>Enter</Key> searches all text</>
                            : completion
                            ? <><Key>Tab</Key> or <Key>Enter</Key> completes the operator · <Key>Esc</Key> closes</>
                            : <>Click or <Key>↓</Key> to pick an operator · <Key>Tab</Key> completes · <Key>Esc</Key> closes</>}
                    </p>
                </div>
            )}
        </div>
    );
};

export default SearchBar;
