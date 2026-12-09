@IsTest
private class UatReviewControllerTest {

    // Test users are needed here (System.runAs with and without the reviewer permission set), so the
    // insert is made as safe as it can be for a client org: the profile is looked up with fallbacks, and
    // any custom User field the org requires is given a value.
    private static User newUser(String alias, String lastName) {
        List<Profile> profiles = [SELECT Id FROM Profile WHERE Name = 'Standard User' LIMIT 1];
        if (profiles.isEmpty()) {
            profiles = [SELECT Id FROM Profile WHERE UserLicense.Name = 'Salesforce' AND PermissionsModifyAllData = false
                        ORDER BY Name LIMIT 1];
        }
        Id profileId = profiles.isEmpty() ? UserInfo.getProfileId() : profiles[0].Id;
        User usr = new User(Alias = alias, Email = alias + '@example.com', EmailEncodingKey = 'UTF-8',
            LastName = lastName, LanguageLocaleKey = 'en_US', LocaleSidKey = 'en_US', ProfileId = profileId,
            TimeZoneSidKey = 'America/Los_Angeles',
            UserName = alias + Crypto.getRandomInteger() + '@example.com.test');
        for (Schema.SObjectField f : Schema.SObjectType.User.fields.getMap().values()) {
            Schema.DescribeFieldResult d = f.getDescribe();
            if (!d.isCustom() || d.isNillable() || d.isDefaultedOnCreate() || !d.isCreateable()) {
                continue;
            }
            Schema.DisplayType t = d.getType();
            if (t == Schema.DisplayType.PICKLIST || t == Schema.DisplayType.MULTIPICKLIST) {
                for (Schema.PicklistEntry e : d.getPicklistValues()) {
                    if (e.isActive()) { usr.put(f, e.getValue()); break; }
                }
            } else if (t == Schema.DisplayType.EMAIL) {
                usr.put(f, 'uat@example.com');
            } else if (t == Schema.DisplayType.PHONE) {
                usr.put(f, '5555550100');
            } else if (t == Schema.DisplayType.URL) {
                usr.put(f, 'https://example.com');
            } else if (t == Schema.DisplayType.DATE) {
                usr.put(f, Date.today());
            } else if (t == Schema.DisplayType.DATETIME) {
                usr.put(f, Datetime.now());
            } else if (t == Schema.DisplayType.INTEGER) {
                usr.put(f, 1);
            } else if (t == Schema.DisplayType.DOUBLE || t == Schema.DisplayType.CURRENCY || t == Schema.DisplayType.PERCENT) {
                usr.put(f, 1.0);
            } else if (t == Schema.DisplayType.STRING || t == Schema.DisplayType.TEXTAREA) {
                usr.put(f, 'UAT'.left(d.getLength()));
            }
        }
        insert usr;
        return usr;
    }

    private static User reviewer() {
        User usr = newUser('uatrev', 'Reviewer');
        PermissionSet ps = [SELECT Id FROM PermissionSet WHERE Name = 'Kicksaw_UAT_App' LIMIT 1];
        insert new PermissionSetAssignment(AssigneeId = usr.Id, PermissionSetId = ps.Id);
        return usr;
    }

    private static UAT_Feedback__c item(String severity) {
        return new UAT_Feedback__c(Type__c = 'Bug', Priority__c = severity, Status__c = 'New',
            Description__c = 'Review test ' + severity, Claude_Proposed_Resolution__c = 'Proposed: Bug');
    }

