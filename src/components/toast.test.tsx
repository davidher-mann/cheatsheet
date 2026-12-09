import React from 'react';
import { render, screen } from '@testing-library/react';

import { Toast } from './toast';

describe('Toast component', () => {
    test('shows the success text and primary style by default', () => {
        render(<Toast text="git status" />);

        expect(screen.getByText('"git status" copied into your clipboard')).toBeTruthy();

        const alert = screen.getByRole('alert');
        expect(alert.className).toContain('bg-primary');
        expect(alert.className).not.toContain('bg-red-600');
    });

    test('wraps plain text in a failure message when isError is set', () => {
        render(<Toast text="git status" isError />);

        expect(screen.getByText('Failed to copy "git status" to clipboard')).toBeTruthy();

        const alert = screen.getByRole('alert');
        expect(alert.className).toContain('bg-red-600');
        expect(alert.className).not.toContain('bg-primary');
    });

    test('shows an error text that already starts with "Failed" as is', () => {
        render(<Toast text="Failed to read clipboard permission" isError />);

        expect(screen.getByText('Failed to read clipboard permission')).toBeTruthy();
        expect(screen.queryByText(/Failed to copy/)).toBeNull();
    });

    test('renders with role="alert"', () => {
        render(<Toast text="anything" />);

        expect(screen.getByRole('alert')).toBeTruthy();
    });
});
