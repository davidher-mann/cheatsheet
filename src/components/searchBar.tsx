import React, { useRef, useEffect, useState } from 'react';
import { SearchIcon, XIcon } from './icons';
import { OPERATORS } from '../utils/filterCheatsheet';

type Props = {
    value: string;
    onChange: (text: string) => void;
    onClear: () => void;
};

const isTyping = (target: EventTarget | null) =>
    target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

const HINT_ID = 'search-tips';

const TIPS: { example: string; insert?: string; description: React.ReactNode }[] = [
    { example: 'dtm', description: 'Names, descriptions, columns and examples' },
    { example: 'parameter:dtm', insert: 'parameter:', description: <>Only the parameter named exactly <code className="font-mono">dtm</code></> },
    { example: 'column:page_url', insert: 'column:', description: 'Only the parameter stored in that column' },
];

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
                    className="absolute inset-x-0 z-50 p-1.5 mt-1.5 text-sm bg-white border border-gray-200 shadow-lg top-full rounded-xl dark:bg-gray-900 dark:border-gray-800 dark:shadow-black/40"
                >
                    <p className="px-2.5 pt-1 pb-1.5 text-xs font-medium text-gray-500 dark:text-gray-400">Search tips</p>
                    {TIPS.map(tip => {
                        const content = <>
                            <code className={tip.insert
                                ? 'w-32 font-mono text-[0.8125rem] font-semibold shrink-0 text-primary-700 dark:text-primary-200'
                                : 'w-32 font-mono text-[0.8125rem] shrink-0 text-gray-900 dark:text-gray-100'}>{tip.example}</code>
                            <span className="flex-1 text-gray-600 dark:text-gray-400">{tip.description}</span>
                            {tip.insert && tip.insert === completion && (
                                <kbd className="self-center hidden px-1.5 font-sans text-xs text-gray-400 border border-gray-300 rounded sm:block dark:border-gray-700 dark:text-gray-500">Tab</kbd>
                            )}
                        </>;
                        return tip.insert ? (
                            <button
                                key={tip.example}
                                type="button"
                                tabIndex={-1}
                                onClick={() => insertOperator(tip.insert!)}
                                className="flex items-baseline w-full gap-3 px-2.5 py-1.5 text-left rounded-lg hover:bg-primary-50 dark:hover:bg-primary-400/10"
                            >
                                {content}
                            </button>
                        ) : (
                            <div key={tip.example} className="flex items-baseline gap-3 px-2.5 py-1.5">{content}</div>
                        );
                    })}
                </div>
            )}
        </div>
    );
};

export default SearchBar;
