import { LightningElement, wire } from 'lwc';
import { getRecord, getFieldValue } from 'lightning/uiRecordApi';
import STORY_NAME from '@salesforce/schema/UAT_Story__c.Name';
import STORY_URL from '@salesforce/schema/UAT_Story__c.Jira_URL__c';
import { NavigationMixin } from 'lightning/navigation';
import { ShowToastEvent } from 'lightning/platformShowToastEvent';
import getQueue from '@salesforce/apex/UatReviewController.getQueue';
import getCounts from '@salesforce/apex/UatReviewController.getCounts';
import decide from '@salesforce/apex/UatReviewController.decide';
import askClient from '@salesforce/apex/UatReviewController.askClient';

// Kicksaw UAT App v2 (layout from the UAT Review Redesign mockup, app 0.12.0). Review UAT feedback one item at a
// time: see what the tester reported and what triage proposes, then decide it in three steps (what should happen,
// the note, save). No drafts and no "mark all": the Save button saves everything on the card, finishes the item and
// opens the next one.
//
// Moving between items:
//   ← Previous Item  previous item still to review, nothing saved
//   Skip for Now (S) next item, nothing saved; the item stays in To Review
//   Queue boxes / Up Next links jump to an item (not while the card has unsaved edits)
//   Mouse wheel over the header, queue or item header: previous / next item, like Skip (Ben, Nov 13)
const DECISIONS = [
    { value: 'Bug', label: 'Bug', action: 'jira', group: 0 },
    { value: 'Enhancement', label: 'Enhancement', action: 'jira', group: 0 },
    { value: 'Training', label: 'Training', action: 'resolve', group: 1 },
    { value: 'Not a Bug', label: 'Not a Bug', action: 'resolve', group: 1 },
    { value: 'Duplicate', label: 'Duplicate', action: 'resolve', group: 1 },
    { value: "Won't Do", label: "Won't Do", action: 'resolve', group: 1 },
    { value: 'Needs Info', label: 'Needs More Info', action: 'needsInfo', group: 2 },
    { value: 'Client Decision', label: 'Client Decision', action: 'client', group: 3 }
];
const GROUPS = [
    { title: 'Send to Jira', hint: 'creates a ticket' },
    { title: 'Close Without Jira', hint: 'the tester is emailed your notes' },
    { title: 'Ask the Tester', hint: 'moves to Needs More Info' },
    { title: 'Ask the Client', hint: 'moves to Waiting on Client Decision' }
];
// A determination saved with the old Next button (before 0.12.0) still preselects its decision.
const SAVED_DECISIONS = ['Bug', 'Enhancement', 'Training', 'Not a Bug'];
const SEVERITIES = ['Blocker', 'High', 'Medium', 'Low'];
const RECOMMENDATIONS = ['Do Now', 'Later Phase', 'Not Recommended'];
const SIZES = [
    { value: 'Small', title: 'About a day or less' },
    { value: 'Medium', title: 'A few days' },
    { value: 'Large', title: 'A week or more' }
];
const PATH = ['New', 'Needs More Info', 'In Progress', 'Waiting on Client Decision', 'Ready for Retest', 'Resolved'];
const EDITABLE_TAGS = ['TEXTAREA', 'INPUT', 'SELECT', 'LIGHTNING-RECORD-PICKER', 'LIGHTNING-TEXTAREA', 'LIGHTNING-INPUT', 'LIGHTNING-COMBOBOX'];
const WHEEL_QUIET_MS = 350; // a wheel "flick" ends after this long without wheel events
const SMALL_SCREEN_PX = 768;
const BOTTOM_RESERVE_PX = 52; // room for an app utility bar under the page

export default class UatReview extends NavigationMixin(LightningElement) {
    view = 'review';
    items = [];
    index = 0;
    loading = true;
    error;
    actionError;
    navNotice;
    saving = false;
    outcomes = {}; // item id -> 'jira' | 'resolve' | 'needsInfo' | 'client'
    counts = {};
    rootStyle = '';

    decision;
    proposal = '';
    note = '';
    severity;
    recommendation;
    roughSize;
    duplicateOf;
    pickedStoryId;
    pickedStoryName;
    pickedStoryUrl;
    showStoryPicker = false;

    wheelLocked = false;
    wheelTimer;

