import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { AuthScreen } from '../components/AuthScreen';
import { CallActivityBarChart } from '../components/Charts';

describe('AirDial account and activity views', () => {
  it('labels the preview and links each login field to its label', () => {
    const html = renderToStaticMarkup(<AuthScreen onAuthenticated={() => undefined} />);
    const page = new DOMParser().parseFromString(html, 'text/html');
    expect(page.querySelector('figcaption')?.textContent).toContain('Voice call preview');
    expect(page.querySelectorAll('form input')).toHaveLength(2);
    for (const input of page.querySelectorAll<HTMLInputElement>('form input')) {
      expect(input.labels?.length).toBe(1);
    }
    expect(page.querySelector('nav [aria-pressed=true]')?.textContent).toBe('Sign in');
  });

  it('does not draw bars for an empty week', () => {
    const html = renderToStaticMarkup(<CallActivityBarChart calls={[]} />);
    expect(html).toContain('No calls in the last seven days');
  });

  it('groups calls by local calendar day across midnight', () => {
    vi.useFakeTimers();
    try {
      const today = new Date(2026, 11, 21, 23, 59);
      vi.setSystemTime(today);
      const html = renderToStaticMarkup(<CallActivityBarChart calls={[{
        callId: 'test', callerVmnId: 'a', calleeVmnId: 'b', type: 'audio',
        state: 'ended', transport: 'internet-webrtc', durationSeconds: 10,
        iceType: 'direct', initiatedAt: new Date(2026, 11, 21, 0, 1).toISOString(),
      }]} />);
      const weekday = today.toLocaleDateString(undefined, { weekday: 'short' });
      expect(html).toContain(weekday + ': 1 audio');
    } finally {
      vi.useRealTimers();
    }
  });
});
