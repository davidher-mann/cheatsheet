import React, { useState, useEffect } from 'react';
import classNames from "classnames";
import SubcategoryModel from '../modules/models/subcategory';
import InfoTable from './infoTable';
import Highlight from './highlight';
import CopyLinkButton from './copyLinkButton';
import { isActiveSearch, matchingColumnName, parseQuery } from '../utils/filterCheatsheet';
import { ChevronRightIcon, ExternalLinkIcon } from './icons';
import useBus from '../utils/bus';
import { trackParameterInteraction } from '../tracking/snowplow';
import { ParameterAction } from '../tracking/schemas';

type Props = {
    // Title of the category the parameter belongs to; only the usage tracking needs it.
    categoryTitle: string;
    subcategory: SubcategoryModel;
    query?: string;
};

const Subcategory = ({ categoryTitle, subcategory, query = '' }: Props) => {
    const [isVisible, setIsVisible] = useState(false);
    // Only a parameter the user opened by hand gets the outline; "expand all"
    // and search open many at once, where outlines would stack up.
    const [openedByUser, setOpenedByUser] = useState(false);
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

    // Only what the visitor does by hand is tracked: "expand all" and a search open parameters too,
    // but those are tracked as a bulk action and a search.
    const track = (action: ParameterAction, copiedField?: string) => trackParameterInteraction({
        action,
        category_title: categoryTitle,
        parameter_name: subcategory.parameter,
        subcategory_title: subcategory.title,
        copied_field: copiedField,
    });

    const toggle = () => {
        const nextVisible = !isVisible;
        setIsVisible(nextVisible);
        setOpenedByUser(nextVisible);
        track(nextVisible ? 'expand' : 'collapse');
    };

    useBus('ui/expand', () => { setIsVisible(true); setOpenedByUser(false); });
    useBus('ui/collapse', () => { setIsVisible(false); setOpenedByUser(false); });

    // Search results open up so the matching rows are visible right away; clearing the search,
    // or a bare "parameter:" that filters nothing yet, returns to the collapsed overview.
    useEffect(() => {
        setIsVisible(isActiveSearch(query));
        setOpenedByUser(false);
    }, [query]);

    return (
        // A thin inset teal ring marks the open parameter; inset so it doesn't shift the layout.
        // The last item follows the card's rounded bottom corners (12px radius minus its 1px border),
        // otherwise the card clips the ring's square corners.
        <div className={classNames('transition-shadow last:rounded-b-[11px]', {
            'ring-1 ring-inset ring-primary-500/40 dark:ring-primary-400/40': isVisible && openedByUser,
        })}>
            <h3>
                <button
                    type="button"
                    onClick={toggle}
                    aria-expanded={isVisible}
                    aria-controls={panelId}
                    // Collapsed, the last header is the card's bottom edge: round it like the card, or the card
                    // clips the corners of its focus ring.
                    className={classNames('flex items-center w-full gap-2 px-4 py-2 text-left transition-colors group hover:bg-gray-50 dark:hover:bg-gray-800/50 focus-visible:ring-inset focus-visible:ring-offset-0', {
                        '[:last-child>h3>&]:rounded-b-[11px]': !isVisible,
                    })}
                >
                    <ChevronRightIcon className={classNames('size-3.5 shrink-0 text-gray-400 transition-transform duration-200 group-hover:text-gray-600 dark:group-hover:text-gray-300', {
                        'rotate-90': isVisible,
                    })} />
                    <span className="flex-1 text-sm text-gray-700 dark:text-gray-300">
                        <Highlight text={subcategory.title} query={search.text} />
                        {subcategory.required && <>
                            <span aria-hidden="true" title="Required" className="ml-0.5 font-semibold text-primary-700 dark:text-primary-300">*</span>
                            <span className="sr-only"> (required)</span>
                        </>}
                    </span>
                    <code className="px-2 py-0.5 font-mono text-sm font-semibold rounded-md text-primary-700 bg-primary-50 ring-1 ring-inset ring-primary-600/15 dark:text-primary-200 dark:bg-primary-400/10 dark:ring-primary-300/20">
                        <Highlight text={subcategory.parameter} query={parameterHighlight} />
                    </code>
                </button>
            </h3>
            <div id={panelId} hidden={!isVisible} className="px-4 pt-1 pb-4">
                <p className="mb-3 text-sm leading-relaxed text-gray-600 dark:text-gray-400">
                    <Highlight text={subcategory.description} query={search.text} />
                </p>
                <InfoTable table={subcategory.table} query={search.text} rowHighlights={rowHighlights} onCopyCell={rowLabel => track('copy_value', rowLabel)} />
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 mt-2.5">
                    <a
                        href={subcategory.link}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => track('doc_click')}
                        className="inline-flex items-center gap-1 text-xs font-medium rounded text-primary-700 hover:text-primary-900 hover:underline dark:text-primary-300 dark:hover:text-primary-200"
                    >
                        Snowplow docs
                        <ExternalLinkIcon className="size-3" />
                    </a>
                    {/* Inside the panel, so it only shows on an open parameter; on the right, apart from the docs link. */}
                    <CopyLinkButton parameter={subcategory.parameter} />
                </div>
            </div>
        </div>
    );
}

export default Subcategory;