    @IsTest
    static void queueSortsBySeverityAndDecisionsSave() {
        User usr = reviewer();
        System.runAs(usr) {
            List<UAT_Feedback__c> rows = new List<UAT_Feedback__c>{ item('Low'), item('Blocker'), item('Medium'), item('High') };
            insert rows;

            List<UatReviewController.Item> queue = UatReviewController.getQueue('review');
            System.assertEquals(4, queue.size());
            System.assertEquals('Blocker', queue[0].severity, 'Blockers first');
            System.assertEquals('Low', queue[3].severity);

            // Jira
            UAT_Story__c story = new UAT_Story__c(Name = 'PROJ-1 Test story', Jira_Key__c = 'PROJ-1');
            insert story;
            Boolean blocked = false;
            try { UatReviewController.decide(queue[0].id, 'jira', 'Bug', null, null, null, null, null); } catch (AuraHandledException e) { blocked = true; }
            System.assert(blocked, 'A bug needs a story before Jira');
            UatReviewController.decide(queue[0].id, 'jira', 'Bug', 'Proposed: Bug. Fix the save.', null, null, story.Id, null);
            UAT_Feedback__c jira = [SELECT Kicksaw_Determination__c, Needs_Jira_Ticket__c, Jira_Sync_Status__c, Claude_Proposed_Resolution__c FROM UAT_Feedback__c WHERE Id = :queue[0].id];
            System.assertEquals('Bug', jira.Kicksaw_Determination__c);
            System.assertEquals(story.Id, [SELECT Tested_Story__c FROM UAT_Feedback__c WHERE Id = :queue[0].id].Tested_Story__c);
            System.assert(jira.Needs_Jira_Ticket__c);
            System.assertEquals('Requested', jira.Jira_Sync_Status__c);
            System.assert(jira.Claude_Proposed_Resolution__c.contains('Fix the save'));

            // Resolve without Jira
            UatReviewController.decide(queue[1].id, 'resolve', 'Training', null, 'Use the Edit button on the inquiry.', null, null, null);
            UAT_Feedback__c trained = [SELECT Status__c, Kicksaw_Determination__c FROM UAT_Feedback__c WHERE Id = :queue[1].id];
            System.assertEquals('Resolved', trained.Status__c);
            System.assertEquals('Training', trained.Kicksaw_Determination__c);

            // Duplicate
            UatReviewController.decide(queue[2].id, 'resolve', 'Duplicate', null, 'Same as the other item.', queue[0].id, null, null);
            UAT_Feedback__c dup = [SELECT Status__c, Kicksaw_Determination__c, Duplicate_Of__c FROM UAT_Feedback__c WHERE Id = :queue[2].id];
            System.assertEquals('Resolved', dup.Status__c);
            System.assertEquals('Duplicate', dup.Kicksaw_Determination__c);
            System.assertEquals(queue[0].id, dup.Duplicate_Of__c);

            // Needs info
            UatReviewController.decide(queue[3].id, 'needsInfo', null, null, 'Which inquiry was it?', null, null, null);
            System.assertEquals(1, UatReviewController.getQueue('needsInfo').size());
            UAT_Feedback__c asked = [SELECT Status__c, Kicksaw_Determination__c, Resolution__c FROM UAT_Feedback__c WHERE Id = :queue[3].id];
            System.assertEquals('Needs More Info', asked.Status__c);
            System.assertEquals(null, asked.Kicksaw_Determination__c, 'The determination stays free for the real decision');
            System.assertEquals(0, UatReviewController.getQueue('review').size(), 'Every item decided');
        }
    }

    @IsTest
    static void saveDecisionSetsFieldsWithoutTyingJiraToStatus() {
        User usr = reviewer();
        System.runAs(usr) {
            UAT_Feedback__c a = item('Low');
            UAT_Feedback__c b = item('Medium');
            UAT_Feedback__c c = item('High');
            insert new List<UAT_Feedback__c>{ a, b, c };
            System.assertEquals(3, UatReviewController.getCounts().get('review'));

            // Needs More Info: the question goes in Kicksaw Notes; no Jira ticket
            UatReviewController.saveDecision(a.Id, 'Needs More Info', 'Training', 'Low', false, 'Which inquiry were you on?', null, null, null, null, null);
            UAT_Feedback__c sa = [SELECT Status__c, Type__c, Kicksaw_Determination__c, Kicksaw_Notes__c, Needs_Jira_Ticket__c FROM UAT_Feedback__c WHERE Id = :a.Id];
            System.assertEquals('Needs More Info', sa.Status__c);
            System.assertEquals('Training', sa.Kicksaw_Determination__c, 'Type is copied to the determination');
            System.assertEquals('Which inquiry were you on?', sa.Kicksaw_Notes__c);
            System.assertEquals(false, sa.Needs_Jira_Ticket__c);

            // Jira ticket asked for by the checkbox alone, while the status goes to Waiting on Client Decision
            UatReviewController.saveDecision(b.Id, 'Waiting on Client Decision', 'Enhancement', 'Medium', true, null, null, 'Do Now', null, 'Proposed: Enhancement', null);
            UAT_Feedback__c sb = [SELECT Status__c, Needs_Jira_Ticket__c, Jira_Sync_Status__c, Kicksaw_Recommendation__c FROM UAT_Feedback__c WHERE Id = :b.Id];
            System.assertEquals('Waiting on Client Decision', sb.Status__c);
            System.assertEquals(true, sb.Needs_Jira_Ticket__c);
            System.assertEquals('Requested', sb.Jira_Sync_Status__c);
            System.assertEquals('Do Now', sb.Kicksaw_Recommendation__c);

            // Resolved needs a Final Resolution; Kicksaw Notes stay optional
            UatReviewController.saveDecision(c.Id, 'Resolved', 'Training', 'High', false, null, 'Resolved on December 8. Use the Comments tab.', null, null, null, null);
            UAT_Feedback__c sc = [SELECT Status__c, Resolution__c FROM UAT_Feedback__c WHERE Id = :c.Id];
            System.assertEquals('Resolved', sc.Status__c);
            System.assert(sc.Resolution__c.contains('Comments tab'));
            System.assertEquals(0, UatReviewController.getCounts().get('review'));

            for (List<String> bad : new List<List<String>>{
                    new List<String>{ 'New', 'Bug', 'false', '', '' },
                    new List<String>{ 'In Progress', 'Training', 'true', '', '' },
                    new List<String>{ 'Needs More Info', 'Bug', 'false', '', '' },
                    new List<String>{ 'Resolved', 'Training', 'false', 'note', '' },
                    new List<String>{ 'Waiting on Client Decision', 'Enhancement', 'false', '', '' },
                    new List<String>{ 'Resolved', 'Duplicate', 'false', '', 'done' },
                    new List<String>{ 'Gone', 'Bug', 'false', '', '' } }) {
                Boolean failed = false;
                try {
                    UatReviewController.saveDecision(a.Id, bad[0], bad[1], null, bad[2] == 'true', bad[3], bad[4], null, null, null, null);
                } catch (AuraHandledException e) {
                    failed = true;
                }
                System.assert(failed, 'Should reject ' + bad);
            }
        }
    }

