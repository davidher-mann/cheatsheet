import React, { useRef, useEffect, useState } from 'react';
import classNames from 'classnames';
import { LightBulbIcon, SearchIcon, XIcon } from './icons';
import { OPERATORS } from '../utils/filterCheatsheet';
import cheatsheet from '../modules/cheatsheet.json';

type Props = {
    value: string;
    onChange: (text: string) => void;
    onClear: () => void;
};

const isTyping = (target: EventTarget | null) =>
    target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

const HINT_ID = 'search-tips';
const OPTIONS_ID = 'search-tips-operators';
const HELP_ID = 'search-help';
const optionId = (operator: string) => `search-tip-${operator.replace(':', '')}`;

// `operator` is what clicking the row (or Tab, or Arrow keys + Enter) puts into the field.
const TIPS: { operator?: string; value: string; description: React.ReactNode }[] = [
    { value: 'dtm', description: 'Names, descriptions, columns and examples' },
    { operator: 'parameter:', value: 'dtm', description: <>Only the parameter named exactly <code className="font-mono">dtm</code></> },
    { operator: 'column:', value: 'page_url', description: 'Only the parameter stored in that column' },
];
const OPERATOR_TIPS = TIPS.filter(tip => tip.operator);

const PARAMETERS = new Set((cheatsheet as { content: { parameter?: string }[] }[])
    .flatMap(category => category.content.map(subcategory => (subcategory.parameter ?? '').toLowerCase())));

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

// While the field is in use and empty, or the text so far could be the start of an operator,
// a panel under the field explains the search and offers the operators.
// It opens on click, typing or "/", never on focus alone: the field is focused on load and
// again whenever the window regains focus, and the panel must not pop up over the page then.
const SearchBar = ({ value, onChange, onClear }: Props) => {
    const inputRef = useRef<HTMLInputElement>(null);
    const [hintOpen, setHintOpen] = useState(false);
    // Index into OPERATOR_TIPS of the row picked with the arrow keys, -1 for none.
    const [active, setActive] = useState(-1);
    const completion = operatorFor(value);
    const showHint = hintOpen && (value === '' || completion !== undefined);
    const activeTip = showHint ? OPERATOR_TIPS[active] : undefined;

    const closeHint = () => {
        setHintOpen(false);
        setActive(-1);
    };

    useEffect(() => {
        // Focus on wide screens only; on phones it would pop up the keyboard.
        if (window.matchMedia?.('(min-width: 1024px)').matches) {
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
    }, []);

    const clear = () => {
        onClear();
        inputRef.current?.focus();
    };

    const tipContent = (tip: typeof TIPS[number]) => <>
        <code className="w-36 font-mono text-[0.8125rem] shrink-0">
            {tip.operator && <span className="font-semibold text-emerald-700 dark:text-emerald-400">{tip.operator}</span>}
            <span className="text-gray-900 dark:text-gray-100">{tip.value}</span>
        </code>
        <span className="flex-1 text-gray-600 dark:text-gray-400">{tip.description}</span>
        {tip.operator && tip.operator === completion && (
            <span className="self-center hidden sm:block"><Key>Tab</Key></span>
        )}
    </>;

    const insertOperator = (operator: string) => {
        onChange(operator);
        setActive(-1);
        inputRef.current?.focus();
    };

    return (
        <div className="relative w-full">
            <SearchIcon className="absolute text-gray-400 -translate-y-1/2 pointer-events-none size-4 left-3 top-1/2" />
            <input
                ref={inputRef}
                type="search"
                name="search"
                aria-label="Search parameters"
                // A combobox so the operator rows can be picked with the arrow keys while focus stays here.
                role="combobox"
                aria-autocomplete="none"
                aria-expanded={showHint}
                aria-controls={showHint ? OPTIONS_ID : undefined}
                aria-activedescendant={activeTip ? optionId(activeTip.operator!) : undefined}
                aria-describedby={HELP_ID}
                placeholder="Search, e.g. dtm or parameter:dtm"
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
                    if (event.key === 'Escape' && value) {
                        event.preventDefault();
                        clear();
                        closeHint();
                    } else if (event.key === 'Escape' && showHint) {
                        event.preventDefault();
                        closeHint();
                    } else if (event.key === 'Tab' && !event.shiftKey && showHint && completion) {
                        event.preventDefault();
                        insertOperator(completion);
                    } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && (showHint || value === '' || completion)) {
                        // Opens the panel if needed and moves the highlight, wrapping around.
                        event.preventDefault();
                        const count = OPERATOR_TIPS.length;
                        const from = showHint ? active : -1;
                        setHintOpen(true);
                        setActive(event.key === 'ArrowDown' ? (from + 1) % count : (from <= 0 ? count : from) - 1);
                    } else if (event.key === 'Enter' && activeTip) {
                        event.preventDefault();
                        insertOperator(activeTip.operator!);
                    }
                }}
                className="w-full h-10 text-sm text-gray-900 placeholder-gray-400 bg-gray-100 border-transparent rounded-lg pl-9 pr-10 dark:bg-gray-900 dark:text-gray-100 dark:placeholder-gray-500 dark:border-gray-800 focus:bg-white dark:focus:bg-gray-950 focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20 focus-visible:ring-offset-0"
            />
            <span id={HELP_ID} className="sr-only">Use parameter: or column: for an exact match, for example parameter:dtm.</span>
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
                        <p className="flex items-center gap-1.5 px-2.5 pt-0.5 pb-1.5 text-[0.6875rem] font-semibold tracking-wider uppercase text-emerald-700 dark:text-emerald-400">
                            <LightBulbIcon className="size-3.5" />
                            Search tips
                        </p>
                        {TIPS.filter(tip => !tip.operator).map(tip => (
                            <div key={tip.value} className="flex items-baseline gap-3 px-2.5 py-1.5">{tipContent(tip)}</div>
                        ))}
                        <div id={OPTIONS_ID} role="listbox" aria-label="Search operators">
                            {OPERATOR_TIPS.map(tip => (
                                <div
                                    key={tip.operator}
                                    id={optionId(tip.operator!)}
                                    role="option"
                                    aria-selected={tip === activeTip}
                                    // Insert on press, not on click: on touch screens the field can lose
                                    // focus between the two, which closes the panel and loses the click.
                                    onPointerDown={event => {
                                        if (event.button !== 0) return;
                                        event.preventDefault();
                                        insertOperator(tip.operator!);
                                    }}
                                    className={classNames('flex items-baseline w-full gap-3 px-2.5 py-1.5 text-left rounded-lg cursor-pointer hover:bg-emerald-100/70 dark:hover:bg-emerald-400/10',
                                        tip === activeTip && 'bg-emerald-100/70 dark:bg-emerald-400/10')}
                                >
                                    {tipContent(tip)}
                                </div>
                            ))}
                        </div>
                    </div>
                    <p className="hidden sm:flex items-center gap-1.5 py-1.5 pl-[1.375rem] pr-3 text-xs text-gray-500 border-t bg-emerald-50/60 border-emerald-100 dark:bg-emerald-500/[0.04] dark:border-emerald-500/15 dark:text-gray-500">
                        Click or <Key>↓</Key> to pick an operator · <Key>Tab</Key> completes · <Key>Esc</Key> closes
                    </p>
                </div>
            )}
        </div>
    );
};

export default SearchBar;