    @wire(getRecord, { recordId: '$pickedStoryId', fields: [STORY_NAME, STORY_URL] })
    wiredStory({ data }) {
        if (data) {
            this.pickedStoryName = getFieldValue(data, STORY_NAME);
            this.pickedStoryUrl = getFieldValue(data, STORY_URL);
        }
    }

    connectedCallback() {
        this.onResize = () => this.fitHeight();
        window.addEventListener('resize', this.onResize);
        this.load();
    }

    disconnectedCallback() {
        window.removeEventListener('resize', this.onResize);
        clearTimeout(this.wheelTimer);
    }

    renderedCallback() {
        if (!this.fitted) {
            this.fitted = true;
            this.fitHeight();
        }
        this.syncTextareas();
    }

    // Fill the window from where the component starts down to the bottom (Ben, Nov 13). Small screens keep the
    // natural height and the page scrolls.
    fitHeight() {
        const el = this.template.querySelector('article');
        if (!el) return;
        if (window.innerWidth < SMALL_SCREEN_PX || window.innerHeight < 500) {
            this.rootStyle = '';
            return;
        }
        const top = el.getBoundingClientRect().top + (window.scrollY || 0);
        const height = Math.max(window.innerHeight - top - BOTTOM_RESERVE_PX, 480);
        this.rootStyle = `height:${Math.round(height)}px`;
    }

    // Plain textareas so they can grow with their text. Values are pushed in here (not bound) so typing never
    // moves the cursor.
    syncTextareas() {
        this.template.querySelectorAll('textarea[data-field]').forEach((ta) => {
            const value = this[ta.dataset.field] || '';
            if (ta.value !== value && this.template.activeElement !== ta) {
                ta.value = value;
            }
            this.autoGrow(ta);
        });
    }

    autoGrow(ta) {
        ta.style.height = 'auto';
        ta.style.height = `${ta.scrollHeight + 2}px`;
    }

    async load() {
        this.loading = true;
        this.error = undefined;
        try {
            const [rows, counts] = await Promise.all([getQueue({ view: this.view }), getCounts()]);
            this.items = rows.map((i) => ({ ...i }));
            this.counts = counts || {};
            this.index = 0;
            this.outcomes = {};
            this.resetCard();
        } catch (e) {
            this.error = this.errorText(e);
        } finally {
            this.loading = false;
            this.focusCard();
        }
    }

    async refreshCounts() {
        try {
            this.counts = (await getCounts()) || {};
        } catch (e) {
            // The tab counts are a convenience; a failed refresh leaves the last ones.
        }
    }

    // ---------- derived state ----------
    get total() { return this.items.length; }
    get hasItems() { return this.total > 0 && !this.loading; }
    get doneCount() { return Object.keys(this.outcomes).length; }
    get remaining() { return this.total - this.doneCount; }
    get position() { return Math.min(this.index + 1, this.total); }
    get current() { return this.items[this.index]; }
    isDone(item) { return !!(item && this.outcomes[item.id]); }
    get allDone() { return !this.loading && !this.error && (!this.total || this.remaining === 0 || !this.current); }
    get doneText() {
        if (!this.total) {
            return this.isReviewView ? 'Nothing is waiting for a Kicksaw decision.' : 'No items are waiting on the tester.';
        }
        return `${this.doneCount} decided in this session. Refresh to pick up new items.`;
    }
    get isReviewView() { return this.view === 'review'; }
    get isNeedsInfoView() { return this.view === 'needsInfo'; }
    get reviewTabLabel() { return this.tabLabel('To Review', 'review'); }
    get needsInfoTabLabel() { return this.tabLabel('Needs Info', 'needsInfo'); }
    tabLabel(text, key) {
        const n = this.counts[key];
        return n === undefined || n === null ? text : `${text} (${n})`;
    }
    get reviewTabClass() { return 'ur-tab' + (this.isReviewView ? ' ur-tab-on' : ''); }
    get needsInfoTabClass() { return 'ur-tab' + (this.isNeedsInfoView ? ' ur-tab-on' : ''); }
    get showFooter() { return this.hasItems && !this.error && this.remaining > 0; }
    get backDisabled() { return this.saving || this.prevIndex(this.index) < 0; }
    get currentUrl() { return this.current ? `/lightning/r/UAT_Feedback__c/${this.current.id}/view` : '#'; }
    get capturedUrl() {
        const id = this.current && this.current.recordId;
        return id && /^[a-zA-Z0-9]{15,18}$/.test(id) ? `/lightning/r/${id}/view` : null;
    }
    get typeText() { return (this.current && this.current.type) || 'Not Set'; }
    get severityText() { return this.severity || 'Not Set'; }
    get submittedByText() { return (this.current && this.current.submittedBy) || 'Unknown'; }
    get submittedText() {
        const d = this.current && this.current.createdDate;
        return d ? new Date(d).toLocaleString() : '';
    }
    get storyName() { return this.pickedStoryName || (this.current && this.current.storyName); }
    get storyUrl() { return this.pickedStoryId ? this.pickedStoryUrl : this.current && this.current.storyUrl; }
    get storyIsSuggested() { return !this.pickedStoryId && this.current && this.current.storySuggested; }
    get hasStory() { return !!(this.pickedStoryId || (this.current && this.current.storyId)); }
    get storyToggleLabel() { return this.showStoryPicker ? 'Cancel' : this.hasStory ? 'Change' : 'Pick Story'; }
    get notTriaged() { return !(this.current && (this.current.proposal || this.current.reasoning || this.current.repro)); }
    get showAsked() { return !!(this.current && this.current.resolution && this.currentStatus === 'Needs More Info'); }
    get currentStatus() { return (this.current && this.current.status) || 'New'; }

