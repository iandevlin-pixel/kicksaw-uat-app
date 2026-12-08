import { createElement } from 'lwc';
import UatReview from 'c/uatReview';
import getQueue from '@salesforce/apex/UatReviewController.getQueue';
import getCounts from '@salesforce/apex/UatReviewController.getCounts';
import decide from '@salesforce/apex/UatReviewController.decide';
import askClient from '@salesforce/apex/UatReviewController.askClient';

jest.mock('@salesforce/apex/UatReviewController.getQueue', () => ({ default: jest.fn() }), { virtual: true });
jest.mock('@salesforce/apex/UatReviewController.getCounts', () => ({ default: jest.fn() }), { virtual: true });
jest.mock('@salesforce/apex/UatReviewController.decide', () => ({ default: jest.fn() }), { virtual: true });
jest.mock('@salesforce/apex/UatReviewController.askClient', () => ({ default: jest.fn() }), { virtual: true });

const ITEMS = [
    { id: 'a01000000000001AAA', name: 'UATI-1', type: 'Bug', severity: 'High', status: 'New', description: 'First', proposal: 'Proposed: Bug\nFix it', reasoning: 'Misses AC 2', repro: '1. Open\n2. Save', storyId: 'a02000000000001AAA', storyName: 'KEY-1 Story' },
    { id: 'a01000000000002AAA', name: 'UATI-2', type: 'Bug', severity: 'Medium', status: 'New', description: 'Second', proposal: '' },
    { id: 'a01000000000003AAA', name: 'UATI-3', type: 'Enhancement', severity: 'Low', status: 'New', description: 'Third', proposal: 'Proposed: Enhancement\nWorth doing.' }
];

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

async function mount() {
    getQueue.mockResolvedValue(ITEMS.map((i) => ({ ...i })));
    getCounts.mockResolvedValue({ review: 3, needsInfo: 1 });
    decide.mockResolvedValue();
    askClient.mockResolvedValue();
    const el = createElement('c-uat-review', { is: UatReview });
    document.body.appendChild(el);
    await flush();
    await flush();
    return el;
}
const name = (el) => el.shadowRoot.querySelector('.ur-name').textContent;
const buttons = (el) => [...el.shadowRoot.querySelectorAll('button')];
const button = (el, label) => buttons(el).find((b) => b.textContent.trim().startsWith(label));
const primary = (el) => el.shadowRoot.querySelector('.ur-primary');
const key = (el, k) => el.shadowRoot.querySelector('article').dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, composed: true }));

describe('c-uat-review', () => {
    afterEach(() => {
        while (document.body.firstChild) document.body.removeChild(document.body.firstChild);
        jest.clearAllMocks();
    });

    it('shows the first item, tab counts, the queue and the status path, and no AI brand name', async () => {
        const el = await mount();
        expect(name(el)).toBe('UATI-1');
        expect(el.shadowRoot.textContent).toContain('To Review (3)');
        expect(el.shadowRoot.textContent).toContain('Needs Info (1)');
        expect(el.shadowRoot.querySelectorAll('.ur-qbox').length).toBe(3);
        expect(el.shadowRoot.querySelectorAll('.ur-step-chev').length).toBe(6);
        expect(el.shadowRoot.querySelector('textarea[data-field="proposal"]').value).toBe('Proposed: Bug\nFix it');
        expect(el.shadowRoot.textContent.toLowerCase()).not.toContain('claude');
    });

    it('preselects the suggested decision and labels the save button by it', async () => {
        const el = await mount();
        expect(button(el, 'Bug').getAttribute('aria-pressed')).toBe('true');
        expect(primary(el).textContent).toBe('Create Jira Ticket & Go to Next Item');
    });

    it('Skip for Now and Previous Item move without saving; queue boxes jump', async () => {
        const el = await mount();
        button(el, 'Skip for Now').click();
        await flush();
        expect(name(el)).toBe('UATI-2');
        button(el, '← Previous Item').click();
        await flush();
        expect(name(el)).toBe('UATI-1');
        el.shadowRoot.querySelectorAll('.ur-qbox')[2].click();
        await flush();
        expect(name(el)).toBe('UATI-3');
        expect(decide).not.toHaveBeenCalled();
    });

    it('closing without Jira needs a Final Resolution, then saves and moves on', async () => {
        const el = await mount();
        button(el, 'Training').click();
        await flush();
        expect(primary(el).disabled).toBe(true);
        const note = el.shadowRoot.querySelector('textarea[data-field="note"]');
        note.value = 'Use the Edit button.';
        note.dispatchEvent(new CustomEvent('input'));
        await flush();
        expect(primary(el).disabled).toBe(false);
        primary(el).click();
        await flush();
        expect(decide).toHaveBeenCalledWith(expect.objectContaining({ action: 'resolve', decision: 'Training', resolution: 'Use the Edit button.' }));
        expect(name(el)).toBe('UATI-2');
    });

    it('Ask the Client needs a recommendation and size, then calls askClient', async () => {
        const el = await mount();
        el.shadowRoot.querySelectorAll('.ur-qbox')[2].click();
        await flush();
        button(el, 'Client Decision').click();
        await flush();
        expect(primary(el).disabled).toBe(true);
        button(el, 'Do Now').click();
        button(el, 'Small').click();
        await flush();
        primary(el).click();
        await flush();
        expect(askClient).toHaveBeenCalledWith(expect.objectContaining({ recommendation: 'Do Now', roughSize: 'Small', proposal: 'Proposed: Enhancement\nWorth doing.' }));
    });

    it('after the last item, saving wraps round to the first item still to review', async () => {
        const el = await mount();
        el.shadowRoot.querySelectorAll('.ur-qbox')[2].click();
        await flush();
        button(el, 'Training').click();
        await flush();
        const note = el.shadowRoot.querySelector('textarea[data-field="note"]');
        note.value = 'How to do it.';
        note.dispatchEvent(new CustomEvent('input'));
        await flush();
        primary(el).click();
        await flush();
        expect(name(el)).toBe('UATI-1');
    });

    it('keys: right and S skip, left goes back; ignored inside a text box', async () => {
        const el = await mount();
        key(el, 'ArrowRight');
        await flush();
        expect(name(el)).toBe('UATI-2');
        key(el, 'ArrowLeft');
        await flush();
        expect(name(el)).toBe('UATI-1');
        el.shadowRoot.querySelector('textarea[data-field="proposal"]').dispatchEvent(new KeyboardEvent('keydown', { key: 's', bubbles: true, composed: true }));
        await flush();
        expect(name(el)).toBe('UATI-1');
    });
});