    @IsTest
    static void invalidDecisionsAreRejected() {
        User usr = reviewer();
        System.runAs(usr) {
            UAT_Feedback__c row = item('High');
            insert row;
            for (List<String> bad : new List<List<String>>{
                    new List<String>{ 'jira', 'Training', null },
                    new List<String>{ 'resolve', 'Bug', 'x' },
                    new List<String>{ 'resolve', 'Not a Bug', '' },
                    new List<String>{ 'resolve', 'Duplicate', 'x' },
                    new List<String>{ 'needsInfo', null, '' },
                    new List<String>{ 'other', null, 'x' } }) {
                Boolean failed = false;
                try {
                    UatReviewController.decide(row.Id, bad[0], bad[1], null, bad[2], null, null, null);
                } catch (AuraHandledException e) {
                    failed = true;
                }
                System.assert(failed, 'Expected a rejection for ' + bad);
            }
        }
    }

    @IsTest
    static void nonReviewersCannotDecide() {
        UAT_Feedback__c row = item('Low');
        insert row;
        User other = newUser('uatoth', 'Other');
        System.runAs(other) {
            Boolean failed = false;
            try {
                UatReviewController.decide(row.Id, 'jira', 'Bug', null, null, null, null, null);
            } catch (AuraHandledException e) {
                failed = true;
            }
            System.assert(failed, 'Non-reviewers are blocked');
        }
    }

    @IsTest
    static void nextSavesCardEditsAndKeepsItemInQueue() {
        User usr = reviewer();
        System.runAs(usr) {
            UAT_Feedback__c row = item('Low');
            insert row;
            UAT_Story__c story = new UAT_Story__c(Name = 'PROJ-2 Test story', Jira_Key__c = 'PROJ-2');
            insert story;
            UatReviewController.saveDraft(row.Id, 'Bug', 'Proposed: Bug. Edited.', story.Id, 'High');
            UAT_Feedback__c saved = [SELECT Kicksaw_Determination__c, Priority__c, Tested_Story__c, Story_Suggested_by_Claude__c,
                                            Claude_Proposed_Resolution__c, Needs_Jira_Ticket__c, Status__c
                                     FROM UAT_Feedback__c WHERE Id = :row.Id];
            System.assertEquals('Bug', saved.Kicksaw_Determination__c);
            System.assertEquals('High', saved.Priority__c);
            System.assertEquals(story.Id, saved.Tested_Story__c);
            System.assertEquals(false, saved.Story_Suggested_by_Claude__c);
            System.assertEquals('Proposed: Bug. Edited.', saved.Claude_Proposed_Resolution__c);
            System.assertEquals(false, saved.Needs_Jira_Ticket__c, 'Next does not request Jira');
            System.assertEquals('New', saved.Status__c);
            List<UatReviewController.Item> queue = UatReviewController.getQueue('review');
            System.assertEquals(1, queue.size(), 'Saved but not acted on: still to review');
            System.assertEquals('Bug', queue[0].determination);

            // Severity on a decision, and draft-only rules
            UatReviewController.decide(row.Id, 'jira', 'Bug', null, null, null, null, 'Blocker');
            System.assertEquals('Blocker', [SELECT Priority__c FROM UAT_Feedback__c WHERE Id = :row.Id].Priority__c);
            System.assertEquals(0, UatReviewController.getQueue('review').size());
            for (List<String> bad : new List<List<String>>{ new List<String>{ 'Needs Info', null }, new List<String>{ null, 'Urgent' } }) {
                Boolean failed = false;
                try { UatReviewController.saveDraft(row.Id, bad[0], null, null, bad[1]); } catch (AuraHandledException e) { failed = true; }
                System.assert(failed, 'Expected a rejection for ' + bad);
            }
        }
    }
}
