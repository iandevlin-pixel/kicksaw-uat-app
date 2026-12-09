import { LightningElement, wire } from 'lwc';
import { getRecord, getFieldValue } from 'lightning/uiRecordApi';
import STORY_NAME from '@salesforce/schema/UAT_Story__c.Name';
import STORY_URL from '@salesforce/schema/UAT_Story__c.Jira_URL__c';
import { NavigationMixin } from 'lightning/navigation';
import { ShowToastEvent } from 'lightning/platformShowToastEvent';
import getQueue from '@salesforce/apex/UatReviewController.getQueue';
import saveDecision from '@salesforce/apex/UatReviewController.saveDecision';

// Kicksaw UAT App v2, UAT Review (app 0.13.0, from the UAT Review Redesign mockup as Ian changed it on Dec 8 2026).
// One item at a time. The reviewer follows three steps inside the item's panel:
//   1. Set UAT Fields: Type, Severity, Needs Jira Ticket and the status on the path (triage's pick is marked
//      Suggested). Kicksaw Recommendation shows for Waiting on Client Decision, Original Item for a Duplicate.
//   2. Notes: Kicksaw Notes (emailed to the tester at Needs More Info, Ready for Retest and Resolved), and the Final
//      Resolution when closing.
//   3. Save: one button saves everything and opens the next item still to review.
// Only Needs Jira Ticket asks for a Jira ticket; the status never does. Previous Item and Skip for Now move without
// saving. The mouse wheel over the banner, queue or item header flips items, like Skip (Ben, Nov 13).
const TYPES = ['Bug', 'Enhancement', 'Training', 'Duplicate'];
const SEVERITIES = ['Blocker', 'High', 'Medium', 'Low'];
const RECOMMENDATIONS = ['Do Now', 'Later Phase', 'Not Recommended'];
const PATH = ['New', 'Needs More Info', 'In Progress', 'Waiting on Client Decision', 'Ready for Retest', 'Resolved'];
// Triage's "Proposed: <classification>" line, read as the status and Type to suggest.
const SUGGESTIONS = [
    { match: 'needs', status: 'Needs More Info' },
    { match: 'bug', status: 'In Progress', type: 'Bug' },
    { match: 'enhancement', status: 'Waiting on Client Decision', type: 'Enhancement' },
    { match: 'training', status: 'Resolved', type: 'Training' },
    { match: 'not a bug', status: 'Resolved' },
    { match: 'duplicate', status: 'Resolved', type: 'Duplicate' },
    { match: "won't do", status: 'Resolved' }
];
const EDITABLE_TAGS = ['TEXTAREA', 'INPUT', 'SELECT', 'LIGHTNING-RECORD-PICKER'];
const WHEEL_QUIET_MS = 350;
const SMALL_SCREEN_PX = 768;
const BOTTOM_RESERVE_PX = 52; // room for an app utility bar under the page

export default class UatReview extends NavigationMixin(LightningElement) {
    items = [];
    index = 0;
    loading = true;
    error;
    actionError;
    navNotice;
    saving = false;
    saved = {}; // item id -> status it was saved with
    rootStyle = '';

