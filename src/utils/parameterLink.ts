// A link that opens the cheat sheet filtered to one parameter: "https://…/?q=parameter:tna".
// The search reads ?q= (see views/home.tsx), and "parameter:" matches the name with its exact case,
// so "cookie" and "Cookie" each get a link of their own. The colon stays readable, like in the
// URLs the search writes itself.
export const parameterLink = (parameter: string, origin: string = window.location.origin): string =>
    `${origin}/?q=parameter:${encodeURIComponent(parameter)}`;

export const readSearchParam = (search: string): string =>
    (new URLSearchParams(search).get('q') ?? '').trim();

// URLSearchParams would write "column:page_url" as "column%3Apage_url"; a colon is valid in a query
// string, so keep it readable.
export const withSearchParam = (search: string, query: string): string => {
    const params = new URLSearchParams(search);
    if (query) params.set('q', query);
    else params.delete('q');
    const encoded = params.toString().replace(/%3A/gi, ':');
    return encoded ? `?${encoded}` : '';
};
