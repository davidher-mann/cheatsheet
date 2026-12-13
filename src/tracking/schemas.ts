export const CHEATSHEET_VERSION = '1.0.0';

export const IGLU_SCHEMAS = {
    cheatsheetSearch: 'iglu:digital.hermann/cheatsheet_search/jsonschema/1-0-0',
    parameterInteraction: 'iglu:digital.hermann/parameter_interaction/jsonschema/1-0-0',
    bulkAction: 'iglu:digital.hermann/bulk_action/jsonschema/1-0-0',
    cheatsheetContext: 'iglu:digital.hermann/cheatsheet_context/jsonschema/1-0-0',
} as const;

export interface SchemaCatalogEntry {
    uri: string;
    kind: 'self-describing-event' | 'entity-context';
    title: string;
    description: string;
    requiredFields: string[];
}

export const SCHEMA_CATALOG: SchemaCatalogEntry[] = [
    {
        uri: IGLU_SCHEMAS.cheatsheetSearch,
        kind: 'self-describing-event',
        title: 'Cheatsheet Search',
        description: 'Debounced, privacy-sanitized parameter search event capturing hit count and zero-result content gaps.',
        requiredFields: ['search_term', 'query_length', 'result_count', 'matching_categories', 'is_zero_result'],
    },
    {
        uri: IGLU_SCHEMAS.parameterInteraction,
        kind: 'self-describing-event',
        title: 'Parameter Interaction',
        description: 'Fired when expanding/collapsing a parameter card, copying a table cell, or opening official Snowplow docs.',
        requiredFields: ['action', 'category_title', 'parameter_name', 'subcategory_title'],
    },
    {
        uri: IGLU_SCHEMAS.bulkAction,
        kind: 'self-describing-event',
        title: 'Bulk Action',
        description: 'Fired on header controls such as Expand All, Collapse All, Clear Search, and navigation actions.',
        requiredFields: ['action'],
    },
    {
        uri: IGLU_SCHEMAS.cheatsheetContext,
        kind: 'entity-context',
        title: 'Cheatsheet Context (Global Entity)',
        description: 'Attached automatically to every event (pv, pp, ue) with cheatsheet version, active theme, view, and filter state.',
        requiredFields: ['cheatsheet_version', 'theme', 'view', 'active_filter_length', 'visible_parameter_count'],
    },
];

export type CheatsheetView = 'cheatsheet' | 'decode' | 'usage' | 'not_found';
export type CheatsheetTheme = 'dark' | 'light';
export type ParameterAction = 'expand' | 'collapse' | 'copy_value' | 'doc_click';
export type BulkActionType =
    | 'expand_all'
    | 'collapse_all'
    | 'clear_search'
    | 'open_usage_dashboard'
    | 'open_official_docs'
    | 'open_github';

export interface CheatsheetSearchEvent {
    search_term: string;
    query_length: number;
    result_count: number;
    matching_categories: number;
    is_zero_result: boolean;
}

export interface ParameterInteractionEvent {
    action: ParameterAction;
    category_title: string;
    parameter_name: string;
    subcategory_title: string;
    copied_field?: string | null;
}

export interface BulkActionEvent {
    action: BulkActionType;
}

export interface CheatsheetContextEntity {
    cheatsheet_version: string;
    theme: CheatsheetTheme;
    view: CheatsheetView;
    active_filter_length: number;
    visible_parameter_count: number;
}