    status;
    type;
    severity;
    needsJira = false;
    recommendation = '';
    duplicateOf;
    notes = '';
    finalResolution = '';
    proposal = '';
    pickedStoryId;
    pickedStoryName;
    pickedStoryUrl;
    showStoryPicker = false;
    touched = false;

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
            this.items = (await getQueue({ view: 'review' })).map((i) => ({ ...i }));
            this.index = 0;
            this.saved = {};
            this.resetCard();
        } catch (e) {
            this.error = this.errorText(e);
        } finally {
            this.loading = false;
        }
    }

    // ---------- derived state ----------
    get total() { return this.items.length; }
    get hasItems() { return this.total > 0 && !this.loading; }
    get doneCount() { return Object.keys(this.saved).length; }
    get remaining() { return this.total - this.doneCount; }
    get position() { return Math.min(this.index + 1, this.total); }
    get current() { return this.items[this.index]; }
    isDone(item) { return !!(item && this.saved[item.id]); }
    get allDone() { return !this.loading && !this.error && (!this.total || this.remaining === 0 || !this.current); }
    get doneText() {
        return this.total ? `${this.doneCount} saved in this session. Refresh to pick up new items.` : 'Nothing is waiting for a Kicksaw decision.';
    }
    get backDisabled() { return this.saving || !this.current || this.prevIndex(this.index) < 0; }
    get skipDisabled() { return this.saving || !this.current || this.remaining < 2; }
    get currentUrl() { return this.current ? `/lightning/r/UAT_Feedback__c/${this.current.id}/view` : '#'; }
    get capturedUrl() {
        const id = this.current && this.current.recordId;
        return id && /^[a-zA-Z0-9]{15,18}$/.test(id) ? `/lightning/r/${id}/view` : null;
    }
    get submittedByText() { return (this.current && this.current.submittedBy) || 'Unknown'; }
    get submittedText() {
        const d = this.current && this.current.createdDate;
        return d ? new Date(d).toLocaleString() : '';
    }
    get storyName() { return this.pickedStoryName || (this.current && this.current.storyName); }
    get storyUrl() { return this.pickedStoryId ? this.pickedStoryUrl : this.current && this.current.storyUrl; }
    get hasStory() { return !!(this.pickedStoryId || (this.current && this.current.storyId)); }
    get storyToggleLabel() { return this.showStoryPicker ? 'Cancel' : this.hasStory ? 'Change' : 'Pick Story'; }
    get notTriaged() { return !(this.current && (this.current.proposal || this.current.repro)); }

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

    // ---------- suggestion from triage ----------
    get suggestion() {
        const c = this.current;
        const m = /Proposed:\s*([A-Za-z' ]+)/i.exec((c && c.proposal) || '');
        const guess = m ? m[1].trim().toLowerCase() : '';
        return guess ? SUGGESTIONS.find((s) => guess.startsWith(s.match)) : undefined;
    }

    // ---------- step 1 ----------
    get typeOptions() { return TYPES.map((value) => ({ value, selected: value === this.type })); }
    get severityOptions() { return SEVERITIES.map((value) => ({ value, selected: value === this.severity })); }
    get recommendationOptions() {
        return [{ value: '', label: 'Pick one', selected: !this.recommendation }]
            .concat(RECOMMENDATIONS.map((value) => ({ value, label: value, selected: value === this.recommendation })));
    }
    get pathSteps() {
        const suggested = this.suggestion && this.suggestion.status;
        return PATH.map((label) => {
            const on = label === this.status;
            return {
                label,
                checked: on ? 'true' : 'false',
                suggested: label === suggested,
                title: label + (label === this.currentStatus ? ' (where it is now)' : '') + (label === suggested ? ' (suggested by triage)' : ''),
                cls: 'ur-chev' + (on ? ' ur-chev-on' : '')
            };
        });
    }
    get currentStatus() { return (this.current && this.current.status) || 'New'; }
    get isClient() { return this.status === 'Waiting on Client Decision'; }
    get isResolved() { return this.status === 'Resolved'; }
    get isDuplicate() { return this.type === 'Duplicate'; }
    get jiraLocked() { return this.saving; }
    get emails() { return ['Needs More Info', 'Ready for Retest', 'Resolved'].includes(this.status); }

    // ---------- step 2 ----------
    get notesHelp() {
        if (this.status === 'Needs More Info') return 'Your question for the tester. It is emailed to them, and they answer by editing the item.';
        if (this.emails) return 'Optional. Emailed to the tester with this status. Short and clear: what we found, what we did, what they should do.';
        return 'Optional. Saved on the item. The tester is emailed only at Needs More Info, Ready for Retest and Resolved.';
    }

    // ---------- step 3 ----------
    get blockReason() {
        if (!this.current) return '';
        if (this.status === 'New' && !this.needsJira) return 'Pick a status, or tick Needs Jira Ticket.';
        if (this.needsJira && !['Bug', 'Enhancement'].includes(this.type)) return 'A Jira ticket needs Type set to Bug or Enhancement.';
        if (this.needsJira && this.type === 'Bug' && !this.hasStory) return 'Pick the Jira story first: a bug\'s ticket hangs off its story.';
        if (this.isDuplicate && !this.duplicateOf) return 'Pick the original item.';
        if (this.isClient && !this.recommendation) return 'Pick the Kicksaw Recommendation.';
        if (this.status === 'Needs More Info' && !this.notes.trim()) return 'Write your question for the tester in Kicksaw Notes.';
        if (this.isResolved && !this.finalResolution.trim()) return 'Write the Final Resolution.';
        return '';
    }
    get whatHappens() {
        const parts = ['Saves the fields'];
        if (this.needsJira) {
            parts.push(this.type === 'Bug' ? 'the next run creates a Bug sub-task under the Jira story' : 'the next run creates a story in the Future Phase sprint in Jira');
        }
        if (this.status && this.status !== 'New') parts.push(`the item moves to ${this.status}`);
        if (this.isClient) parts.push('it is listed on UAT - Waiting on Client');
        let tail;
        if (this.status === 'Needs More Info') tail = 'The tester is emailed your question.';
        else if (this.status === 'Ready for Retest') tail = 'The tester is emailed to retest, with your Kicksaw Notes.';
        else if (this.isResolved) tail = 'The tester is emailed your Kicksaw Notes and the Final Resolution.';
        else tail = 'The tester isn\'t emailed.';
        return `${parts.join(', ')}. ${tail}`;
    }
    get saveLabel() { return this.saving ? 'Saving…' : 'Save & Go to Next Item'; }
    get saveDisabled() { return this.saving || !!this.blockReason; }

    // What the reviewer changed (for warnings when moving away).
    get hasUnsavedWork() {
        const c = this.current;
        if (!c) return false;
        return this.touched || !!this.pickedStoryId || this.proposal !== (c.proposal || '');
    }

    // ---------- card state ----------
    resetCard() {
        const c = this.current;
        const s = this.suggestion;
        this.actionError = undefined;
        this.navNotice = undefined;
        this.status = (s && s.status) || this.currentStatus;
        this.type = (s && s.type) || (c && TYPES.includes(c.type) ? c.type : 'Bug');
        this.severity = (c && c.severity) || 'Medium';
        this.needsJira = false;
        this.recommendation = (c && c.recommendation) || '';
        this.duplicateOf = c && c.duplicateOf;
        this.notes = (c && c.notes) || '';
        this.finalResolution = '';
        this.proposal = (c && c.proposal) || '';
        this.pickedStoryId = undefined;
        this.pickedStoryName = undefined;
        this.pickedStoryUrl = undefined;
        this.showStoryPicker = false;
        this.touched = false;
    }

    handleStatus(e) { this.status = e.currentTarget.dataset.value; this.touched = true; this.actionError = undefined; }
    handleType(e) { this.type = e.target.value; this.touched = true; }
    handleSeverity(e) { this.severity = e.target.value; this.touched = true; }
    handleJira(e) { this.needsJira = e.target.checked; this.touched = true; }
    handleRecommendation(e) { this.recommendation = e.target.value; this.touched = true; }
    handleDuplicateOf(e) { this.duplicateOf = e.detail.recordId; this.touched = true; }
    handleNotes(e) { this.notes = e.target.value; this.touched = true; this.autoGrow(e.target); }
    handleFinal(e) { this.finalResolution = e.target.value; this.touched = true; this.autoGrow(e.target); }
    handleProposal(e) { this.proposal = e.target.value; this.autoGrow(e.target); }
    handleToggleStory() { this.showStoryPicker = !this.showStoryPicker; }
    handleStoryPick(e) {
        this.pickedStoryId = e.detail.recordId;
        this.pickedStoryName = this.pickedStoryId ? 'Loading…' : undefined;
        if (this.pickedStoryId) this.showStoryPicker = false;
    }

    // ---------- navigation ----------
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
        return true;
    }
    handleSkip() { this.goTo(this.nextIndex(this.index)); }
    handleBack() { this.goTo(this.prevIndex(this.index)); }
    handleJump(e) {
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

    async handleSave() {
        if (this.saveDisabled) return;
        const c = this.current;
        this.saving = true;
        this.actionError = undefined;
        try {
            await saveDecision({
                itemId: c.id,
                status: this.status,
                type: this.type,
                severity: this.severity,
                needsJira: this.needsJira,
                notes: this.notes,
                finalResolution: this.isResolved ? this.finalResolution : null,
                recommendation: this.isClient ? this.recommendation : null,
                duplicateOf: this.isDuplicate ? this.duplicateOf : null,
                proposal: this.proposal !== (c.proposal || '') ? this.proposal : null,
                storyId: this.pickedStoryId || null
            });
            this.saved = { ...this.saved, [c.id]: this.status };
            this.toast(`${c.name}: saved${this.status !== 'New' ? ` as ${this.status}` : ''}.`, 'success');
            this.goTo(this.nextIndex(this.index));
        } catch (e) {
            this.actionError = this.errorText(e);
        } finally {
            this.saving = false;
        }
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
    isEditable(e) {
        const path = (e.composedPath && e.composedPath()) || [e.target];
        return path.some((n) => n && n.tagName && (EDITABLE_TAGS.includes(n.tagName) || n.isContentEditable));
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

    toast(message, variant) {
        this.dispatchEvent(new ShowToastEvent({ title: message, variant }));
    }
    errorText(e) {
        return (e && (e.body?.message || e.message)) || 'Something went wrong.';
    }
}
