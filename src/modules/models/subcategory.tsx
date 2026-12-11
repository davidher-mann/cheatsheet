export default interface Subcategory {
    title: string;
    parameter: string;
    link: string;
    description: string;
    // Required by the docs: for every event, or in an event-type category for that event type.
    required?: boolean;
    table: string[][];
}
