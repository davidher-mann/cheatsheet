import React, { useState } from 'react';
import { render, screen, act } from '@testing-library/react';
import useBus, { dispatch } from './bus';

const Counter = ({ name, type = 'test/ping', step = 1 }: { name: string; type?: string; step?: number }) => {
    const [count, setCount] = useState(0);
    useBus(type, () => setCount(count + step));
    return <p>{name}: {count}</p>;
};

describe('bus', () => {
    test('every mounted listener of the type hears a dispatch', () => {
        render(<><Counter name="a" /><Counter name="b" /></>);
        act(() => dispatch('test/ping'));
        expect(screen.getByText('a: 1')).toBeInTheDocument();
        expect(screen.getByText('b: 1')).toBeInTheDocument();
    });

    test('other types are not heard', () => {
        render(<Counter name="a" />);
        act(() => dispatch('test/other'));
        expect(screen.getByText('a: 0')).toBeInTheDocument();
    });

    test('the callback of the latest render runs', () => {
        const { rerender } = render(<Counter name="a" />);
        act(() => dispatch('test/ping'));
        // `count` is 1 in the callback now, and the step changed: a stale callback would give 1 or 2.
        rerender(<Counter name="a" step={5} />);
        act(() => dispatch('test/ping'));
        expect(screen.getByText('a: 6')).toBeInTheDocument();
    });

    test('a listener stops hearing once its component is gone', () => {
        const heard = jest.fn();
        const Listener = () => {
            useBus('test/ping', heard);
            return null;
        };
        const { unmount } = render(<Listener />);
        act(() => dispatch('test/ping'));
        unmount();
        dispatch('test/ping');
        expect(heard).toHaveBeenCalledTimes(1);
    });

    test('a dispatch nobody listens to does nothing', () => {
        expect(() => dispatch('test/nobody')).not.toThrow();
    });
});
