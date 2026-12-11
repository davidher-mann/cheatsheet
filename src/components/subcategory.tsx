import React, { useState, useEffect } from 'react';
import classNames from "classnames";
import SubcategoryModel from '../modules/models/subcategory';
import InfoTable from './infoTable';
import Highlight from './highlight';
import { isActiveSearch, matchingColumnName, parseQuery } from '../utils/filterCheatsheet';
import { ChevronRightIcon, ExternalLinkIcon } from './icons';
import useBus from 'use-bus';

const Subcategory = ({ subcategory, query = '' }: { subcategory: SubcategoryModel; query?: string }) => {
    const [isVisible, setIsVisible] = useState(false);
    const panelId = `panel-${subcategory.parameter}-${subcategory.title}`.replace(/[^\w-]/g, '-');
    // "parameter:dtm" marks only the parameter badge and "column:page_url" only the column name;
    // free text is marked wherever it appears.
    const search = parseQuery(query);
    const parameterHighlight = search.operator === 'parameter' ? search.value : search.text;
    const rowHighlights: Record<string, string> = {};
    if (search.operator === 'column') {
        for (const [label, cell] of subcategory.table) {
            const name = label === 'column_name:' ? matchingColumnName(cell, search.value) : undefined;
            if (name) rowHighlights[label] = name;
        }
    }

    useBus('ui/expand', () => setIsVisible(true));
    useBus('ui/collapse', () => setIsVisible(false));

    // Search results open up so the matching rows are visible right away; clearing the search,
    // or a bare "parameter:" that filters nothing yet, returns to the collapsed overview.
    useEffect(() => {
        setIsVisible(isActiveSearch(query));
    }, [query]);

    return (
        <div>
            <h3>
                <button
                    type="button"
                    onClick={() => setIsVisible(!isVisible)}
                    aria-expanded={isVisible}
                    aria-controls={panelId}
                    className="flex items-center w-full gap-2 px-4 py-2.5 text-left transition-colors group hover:bg-gray-50 dark:hover:bg-gray-800/50 focus-visible:ring-inset focus-visible:ring-offset-0"
                >
                    <ChevronRightIcon className={classNames('size-3.5 shrink-0 text-gray-400 transition-transform duration-200 group-hover:text-gray-600 dark:group-hover:text-gray-300', {
                        'rotate-90': isVisible,
                    })} />
                    <span className="flex-1 text-sm text-gray-700 dark:text-gray-300">
                        <Highlight text={subcategory.title} query={search.text} />
                        {subcategory.required && <>
                            <span aria-hidden="true" title="Required" className="ml-0.5 font-semibold text-primary-600 dark:text-primary-300">*</span>
                            <span className="sr-only"> (required)</span>
                        </>}
                    </span>
                    <code className="px-1.5 py-0.5 font-mono text-xs font-medium rounded-md text-primary-700 bg-primary-50 ring-1 ring-inset ring-primary-600/15 dark:text-primary-200 dark:bg-primary-400/10 dark:ring-primary-300/20">
                        <Highlight text={subcategory.parameter} query={parameterHighlight} />
                    </code>
                </button>
            </h3>
            <div id={panelId} hidden={!isVisible} className="px-4 pt-1 pb-4">
                <p className="mb-3 text-sm leading-relaxed text-gray-600 dark:text-gray-400">
                    <Highlight text={subcategory.description} query={search.text} />
                </p>
                <InfoTable table={subcategory.table} query={search.text} rowHighlights={rowHighlights} />
                <a
                    href={subcategory.link}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 mt-2.5 text-xs font-medium rounded text-primary-700 hover:text-primary-900 hover:underline dark:text-primary-300 dark:hover:text-primary-200"
                >
                    Snowplow docs
                    <ExternalLinkIcon className="size-3" />
                </a>
            </div>
        </div>
    );
}

export default Subcategory;
