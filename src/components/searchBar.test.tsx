import React, { useState } from 'react';
import { render, screen, act, fireEvent, createEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SearchBar, { operatorFor } from './searchBar';

// The field only focuses itself on wide screens.
const mockMatchMedia = (matches: boolean) => {
    window.matchMedia = jest.fn().mockReturnValue({ matches }) as any;
};

const picks: [string, boolean | undefined][] = [];

const Harness = () => {
    const [value, setValue] = useState('');
    return <>
        <SearchBar value={value} onChange={(text, immediate) => { picks.push([text, immediate]); setValue(text); }} onClear={() => setValue('')} />
        <button type="button">Next</button>
    </>;
};

const setup = () => {
    const user = userEvent.setup();
    render(<Harness />);
    return { user, input: screen.getByRole('combobox', { name: 'Search parameters' }) as HTMLInputElement };
};

const panel = () => screen.queryByText('Search tips');

describe('SearchBar', () => {
    beforeEach(() => {
        mockMatchMedia(true);
        picks.length = 0;
    });

    test('does not open the tips on the automatic focus at load', () => {
        const { input } = setup();
        expect(input).toHaveFocus();
        expect(panel()).not.toBeInTheDocument();
        expect(input).toHaveAttribute('aria-expanded', 'false');
        expect(input).toHaveAccessibleDescription('Use parameter: or column: for an exact match, for example parameter:url. Matching names are suggested as you type.');
    });

    test('opens the tips on click', async () => {
        const { user, input } = setup();
        await user.click(input);
        expect(panel()).toBeInTheDocument();
        expect(input).toHaveAttribute('aria-expanded', 'true');
        expect(input).toHaveAttribute('aria-controls', screen.getByRole('listbox').id);
    });

    test('does not reopen the tips when the field gets focus again, e.g. returning to the tab', async () => {
        const { user, input } = setup();
        await user.click(input);
        act(() => input.blur());
        expect(panel()).not.toBeInTheDocument();
        act(() => input.focus());
        expect(input).toHaveFocus();
        expect(panel()).not.toBeInTheDocument();
    });

    test('"/" focuses the field and opens the tips', async () => {
        const { user, input } = setup();
        act(() => input.blur());
        await user.keyboard('/');
        expect(input).toHaveFocus();
        expect(input.value).toBe('');
        expect(panel()).toBeInTheDocument();
    });

    test('Tab after a real parameter like "co" moves focus and keeps the search', async () => {
        const { user, input } = setup();
        await user.type(input, 'co');
        await user.tab();
        expect(input.value).toBe('co');
        expect(input).not.toHaveFocus();
    });

    test('Tab after "par" completes to "parameter:"', async () => {
        const { user, input } = setup();
        await user.type(input, 'par');
        expect(screen.getByRole('listbox', { name: 'Search options' })).toBeInTheDocument();
        await user.tab();
        expect(input.value).toBe('parameter:');
        expect(input).toHaveFocus();
    });

    test('the start of an operator suggests it next to a plain text search, and a tap completes it', async () => {
        const { user, input } = setup();
        await user.type(input, 'param');
        expect(panel()).not.toBeInTheDocument();
        const options = screen.getAllByRole('option');
        expect(options.map(option => option.querySelector('code')!.textContent)).toEqual(['parameter:', 'param']);
        expect(options[1]).toHaveTextContent('Search all text · 1 parameter');
        expect(options[0].querySelector('mark')).toHaveTextContent('param');
        fireEvent.touchStart(options[0], { touches: [{ clientX: 10, clientY: 10 }] });
        expect(fireEvent.touchEnd(options[0])).toBe(false);
        expect(input.value).toBe('parameter:');
        expect(picks[picks.length - 1]).toEqual(['parameter:', false]);
        // The parameter names are suggested next.
        expect(screen.getByRole('listbox', { name: 'Matching parameters' })).toBeInTheDocument();
    });

    test('"column" suggests "column:", and pressing it completes it', async () => {
        const { user, input } = setup();
        await user.type(input, 'column');
        const options = screen.getAllByRole('option');
        expect(options.map(option => option.querySelector('code')!.textContent)).toEqual(['column:']);
        await user.pointer({ keys: '[MouseLeft>]', target: options[0] });
        expect(input.value).toBe('column:');
        expect(input).toHaveFocus();
        expect(screen.getByRole('listbox', { name: 'Matching columns' })).toBeInTheDocument();
    });

    test('Enter with no row highlighted keeps the text as a plain search and closes the panel', async () => {
        const { user, input } = setup();
        await user.type(input, 'param');
        await user.keyboard('{Enter}');
        expect(input.value).toBe('param');
        expect(picks[picks.length - 1]).toEqual(['param', true]);
        expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    });

    test('the plain text row can be picked with the arrow keys', async () => {
        const { user, input } = setup();
        await user.type(input, 'col');
        await user.keyboard('{ArrowDown}{ArrowDown}');
        const [, text] = screen.getAllByRole('option');
        expect(input).toHaveAttribute('aria-activedescendant', text.id);
        expect(text).toHaveAttribute('aria-selected', 'true');
        await user.keyboard('{Enter}');
        expect(input.value).toBe('col');
        expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    });

    test('Enter completes the operator when the text itself finds nothing', async () => {
        const { user, input } = setup();
        await user.type(input, 'column');
        expect(screen.getByRole('listbox', { name: 'Search operators' })).toBeInTheDocument();
        await user.keyboard('{Enter}');
        expect(input.value).toBe('column:');
        expect(screen.getByRole('listbox', { name: 'Matching columns' })).toBeInTheDocument();
    });

    test('pressing or tapping the plain text row searches for the text', async () => {
        const { user, input } = setup();
        await user.type(input, 'par');
        expect(screen.getAllByRole('option')[1]).toHaveTextContent('Search all text · 7 parameters');
        await user.pointer({ keys: '[MouseLeft>]', target: screen.getAllByRole('option')[1] });
        expect(picks[picks.length - 1]).toEqual(['par', true]);
        expect(screen.queryByRole('listbox')).not.toBeInTheDocument();

        await user.clear(input);
        await user.type(input, 'col');
        const [, text] = screen.getAllByRole('option');
        fireEvent.touchStart(text, { touches: [{ clientX: 10, clientY: 10 }] });
        fireEvent.touchEnd(text);
        expect(picks[picks.length - 1]).toEqual(['col', true]);
        expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    });

    test('the Tab badge and footer follow the highlighted row', async () => {
        const { user, input } = setup();
        await user.type(input, 'par');
        await user.keyboard('{ArrowDown}{ArrowDown}');
        const [operator, text] = screen.getAllByRole('option');
        expect(text).toHaveTextContent('Tab');
        expect(operator).not.toHaveTextContent('Tab');
        expect(screen.getByText(/searches all text/)).toHaveTextContent('Tab or Enter searches all text');
        await user.tab();
        expect(input.value).toBe('par');
        expect(input).toHaveFocus();
    });

    test('the empty field still offers both operators', async () => {
        const { user, input } = setup();
        await user.click(input);
        expect(panel()).toBeInTheDocument();
        expect(screen.getAllByRole('option').map(option => option.querySelector('code')!.textContent)).toEqual(['parameter:url', 'column:page_url']);
    });

    test('Escape with text clears it and closes the suggestions at once', async () => {
        const { user, input } = setup();
        await user.type(input, 'par');
        expect(screen.getByRole('listbox')).toBeInTheDocument();
        await user.keyboard('{Escape}');
        expect(input.value).toBe('');
        expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
        expect(input).toHaveFocus();
    });

    test('Escape without text closes the tips', async () => {
        const { user, input } = setup();
        await user.click(input);
        await user.keyboard('{Escape}');
        expect(panel()).not.toBeInTheDocument();
    });

    test('ArrowDown highlights an operator and Enter inserts it, focus stays in the field', async () => {
        const { user, input } = setup();
        await user.click(input);
        await user.keyboard('{ArrowDown}');
        const [parameter, column] = screen.getAllByRole('option');
        expect(input).toHaveAttribute('aria-activedescendant', parameter.id);
        expect(parameter).toHaveAttribute('aria-selected', 'true');
        await user.keyboard('{ArrowDown}');
        expect(input).toHaveAttribute('aria-activedescendant', column.id);
        await user.keyboard('{ArrowDown}');
        expect(input).toHaveAttribute('aria-activedescendant', parameter.id);
        await user.keyboard('{ArrowUp}');
        expect(input).toHaveAttribute('aria-activedescendant', column.id);
        await user.keyboard('{Enter}');
        expect(input.value).toBe('column:');
        expect(input).toHaveFocus();
        expect(input).not.toHaveAttribute('aria-activedescendant');
    });

    test('ArrowDown opens the closed tips', async () => {
        const { user, input } = setup();
        await user.keyboard('{ArrowDown}');
        expect(panel()).toBeInTheDocument();
        expect(input).toHaveAttribute('aria-activedescendant', screen.getAllByRole('option')[0].id);
    });

    test('pressing on an operator row inserts it', async () => {
        const { user, input } = setup();
        await user.click(input);
        await user.pointer({ keys: '[MouseLeft>]', target: screen.getAllByRole('option')[0] });
        expect(input.value).toBe('parameter:');
        expect(input).toHaveFocus();
    });

    test('picking the parameter: operator lists every parameter name', async () => {
        const { user, input } = setup();
        await user.click(input);
        await user.keyboard('{ArrowDown}{Enter}');
        expect(input.value).toBe('parameter:');
        expect(screen.getByRole('listbox', { name: 'Matching parameters' })).toBeInTheDocument();
        expect(screen.getAllByRole('option').length).toBeGreaterThan(50);
    });

    test('suggests the parameters starting with the typed text, with their title', async () => {
        const { user, input } = setup();
        await user.type(input, 'parameter:tr_');
        const options = screen.getAllByRole('option');
        expect(options[0]).toHaveTextContent('tr_id');
        expect(options[0]).toHaveTextContent('Order ID');
        expect(options.every(option => option.textContent!.includes('tr_'))).toBe(true);
    });

    test('suggests a later word of a column name, but no later part of a parameter code', async () => {
        const { user, input } = setup();
        await user.type(input, 'parameter:co');
        expect(screen.getAllByRole('option').map(option => option.textContent)).not.toEqual(expect.arrayContaining([expect.stringContaining('tr_co')]));
        await user.clear(input);
        await user.type(input, 'column:id');
        expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual(expect.arrayContaining([
            expect.stringContaining('event_id'),
            expect.stringContaining('domain_userid'),
        ]));
    });

    test('Tab completes the first suggestion and shows its result at once', async () => {
        const { user, input } = setup();
        await user.type(input, 'parameter:dt');
        await user.tab();
        expect(input.value).toBe('parameter:dtm');
        expect(input).toHaveFocus();
        expect(picks[picks.length - 1]).toEqual(['parameter:dtm', true]);
        expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    });

    test('Tab after a whole parameter name moves focus instead of changing it', async () => {
        const { user, input } = setup();
        await user.type(input, 'parameter:e');
        expect(screen.getByRole('listbox')).toBeInTheDocument();
        await user.tab();
        expect(input.value).toBe('parameter:e');
        expect(input).not.toHaveFocus();
    });

    test('arrow keys and Enter pick a suggested column', async () => {
        const { user, input } = setup();
        await user.type(input, 'column:page_ur');
        await user.keyboard('{ArrowDown}');
        const [first] = screen.getAllByRole('option');
        expect(input).toHaveAttribute('aria-activedescendant', first.id);
        await user.keyboard('{Enter}');
        expect(input.value).toBe('column:page_url');
        expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    });

    test('a column template inserts only its fixed start and keeps the search open for typing', async () => {
        const { user, input } = setup();
        await user.type(input, 'column:contexts');
        const template = screen.getAllByRole('option').find(option => option.textContent!.startsWith('contexts_<vendor>'))!;
        await user.pointer({ keys: '[MouseLeft>]', target: template });
        expect(input.value).toBe('column:contexts_');
        expect(picks[picks.length - 1]).toEqual(['column:contexts_', false]);
        expect(input).toHaveFocus();
    });

    test('the template stays suggested while the rest of the column name is typed, and Tab then moves on', async () => {
        const { user, input } = setup();
        await user.type(input, 'column:contexts_com_acme');
        const [template] = screen.getAllByRole('option');
        expect(template).toHaveTextContent('contexts_<vendor>_<name>_<major>');
        await user.tab();
        expect(input.value).toBe('column:contexts_com_acme');
        expect(input).not.toHaveFocus();
    });

    test('the template goes once the column name fills it, so the panel closes over the results', async () => {
        const { user, input } = setup();
        await user.type(input, 'column:contexts_com_acme_cart_1');
        expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    });

    test('a long press, a touch that stops the scrolling list or a cancelled touch picks nothing', async () => {
        const { user, input } = setup();
        await user.type(input, 'parameter:tr_');
        const list = screen.getByRole('listbox');
        const [first] = screen.getAllByRole('option');
        // Each event carries the time it happened, as a browser's would.
        const at = (time: number, event: Event) => {
            Object.defineProperty(event, 'timeStamp', { value: time });
            return fireEvent(event.type === 'scroll' ? list : first, event);
        };
        const start = (time: number) => at(time, createEvent.touchStart(first, { touches: [{ clientX: 10, clientY: 10 }] }));
        const end = (time: number) => at(time, createEvent.touchEnd(first));

        // Held for 600 ms: a long press, e.g. to read the title.
        start(10_000);
        end(10_600);
        expect(input.value).toBe('parameter:tr_');

        // The list was still scrolling when the finger came down: the touch only stops it.
        at(20_000, createEvent.scroll(list));
        start(20_050);
        end(20_150);
        expect(input.value).toBe('parameter:tr_');

        // The list scrolled under the finger without a touchmove reaching the row.
        start(30_000);
        Object.defineProperty(list, 'scrollTop', { value: 40, configurable: true });
        end(30_100);
        expect(input.value).toBe('parameter:tr_');
        Object.defineProperty(list, 'scrollTop', { value: 0, configurable: true });

        start(40_000);
        fireEvent.touchCancel(first);
        end(40_100);
        expect(input.value).toBe('parameter:tr_');

        // A short tap on the list at rest picks, however long the page took to handle it:
        // only the events' own times count, not when their handlers ran.
        const clock = jest.spyOn(performance, 'now').mockReturnValue(50_000);
        start(50_000);
        clock.mockReturnValue(51_000);
        expect(end(50_100)).toBe(false);
        expect(input.value).toBe('parameter:tr_id');
        clock.mockRestore();
    });

    test('a tap picks a suggestion when the finger lifts, a swipe scrolls instead', async () => {
        const { user, input } = setup();
        await user.type(input, 'parameter:dt');
        const [dtm] = screen.getAllByRole('option');
        fireEvent.touchStart(dtm, { touches: [{ clientX: 10, clientY: 10 }] });
        fireEvent.touchMove(dtm, { touches: [{ clientX: 10, clientY: 40 }] });
        fireEvent.touchEnd(dtm);
        expect(input.value).toBe('parameter:dt');
        fireEvent.touchStart(dtm, { touches: [{ clientX: 10, clientY: 10 }] });
        expect(input.value).toBe('parameter:dt');
        // Cancelled, so the browser fires no click on whatever is under the closing panel.
        expect(fireEvent.touchEnd(dtm)).toBe(false);
        expect(input.value).toBe('parameter:dtm');
    });

    test('Escape first closes the suggestions, then clears the search', async () => {
        const { user, input } = setup();
        await user.type(input, 'parameter:tr_');
        await user.keyboard('{Escape}');
        expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
        expect(input.value).toBe('parameter:tr_');
        await user.keyboard('{Escape}');
        expect(input.value).toBe('');
    });

    test('no panel when nothing matches the typed value', async () => {
        const { user, input } = setup();
        await user.type(input, 'parameter:zzz');
        expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
        expect(input).toHaveAttribute('aria-expanded', 'false');
    });

    test('does not focus itself on small screens', () => {
        mockMatchMedia(false);
        const { input } = setup();
        expect(input).not.toHaveFocus();
    });
});

test('operatorFor needs three letters and skips real parameter names', () => {
    expect(operatorFor('c')).toBeUndefined();
    expect(operatorFor('p')).toBeUndefined();
    expect(operatorFor('co')).toBeUndefined();
    expect(operatorFor('par')).toBe('parameter:');
    expect(operatorFor('COL')).toBe('column:');
    expect(operatorFor('parameter:')).toBeUndefined();
    expect(operatorFor('page')).toBeUndefined();
});
