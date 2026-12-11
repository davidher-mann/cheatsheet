import React, { useRef, useEffect, useState } from 'react';
import { LightBulbIcon, SearchIcon, XIcon } from './icons';
import { OPERATORS } from '../utils/filterCheatsheet';

type Props = {
    value: string;
    onChange: (text: string) => void;
    onClear: () => void;
};

const isTyping = (target: EventTarget | null) =>
    target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

const HINT_ID = 'search-tips';

// `operator` is what clicking the row (or Tab) puts into the field.
const TIPS: { operator?: string; value: string; description: React.ReactNode }[] = [
    { value: 'dtm', description: 'Names, descriptions, columns and examples' },
    { operator: 'parameter:', value: 'dtm', description: <>Only the parameter named exactly <code className="font-mono">dtm</code></> },
    { operator: 'column:', value: 'page_url', description: 'Only the parameter stored in that column' },
];

const Key = ({ children }: { children: React.ReactNode }) => (
    <kbd className="px-1 font-sans text-[0.6875rem] leading-4 text-gray-500 bg-white border border-gray-300 rounded dark:bg-gray-900 dark:text-gray-400 dark:border-gray-700">{children}</kbd>
);

// The operator the text typed so far is the start of ("par" → "parameter:"), if any.
const operatorFor = (value: string): string | undefined => {
    const typed = value.toLowerCase();
    return typed === '' ? undefined : OPERATORS.map(operator => `${operator}:`).find(operator => operator.startsWith(typed) && operator !== typed);
};

// While the field is in use and empty, or the text so far could be the start of an operator,
// a panel under the field explains the search and offers the operators.
const SearchBar = ({ value, onChange, onClear }: Props) => {
    const inputRef = useRef<HTMLInputElement>(null);
    const autoFocusing = useRef(false);
    const [hintOpen, setHintOpen] = useState(false);
    const completion = operatorFor(value);
    const showHint = hintOpen && (value === '' || completion !== undefined);

    useEffect(() => {
        // Focus on wide screens only; on phones it would pop up the keyboard.
        // That focus is not the visitor's doing, so it doesn't open the tips over the page.
        if (window.matchMedia?.('(min-width: 1024px)').matches) {
            autoFocusing.current = true;
            inputRef.current?.focus();
            autoFocusing.current = false;
        }

        // "/" jumps to the search field from anywhere on the page.
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === '/' && !event.metaKey && !event.ctrlKey && !event.altKey && !isTyping(event.target)) {
                event.preventDefault();
                inputRef.current?.focus();
                inputRef.current?.select();
            }
        };
        document.addEventListener('keydown', onKeyDown);
        return () => document.removeEventListener('keydown', onKeyDown);
    }, []);

    const clear = () => {
        onClear();
        inputRef.current?.focus();
    };

    const insertOperator = (operator: string) => {
        onChange(operator);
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
                aria-describedby={showHint ? HINT_ID : undefined}
                placeholder="Search, e.g. dtm or parameter:dtm"
                autoComplete="off"
                spellCheck={false}
                value={value}
                onChange={event => {
                    setHintOpen(true);
                    onChange(event.target.value);
                }}
                onFocus={() => setHintOpen(!autoFocusing.current)}
                onClick={() => setHintOpen(true)}
                onBlur={() => setHintOpen(false)}
                onKeyDown={event => {
                    if (event.key === 'Escape' && value) {
                        event.preventDefault();
                        clear();
                    } else if (event.key === 'Escape' && showHint) {
                        event.preventDefault();
                        setHintOpen(false);
                    } else if (event.key === 'Tab' && !event.shiftKey && showHint && completion) {
                        event.preventDefault();
                        insertOperator(completion);
                    }
                }}
                className="w-full h-10 text-sm text-gray-900 placeholder-gray-400 bg-gray-100 border-transparent rounded-lg pl-9 pr-10 dark:bg-gray-900 dark:text-gray-100 dark:placeholder-gray-500 dark:border-gray-800 focus:bg-white dark:focus:bg-gray-950 focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20 focus-visible:ring-offset-0"
            />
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
                        {TIPS.map(tip => {
                            const content = <>
                                <code className="w-36 font-mono text-[0.8125rem] shrink-0">
                                    {tip.operator && <span className="font-semibold text-emerald-700 dark:text-emerald-400">{tip.operator}</span>}
                                    <span className="text-gray-900 dark:text-gray-100">{tip.value}</span>
                                </code>
                                <span className="flex-1 text-gray-600 dark:text-gray-400">{tip.description}</span>
                                {tip.operator && tip.operator === completion && (
                                    <span className="self-center hidden sm:block"><Key>Tab</Key></span>
                                )}
                            </>;
                            return tip.operator ? (
                                <button
                                    key={tip.operator}
                                    type="button"
                                    tabIndex={-1}
                                    onClick={() => insertOperator(tip.operator!)}
                                    className="flex items-baseline w-full gap-3 px-2.5 py-1.5 text-left rounded-lg hover:bg-emerald-100/70 dark:hover:bg-emerald-400/10"
                                >
                                    {content}
                                </button>
                            ) : (
                                <div key={tip.value} className="flex items-baseline gap-3 px-2.5 py-1.5">{content}</div>
                            );
                        })}
                    </div>
                    <p className="hidden sm:flex items-center gap-1.5 py-1.5 pl-[1.375rem] pr-3 text-xs text-gray-500 border-t bg-emerald-50/60 border-emerald-100 dark:bg-emerald-500/[0.04] dark:border-emerald-500/15 dark:text-gray-500">
                        Click an operator to use it · <Key>Tab</Key> completes · <Key>Esc</Key> closes
                    </p>
                </div>
            )}
        </div>
    );
};

export default SearchBar;
