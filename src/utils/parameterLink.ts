// A link that opens the cheat sheet filtered to one parameter: "https://…/?q=parameter:tna".
// The search reads ?q= (see views/home.tsx), and "parameter:" matches the name with its exact case,
// so "cookie" and "Cookie" each get a link of their own. The colon stays readable, like in the
// URLs the search writes itself.
export const parameterLink = (parameter: string, origin: string = window.location.origin): string =>
    `${origin}/?q=parameter:${encodeURIComponent(parameter)}`;
