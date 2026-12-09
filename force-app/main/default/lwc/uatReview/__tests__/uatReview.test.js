import { createElement } from 'lwc';
import UatReview from 'c/uatReview';
import getQueue from '@salesforce/apex/UatReviewController.getQueue';
import saveDecision from '@salesforce/apex/UatReviewController.saveDecision';

jest.mock('@salesforce/apex/UatReviewController.getQueue', () => ({ default: jest.fn() }), { virtual: true });
jest.mock('@salesforce/apex/UatReviewController.saveDecision', () => ({ default: jest.fn() }), { virtual: true });

const ITEMS = [
    { id: 'a01000000000001AAA', name: 'UAT-1', type: 'Bug', severity: 'High', status: 'New', description: 'First', proposal: 'Proposed: Needs Info\n- Which page?', repro: '1. Open', storyId: 'a02000000000001AAA', storyName: 'KEY-1 Story' },
    { id: 'a01000000000002AAA', name: 'UAT-2', type: 'Bug', severity: 'Medium', status: 'New', description: 'Second', proposal: 'Proposed: Training' },
    { id: 'a01000000000003AAA', name: 'UAT-3', type: 'Enhancement', severity: 'Low', status: 'New', description: 'Third', proposal: '' }
];
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
async function mount() {
    getQueue.mockResolvedValue(ITEMS.map((i) => ({ ...i })));
    saveDecision.mockResolvedValue();
    const el = createElement('c-uat-review', { is: UatReview });
    document.body.appendChild(el);
    await flush();
    await flush();
    return el;
}
const $ = (el, s) => el.shadowRoot.querySelector(s);
const name = (el) => $(el, '.ur-name').textContent;
const chev = (el, label) => [...el.shadowRoot.querySelectorAll('.ur-chev')].find((b) => b.dataset.value === label);
const type = async (el, sel, value) => { const t = $(el, sel); t.value = value; t.dispatchEvent(new CustomEvent('input')); await flush(); };

describe('c-uat-review', () => {
    afterEach(() => {
        while (document.body.firstChild) document.body.removeChild(document.body.firstChild);
        jest.clearAllMocks();
    });

    it('shows the item, the queue and the status path with triage\'s pick marked Suggested, and no AI brand name', async () => {
        const el = await mount();
        expect(name(el)).toBe('UAT-1');
        expect(el.shadowRoot.querySelectorAll('.ur-qbox').length).toBe(3);
        expect(chev(el, 'Needs More Info').getAttribute('aria-checked')).toBe('true');
        expect(chev(el, 'Needs More Info').textContent).toContain('Suggested');
        expect(el.shadowRoot.textContent.toLowerCase()).not.toContain('claude');
    });

    it('Needs More Info needs a question in Kicksaw Notes, then saves and moves on', async () => {
        const el = await mount();
        expect($(el, '.ur-primary').disabled).toBe(true);
        await type(el, 'textarea[data-field="notes"]', 'Which page were you on?');
        expect($(el, '.ur-primary').disabled).toBe(false);
        $(el, '.ur-primary').click();
        await flush();
        expect(saveDecision).toHaveBeenCalledWith(expect.objectContaining({ status: 'Needs More Info', notes: 'Which page were you on?', needsJira: false }));
        expect(name(el)).toBe('UAT-2');
    });

    it('Resolved asks for the Final Resolution', async () => {
        const el = await mount();
        el.shadowRoot.querySelectorAll('.ur-qbox')[1].click();
        await flush();
        expect(chev(el, 'Resolved').getAttribute('aria-checked')).toBe('true');
        expect($(el, '.ur-primary').disabled).toBe(true);
        await type(el, 'textarea[data-field="finalResolution"]', 'Resolved on December 8.');
        expect($(el, '.ur-primary').disabled).toBe(false);
    });

    it('Needs Jira Ticket needs Type Bug or Enhancement, whatever the status', async () => {
        const el = await mount();
        chev(el, 'In Progress').click();
        const cb = $(el, '.ur-check input');
        cb.checked = true;
        cb.dispatchEvent(new CustomEvent('change'));
        await flush();
        expect($(el, '.ur-primary').disabled).toBe(false);
        const sel = $(el, 'select[id^="ur-type"]');
        sel.value = 'Training';
        sel.dispatchEvent(new CustomEvent('change'));
        await flush();
        expect($(el, '.ur-primary').disabled).toBe(true);
    });

    it('only buttons move between items: the mouse wheel and keys never change or save the item', async () => {
        const el = await mount();
        el.shadowRoot.querySelectorAll('.ur-qbox')[1].click();
        await flush();
        expect(name(el)).toBe('UAT-2');
        const spots = ['.ur-head', '.ur-queue', '.ur-panel-head', '.ur-panel'].map((s) => $(el, s)).filter(Boolean);
        expect(spots.length).toBeGreaterThan(2);
        for (const spot of spots) {
            for (const deltaY of [-120, 120]) {
                const wheel = new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true, composed: true });
                spot.dispatchEvent(wheel);
                expect(wheel.defaultPrevented).toBe(false); // the page still scrolls
            }
            for (const key of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'j', 'k', 'n', 'p', 's', 'Enter', 'Escape']) {
                spot.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, composed: true }));
            }
            await flush();
        }
        expect(name(el)).toBe('UAT-2');
        expect(saveDecision).not.toHaveBeenCalled();
    });

    it('Skip for Now and Previous Item move without saving', async () => {
        const el = await mount();
        [...el.shadowRoot.querySelectorAll('.ur-navbtn')][1].click();
        await flush();
        expect(name(el)).toBe('UAT-2');
        [...el.shadowRoot.querySelectorAll('.ur-navbtn')][0].click();
        await flush();
        expect(name(el)).toBe('UAT-1');
        expect(saveDecision).not.toHaveBeenCalled();
    });
});