    // ---------- queue ----------
    get queueBoxes() {
        return this.items.map((item, i) => {
            const done = this.isDone(item);
            const cur = i === this.index;
            return {
                id: item.id,
                index: i,
                label: done ? '✓' : String(i + 1),
                title: `${item.name}${done ? ' (saved)' : cur ? ' (open now)' : ''}`,
                current: cur ? 'true' : 'false',
                cls: 'ur-qbox' + (done ? ' ur-qbox-done' : '') + (cur ? ' ur-qbox-cur' : '')
            };
        });
    }
    get upNext() {
        const out = [];
        for (let i = this.index + 1; i < this.total && out.length < 3; i++) {
            if (!this.isDone(this.items[i])) out.push({ id: this.items[i].id, name: this.items[i].name, index: i });
        }
        return out;
    }
    get hasUpNext() { return this.upNext.length > 0; }

    // ---------- status path, styled like the record page's ----------
    get pathSteps() {
        const status = this.currentStatus;
        const at = Math.max(PATH.indexOf(status), 0);
        return PATH.map((label, i) => {
            const done = i < at;
            const cur = i === at;
            return {
                label,
                text: done ? '✓' : label,
                title: label + (done ? ' (passed)' : cur ? ' (current)' : ''),
                current: cur ? 'step' : 'false',
                cls: 'ur-step-chev' + (done ? ' ur-chev-done' : cur ? ' ur-chev-cur' : '')
            };
        });
    }
    get statusNow() {
        const c = this.current;
        if (!c) return '';
        const suggested = this.suggestedDecision;
        const suggestion = suggested ? ` Triage suggests ${this.decisionLabel(suggested)}.` : ' Not triaged yet.';
        if (this.currentStatus === 'Needs More Info') {
            return 'Needs More Info. We asked the tester a question; when they edit the item, it comes back to To Review.' + suggestion;
        }
        if (c.determination === 'Needs Info') {
            return 'New, sent back to the tester before app 0.12.0 (Needs Info).' + suggestion;
        }
        return `New. Waiting for your decision.${suggestion}`;
    }

