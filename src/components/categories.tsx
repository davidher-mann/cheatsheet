import React from 'react';
import Masonry from 'react-masonry-css';
import Category from '../modules/models/category';
import CategoryComponent from './category';
import { SearchIcon } from './icons';

const hasMatches = (category: Category) => category.content.some(subcategory => subcategory.table.length > 0);

const Categories = ({ cheatsheet, query = '', onClearSearch }: { cheatsheet: Category[]; query?: string; onClearSearch: () => void }) => {
    const visible = cheatsheet.filter(hasMatches);

    if (visible.length === 0) {
        return (
            <div className="flex flex-col items-center px-4 py-20 text-center">
                <div className="flex items-center justify-center mb-4 text-gray-400 bg-gray-100 rounded-full size-12 dark:bg-gray-800 dark:text-gray-500">
                    <SearchIcon className="size-6" />
                </div>
                <p className="font-medium text-gray-900 dark:text-gray-100">No parameters match “{query}”</p>
                <p className="max-w-sm mt-1 text-sm text-gray-500 dark:text-gray-400">
                    Try a word like <code className="font-mono">timestamp</code>, a parameter like <code className="font-mono">url</code> or a column like <code className="font-mono">user_id</code>. Use <code className="font-mono">parameter:url</code> or <code className="font-mono">column:page_url</code> for an exact match.
                </p>
                <button
                    type="button"
                    onClick={onClearSearch}
                    className="mt-3 text-sm font-medium text-gray-600 underline underline-offset-2 decoration-gray-300 hover:text-gray-900 hover:decoration-current dark:text-gray-300 dark:decoration-gray-600 dark:hover:text-white"
                >
                    Clear search
                </button>
                <div className="w-full max-w-md p-6 mt-10 bg-white border shadow-sm rounded-2xl border-primary-200 dark:bg-primary-400/10 dark:border-primary-400/25 dark:shadow-none">
                    <p className="text-lg font-semibold text-gray-900 [text-wrap:balance] dark:text-white">
                        Stuck on something the cheat sheet doesn’t cover?
                    </p>
                    <p className="mt-1.5 text-sm leading-relaxed text-gray-600 [text-wrap:balance] dark:text-gray-300">
                        I help teams with Snowplow tracking design and pipeline setup.
                    </p>
                    <a
                        href="https://www.hermann.digital/?utm_source=snowplow-cheatsheet&utm_medium=referral&utm_content=no-results"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-4 py-2 mt-5 text-sm font-semibold text-white rounded-lg shadow-sm bg-primary hover:bg-primary-800"
                    >
                        Get in touch
                        <span aria-hidden="true">→</span>
                    </a>
                </div>
            </div>
        );
    }

    return (
        <Masonry
            breakpointCols={{
                default: 4,
                1535: 3,
                1023: 2,
                639: 1,
            }}
            className="flex w-auto -ml-4"
            columnClassName="pl-4 bg-clip-padding">
            {visible.map((category: Category) => <CategoryComponent key={category.title} category={category} query={query} />)}
        </Masonry>
    );
}

export default Categories;
