import { useEffect, useRef } from 'react';

// A small event bus for commands that reach the whole page ("Expand all", "Collapse all"):
// the toolbar says what should happen, and every open or closed parameter listens for it,
// so no component has to hold the state of all of them.
type Listener = () => void;

const listeners = new Map<string, Set<Listener>>();

export const dispatch = (type: string) => {
    // A copy, so a listener that unsubscribes while the event is handled doesn't disturb the loop.
    Array.from(listeners.get(type) ?? []).forEach(listener => listener());
};

// Calls `callback` whenever `type` is dispatched, for as long as the component is mounted.
export const useBus = (type: string, callback: Listener) => {
    // The callback of the latest render is the one that runs, without subscribing again on every render.
    const latest = useRef(callback);
    latest.current = callback;

    useEffect(() => {
        const listener = () => latest.current();
        const subscribed = listeners.get(type) ?? new Set<Listener>();
        listeners.set(type, subscribed);
        subscribed.add(listener);
        return () => {
            subscribed.delete(listener);
            if (subscribed.size === 0 && listeners.get(type) === subscribed) listeners.delete(type);
        };
    }, [type]);
};

export default useBus;
