import React, { useEffect, useState } from 'react';
import classNames from 'classnames';
import { copyTextToClipboard } from '../utils/copyTextToClipboard';
import { parameterLink } from '../utils/parameterLink';
import { CheckIcon, LinkIcon, WarningIcon } from './icons';

type Status = 'idle' | 'copied' | 'failed';

const LABELS: Record<Status, string> = {
    idle: 'Copy link',
    copied: 'Link copied',
    failed: "Couldn't copy link",
};

// Copies a link that opens the cheat sheet on this one parameter. The button itself says
// "Link copied" for a moment: the row toast would cover the page for a link, which is short anyway.
const CopyLinkButton = ({ parameter }: { parameter: string }) => {
    const [status, setStatus] = useState<Status>('idle');
    const [clicks, setClicks] = useState(0);

    useEffect(() => {
        if (status === 'idle') return;
        const timer = window.setTimeout(() => setStatus('idle'), 2000);
        return () => window.clearTimeout(timer);
    }, [status, clicks]);

    async function copy() {
        setClicks(c => c + 1);
        try {
            await copyTextToClipboard(parameterLink(parameter));
            setStatus('copied');
        } catch (err) {
            setStatus('failed');
        }
    }

    const Icon = status === 'copied' ? CheckIcon : status === 'failed' ? WarningIcon : LinkIcon;

    return (
        <button
            type="button"
            onClick={copy}
            title={`Copy a link to ${parameter}`}
            className={classNames('inline-flex items-center gap-1 text-xs font-medium rounded hover:underline', {
                'text-primary-700 hover:text-primary-900 dark:text-primary-300 dark:hover:text-primary-200': status === 'idle',
                'text-emerald-700 dark:text-emerald-400': status === 'copied',
                'text-red-700 dark:text-red-400': status === 'failed',
            })}
        >
            <Icon className="size-3" />
            {/* Announced when it changes, so screen readers hear "Link copied" too. */}
            <span aria-live="polite">{LABELS[status]}</span>
        </button>
    );
};

export default CopyLinkButton;
