import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import CopyLinkButton from './copyLinkButton';
import * as clipboardUtil from '../utils/copyTextToClipboard';

jest.mock('../utils/copyTextToClipboard');

const copyMock = clipboardUtil.copyTextToClipboard as jest.Mock;

describe('CopyLinkButton', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        jest.clearAllMocks();
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    test('copies a link to the parameter and says so for 2 seconds', async () => {
        copyMock.mockResolvedValue(undefined);
        render(<CopyLinkButton parameter="tna" />);

        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
        });

        expect(copyMock).toHaveBeenCalledWith(`${window.location.origin}/?q=parameter:tna`);
        expect(screen.getByRole('button')).toHaveTextContent('Link copied');

        act(() => {
            jest.advanceTimersByTime(2000);
        });
        expect(screen.getByRole('button')).toHaveTextContent('Copy link');
    });

    test('says when copying failed', async () => {
        copyMock.mockRejectedValue(new Error('denied'));
        render(<CopyLinkButton parameter="tna" />);

        await act(async () => {
            fireEvent.click(screen.getByRole('button'));
        });

        expect(screen.getByRole('button')).toHaveTextContent("Couldn't copy link");
    });

    test('a second click restarts the 2 seconds', async () => {
        copyMock.mockResolvedValue(undefined);
        render(<CopyLinkButton parameter="tna" />);
        const button = screen.getByRole('button');

        await act(async () => {
            fireEvent.click(button);
        });
        act(() => {
            jest.advanceTimersByTime(1500);
        });
        await act(async () => {
            fireEvent.click(button);
        });
        act(() => {
            jest.advanceTimersByTime(1500);
        });
        expect(button).toHaveTextContent('Link copied');
    });
});