    // ---------- decision ----------
    get suggestedDecision() {
        const c = this.current;
        if (!c) return undefined;
        const m = /Proposed:\s*([A-Za-z' ]+)/i.exec(c.proposal || '');
        const guess = m ? m[1].trim().toLowerCase() : '';
        if (!guess) return undefined;
        if (guess.startsWith('needs')) return 'Needs Info';
        const hit = DECISIONS.find((d) => guess.startsWith(d.value.toLowerCase()));
        return hit ? hit.value : undefined;
    }
    decisionLabel(value) {
        const d = DECISIONS.find((x) => x.value === value);
        return d ? d.label : value;
    }
    get decisionGroups() {
        const suggested = this.suggestedDecision;
        return GROUPS.map((g, gi) => ({
            title: g.title,
            hint: g.hint,
            items: DECISIONS.filter((d) => d.group === gi).map((d) => {
                const on = d.value === this.decision;
                return {
                    value: d.value,
                    label: d.label,
                    pressed: on ? 'true' : 'false',
                    suggested: d.value === suggested,
                    cls: 'ur-chip' + (on ? ' ur-chip-on' : '')
                };
            })
        }));
    }
    get severityOptions() {
        return SEVERITIES.map((value) => ({
            value,
            pressed: value === this.severity ? 'true' : 'false',
            cls: 'ur-chip ur-chip-sm ur-sev-' + value.toLowerCase() + (value === this.severity ? ' ur-chip-dark' : '')
        }));
    }
    get recommendationOptions() {
        return RECOMMENDATIONS.map((value) => ({
            value,
            pressed: value === this.recommendation ? 'true' : 'false',
            cls: 'ur-chip ur-chip-sm' + (value === this.recommendation ? ' ur-chip-on' : '')
        }));
    }
    get sizeOptions() {
        return SIZES.map((s) => ({
            value: s.value,
            title: s.title,
            pressed: s.value === this.roughSize ? 'true' : 'false',
            cls: 'ur-chip ur-chip-sm' + (s.value === this.roughSize ? ' ur-chip-on' : '')
        }));
    }
    get decisionDef() { return DECISIONS.find((d) => d.value === this.decision); }
    get action() { return this.decisionDef && this.decisionDef.action; }
    get isJira() { return this.action === 'jira'; }
    get isClient() { return this.action === 'client'; }
    get isDuplicate() { return this.decision === 'Duplicate'; }
    get proposalLabel() {
        return this.isClient ? 'Proposed Resolution (the reason for our recommendation)' : 'Proposed Resolution (Edit Before Sending to Jira)';
    }
    get stepTwoLabel() {
        if (this.action === 'needsInfo') return 'Question & Notes for the Tester';
        if (this.isClient) return 'Recommendation for the Client';
        return 'Final Resolution & Notes';
    }
    get noteHelp() {
        return this.action === 'needsInfo'
            ? 'Ask what you need and add any notes. The tester is emailed all of it and answers by editing the item.'
            : 'Explain the outcome and add any notes. The tester is emailed everything you write here.';
    }
    get notePlaceholder() {
        return this.action === 'needsInfo' ? 'e.g. Which inquiry were you on, and what did you click?' : 'e.g. This works as designed: …';
    }
    get blockReason() {
        const d = this.decisionDef;
        if (!d) return '';
        if (d.value === 'Bug' && !this.hasStory) return 'Pick the tested story first: a bug\'s Jira ticket hangs off its story.';
        if (d.action === 'needsInfo' && !this.note.trim()) return 'Write your question for the tester first.';
        if (d.action === 'resolve' && !this.note.trim()) return 'Write the Final Resolution for the tester first.';
        if (this.isDuplicate && !this.duplicateOf) return 'Pick the original item first.';
        if (this.isClient && !this.recommendation) return 'Pick Kicksaw\'s recommendation first.';
        if (this.isClient && !this.roughSize) return 'Pick a rough size first.';
        if (this.isClient && !this.proposal.trim()) return 'Write the reason in Proposed Resolution first.';
        return '';
    }
    get whatHappens() {
        const d = this.decisionDef;
        if (!d) return 'Pick what should happen in step 1.';
        if (d.action === 'jira') {
            return `Saves your edits and creates a ${d.value} ticket in Jira${this.hasStory ? ', linked to the tested story,' : ''} with the Proposed Resolution. Status moves to In Progress.`;
        }
        if (d.action === 'needsInfo') return 'Saves your edits, moves the item to Needs More Info and emails your question to the tester.';
        if (d.action === 'client') {
            return 'Saves your edits, the recommendation and the size, and moves the item to Waiting on Client Decision. It is listed on UAT - Waiting on Client for the decision owner.';
        }
        if (this.isDuplicate) return 'Saves your edits and closes the item as a duplicate of the original. The tester is emailed your notes.';
        return `Saves your edits and closes the item as ${d.label} without a Jira ticket. The tester is emailed your notes.`;
    }
    get primaryLabel() {
        const d = this.decisionDef;
        if (this.saving) return 'Saving…';
        if (!d) return 'Pick a Decision';
        if (d.action === 'jira') return 'Create Jira Ticket & Go to Next Item';
        if (d.action === 'needsInfo') return 'Send to Tester & Go to Next Item';
        if (d.action === 'client') return 'Send to Client & Go to Next Item';
        return `Close as ${d.label} & Go to Next Item`;
    }
    get primaryDisabled() { return !this.decisionDef || this.saving || !!this.blockReason; }
    get primaryClass() { return 'ur-btn ur-primary'; }

    // ---------- session tally ----------
    get tally() {
        const n = (a) => Object.values(this.outcomes).filter((x) => x === a).length;
        return [
            { label: 'Sent to Jira', value: n('jira') },
            { label: 'Closed Without Jira', value: n('resolve') },
            { label: 'Sent Back to Tester', value: n('needsInfo') },
            { label: 'Sent to Client', value: n('client') },
            { label: 'Still to Review', value: this.remaining }
        ];
    }

    // What the reviewer changed on this card.
    get changes() {
        const c = this.current;
        if (!c) return {};
        const out = {};
        if (this.pickedStoryId && this.pickedStoryId !== c.storyId) out.storyId = this.pickedStoryId;
        if (this.proposal !== (c.proposal || '')) out.proposal = this.proposal;
        if (this.severity && this.severity !== c.severity) out.severity = this.severity;
        return out;
    }
    get hasUnsavedWork() {
        return Object.keys(this.changes).length > 0 || !!this.note.trim() || !!this.recommendation || !!this.roughSize || !!this.duplicateOf;
    }

    // ---------- card state ----------
    resetCard() {
        const c = this.current;
        this.actionError = undefined;
        this.navNotice = undefined;
        this.note = '';
        this.duplicateOf = undefined;
        this.recommendation = (c && c.recommendation) || undefined;
        this.roughSize = (c && c.roughSize) || undefined;
        this.pickedStoryId = undefined;
        this.pickedStoryName = undefined;
        this.pickedStoryUrl = undefined;
        this.showStoryPicker = false;
        this.proposal = (c && c.proposal) || '';
        this.severity = c && c.severity;
        this.decision = this.startingDecision(c);
    }

    // A determination saved with the old Next wins; otherwise preselect what triage proposed.
    startingDecision(c) {
        if (!c) return undefined;
        if (c.determination && SAVED_DECISIONS.includes(c.determination)) return c.determination;
        return this.suggestedDecision;
    }

    handleProposal(e) {
        this.proposal = e.target.value;
        this.autoGrow(e.target);
    }
    handleNote(e) {
        this.note = e.target.value;
        this.autoGrow(e.target);
    }
    handleDuplicateOf(e) { this.duplicateOf = e.detail.recordId; }
    handleToggleStory() { this.showStoryPicker = !this.showStoryPicker; }
    handleStoryPick(e) {
        this.pickedStoryId = e.detail.recordId;
        this.pickedStoryName = this.pickedStoryId ? 'Loading…' : undefined;
        if (this.pickedStoryId) this.showStoryPicker = false;
    }
    handleDecision(e) {
        this.decision = e.currentTarget.dataset.value;
        this.actionError = undefined;
    }
    handleSeverity(e) { this.severity = e.currentTarget.dataset.value; }
    handleRecommendation(e) { this.recommendation = e.currentTarget.dataset.value; }
    handleSize(e) { this.roughSize = e.currentTarget.dataset.value; }

    // ---------- navigation ----------
    handleView(e) {
        const view = e.currentTarget.dataset.view;
        if (view !== this.view) {
            this.view = view;
            this.load();
        }
    }
    handleRefresh() { this.load(); }

    // The next item still to review after this one, wrapping round to the start; total when none is left.
    nextIndex(from) {
        for (let step = 1; step <= this.total; step++) {
            const i = (from + step) % this.total;
            if (i !== from && !this.isDone(this.items[i])) return i;
        }
        return this.total;
    }
    prevIndex(from) {
        let i = from - 1;
        while (i >= 0 && this.isDone(this.items[i])) i--;
        return i;
    }
    goTo(i) {
        if (i < 0 || i > this.total || i === this.index) return false;
        this.index = i;
        this.resetCard();
        const body = this.template.querySelector('.ur-body');
        if (body) body.scrollTop = 0;
        this.focusCard();
        return true;
    }
    handleSkip() { this.goTo(this.nextIndex(this.index)); }
    handleBack() { this.goTo(this.prevIndex(this.index)); }
    handleJump(e) {
        e.preventDefault();
        const i = Number(e.currentTarget.dataset.index);
        if (this.isDone(this.items[i])) {
            this.navNotice = `${this.items[i].name} is already saved in this session.`;
            return;
        }
        if (i !== this.index && this.hasUnsavedWork) {
            this.navNotice = 'You have unsaved changes on this item: save it, or click Skip for Now to drop them.';
            return;
        }
        this.goTo(i);
    }

    async handlePrimary() {
        if (this.primaryDisabled) return;
        const d = this.decisionDef;
        const c = this.current;
        const ch = this.changes;
        this.saving = true;
        this.actionError = undefined;
        try {
            if (d.action === 'client') {
                await askClient({
                    itemId: c.id,
                    decision: ['Bug', 'Enhancement'].includes(c.determination) ? c.determination : 'Enhancement',
                    proposal: this.proposal,
                    recommendation: this.recommendation,
                    roughSize: this.roughSize,
                    storyId: this.pickedStoryId || null,
                    severity: ch.severity || null
                });
            } else {
                await decide({
                    itemId: c.id,
                    action: d.action,
                    decision: d.action === 'needsInfo' ? null : d.value,
                    proposal: ch.proposal !== undefined ? ch.proposal : null,
                    resolution: d.action === 'jira' ? null : this.note,
                    duplicateOf: this.isDuplicate ? this.duplicateOf : null,
                    storyId: this.pickedStoryId || null,
                    severity: ch.severity || null
                });
            }
            this.outcomes = { ...this.outcomes, [c.id]: d.action };
            this.toast(`${c.name}: ${this.doneMessage(d)}`, 'success');
            this.refreshCounts();
            this.goTo(this.nextIndex(this.index));
        } catch (e) {
            this.actionError = this.errorText(e);
        } finally {
            this.saving = false;
        }
    }

    doneMessage(d) {
        if (d.action === 'jira') return 'Jira ticket requested.';
        if (d.action === 'needsInfo') return 'sent back to the tester.';
        if (d.action === 'client') return 'waiting on the client\'s decision.';
        return `closed as ${d.label}.`;
    }

    // ---------- mouse wheel "Rolodex" (Ben, Nov 13) ----------
    handleWheel(e) {
        if (!this.current || this.loading || this.saving) return;
        if (this.isEditable(e)) return;
        e.preventDefault();
        if (this.wheelLocked) {
            this.armWheelLock();
            return;
        }
        if (Math.abs(e.deltaY) < 4) return;
        this.armWheelLock();
        if (this.hasUnsavedWork) {
            this.navNotice = 'You have unsaved changes on this item: save it, or click Skip for Now to drop them.';
            return;
        }
        if (e.deltaY > 0) this.handleSkip();
        else this.handleBack();
    }
    armWheelLock() {
        this.wheelLocked = true;
        clearTimeout(this.wheelTimer);
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        this.wheelTimer = setTimeout(() => {
            this.wheelLocked = false;
        }, WHEEL_QUIET_MS);
    }

    handleOpenItem(e) {
        e.preventDefault();
        this.navTo(this.current.id);
    }
    handleOpenCaptured(e) {
        e.preventDefault();
        this.navTo(this.current.recordId);
    }
    navTo(recordId) {
        this[NavigationMixin.Navigate]({ type: 'standard__recordPage', attributes: { recordId, actionName: 'view' } });
    }

    // ← previous, S skip, Enter = save the decision. Only outside text boxes.
    handleKey(e) {
        if (!this.current || e.ctrlKey || e.metaKey || e.altKey || this.isEditable(e)) return;
        const key = e.key;
        if (key === 'ArrowLeft') {
            e.preventDefault();
            if (!this.saving) this.handleBack();
        } else if (key === 's' || key === 'S' || key === 'ArrowRight') {
            e.preventDefault();
            if (!this.saving) this.handleSkip();
        } else if (key === 'Enter' && e.target === this.template.querySelector('article')) {
            this.handlePrimary();
        }
    }

    isEditable(e) {
        const path = (e.composedPath && e.composedPath()) || [e.target];
        return path.some((n) => n && n.tagName && (EDITABLE_TAGS.includes(n.tagName) || n.isContentEditable));
    }

    focusCard() {
        // Keep keyboard shortcuts working after moving (focus the card, not a text box).
        Promise.resolve().then(() => {
            const el = this.template.querySelector('article');
            const active = this.template.activeElement;
            if (el && (!active || active.tagName === 'BUTTON' || active.tagName === 'A')) el.focus({ preventScroll: true });
        });
    }

    toast(message, variant) {
        this.dispatchEvent(new ShowToastEvent({ title: message, variant }));
    }
    errorText(e) {
        return (e && (e.body?.message || e.message)) || 'Something went wrong.';
    }
}
