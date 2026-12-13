import React from 'react';
import { Link, NavLink } from 'react-router-dom';
import { ReactComponent as Logo } from '../images/logo.svg';
import SearchBar from './searchBar';
import { ExternalLinkIcon, GitHubIcon, MoonIcon, SunIcon } from './icons';
import { trackBulkAction } from '../tracking/snowplow';
import { Theme } from '../utils/theme';

type Props = {
    search: string;
    onSearch: (text: string, immediate?: boolean) => void;
    onClearSearch: () => void;
    onHomeClick?: () => void;
    onSearchPanelOpenChange?: (open: boolean) => void;
    autoFocusSearch?: boolean;
    theme: Theme;
    onToggleTheme: () => void;
};

const iconButton = "inline-flex items-center justify-center rounded-lg size-9 text-gray-500 hover:text-gray-900 hover:bg-gray-100 dark:text-gray-400 dark:hover:text-white dark:hover:bg-gray-800 transition-colors";

const Header = ({ search, onSearch, onClearSearch, onHomeClick, onSearchPanelOpenChange, autoFocusSearch, theme, onToggleTheme }: Props) => (
    <header className="sticky top-0 z-40 border-b border-gray-200 bg-white/85 backdrop-blur dark:bg-gray-950/85 dark:border-gray-800">
        <div className="grid items-center max-w-screen-2xl grid-cols-[1fr_auto] gap-x-2 sm:gap-x-4 gap-y-3 px-4 py-3 mx-auto sm:px-6 lg:grid-cols-[1fr_minmax(0,24rem)_1fr] xl:grid-cols-[1fr_minmax(0,28rem)_1fr]">
            {/* Our own title leads; Snowplow's logo only says who the cheat sheet is for. */}
            <div className="flex items-center min-w-0 gap-3 justify-self-start">
                <Link to="/" onClick={onHomeClick} className="flex flex-col min-w-0 gap-1.5 rounded-md" aria-label="Tracker Protocol cheat sheet for Snowplow, home">
                    <span className="text-sm font-semibold leading-none tracking-tight text-gray-900 truncate dark:text-white">
                        Tracker Protocol Cheat Sheet
                    </span>
                    <span className="flex items-center gap-1.5 text-xs leading-none text-gray-500 dark:text-gray-400">
                        for
                        <Logo className="w-auto h-5 text-gray-600 shrink-0 dark:text-gray-300" aria-hidden="true" />
                    </span>
                </Link>
                {/* The credit needs room next to five links: from md, and not between lg and xl, where the search sits in the same row. */}
                <span className="hidden h-8 border-l border-gray-200 md:block lg:hidden xl:block dark:border-gray-800" aria-hidden="true" />
                <a
                    href="https://www.hermann.digital/?utm_source=snowplow-cheatsheet&utm_medium=referral&utm_content=header"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hidden text-xs leading-tight text-gray-500 rounded md:block lg:hidden xl:block hover:text-gray-900 dark:text-gray-400 dark:hover:text-white whitespace-nowrap"
                >
                    Made by<br />
                    <span className="font-medium text-gray-700 dark:text-gray-200">David Hermann</span>
                </a>
            </div>

            <div className="col-span-2 row-start-2 lg:col-span-1 lg:row-start-1 lg:col-start-2">
                <SearchBar value={search} onChange={onSearch} onClear={onClearSearch} onPanelOpenChange={onSearchPanelOpenChange} autoFocus={autoFocusSearch} />
            </div>

            <nav className="flex items-center gap-1 justify-self-end whitespace-nowrap" aria-label="Links">
                {/* NavLink marks itself aria-current="page" on /decode. */}
                <NavLink
                    to="/decode"
                    exact
                    title="Decode a tracker request"
                    className="inline-flex items-center h-9 px-2.5 sm:px-3 text-sm font-medium whitespace-nowrap text-gray-600 rounded-lg hover:text-gray-900 hover:bg-gray-100 dark:text-gray-300 dark:hover:text-white dark:hover:bg-gray-800 transition-colors"
                    activeClassName="!text-gray-900 bg-gray-100 dark:!text-white dark:bg-gray-800"
                >
                    Decode
                </NavLink>
                <Link
                    to="/usage"
                    onClick={() => trackBulkAction('open_usage_dashboard')}
                    title="How this page is used, measured with Snowplow tracking"
                    className="items-center hidden h-9 px-3 text-sm font-medium text-gray-600 rounded-lg sm:inline-flex hover:text-gray-900 hover:bg-gray-100 dark:text-gray-300 dark:hover:text-white dark:hover:bg-gray-800 transition-colors"
                >
                    Usage
                </Link>
                <a
                    href="https://docs.snowplow.io/docs/fundamentals/canonical-event/"
                    target="_blank"
                    rel="noopener noreferrer"
                    title="Official Snowplow canonical event documentation"
                    onClick={() => trackBulkAction('open_official_docs')}
                    className="items-center hidden h-9 gap-1.5 px-3 mr-1 text-sm font-medium whitespace-nowrap text-gray-600 rounded-lg sm:inline-flex lg:hidden xl:inline-flex hover:text-gray-900 hover:bg-gray-100 dark:text-gray-300 dark:hover:text-white dark:hover:bg-gray-800 transition-colors"
                >
                    Official docs
                    <ExternalLinkIcon className="size-3.5" />
                </a>
                <a
                    href="https://github.com/davidher-mann/cheatsheet"
                    target="_blank"
                    rel="noopener noreferrer"
                    title="Source code on GitHub"
                    aria-label="Source code on GitHub"
                    onClick={() => trackBulkAction('open_github')}
                    className={iconButton}
                >
                    <GitHubIcon className="size-5" />
                </a>
                <button
                    type="button"
                    onClick={onToggleTheme}
                    title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
                    aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
                    className={iconButton}
                >
                    {theme === 'dark' ? <SunIcon className="size-5" /> : <MoonIcon className="size-5" />}
                </button>
            </nav>
        </div>
    </header>
);

export default Header;
