import React, { useState } from 'react';
import { render, screen, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SearchBar, { operatorFor } from './searchBar';

// The field only focuses itself on wide screens.
const mockMatchMedia = (matches: boolean) => {
    window.matchMedia = jest.fn().mockReturnValue({ matches }) as any;
};

const Harness = () => {
    const [value, setValue] = useState('');
    return <>
        <SearchBar value={value} onChange={setValue} onClear={() => setValue('')} />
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
    beforeEach(() => mockMatchMedia(true));

    test('does not open the tips on the automatic focus at load', () => {
        const { input } = setup();
        expect(input).toHaveFocus();
        expect(panel()).not.toBeInTheDocument();
        expect(input).toHaveAttribute('aria-expanded', 'false');
        expect(input).toHaveAccessibleDescription('Use parameter: or column: for an exact match, for example parameter:dtm.');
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
        expect(panel()).toBeInTheDocument();
        await user.tab();
        expect(input.value).toBe('parameter:');
        expect(input).toHaveFocus();
    });

    test('Escape with text clears it and closes the tips at once', async () => {
        const { user, input } = setup();
        await user.type(input, 'par');
        expect(panel()).toBeInTheDocument();
        await user.keyboard('{Escape}');
        expect(input.value).toBe('');
        expect(panel()).not.toBeInTheDocument();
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
