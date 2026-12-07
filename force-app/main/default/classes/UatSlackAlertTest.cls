@IsTest
private class UatSlackAlertTest {
    private class SlackMock implements HttpCalloutMock {
        public Integer calls = 0;
        public HttpResponse respond(HttpRequest req) {
            calls++;
            System.assertEquals('POST', req.getMethod());
            System.assert(req.getEndpoint().startsWith('callout:Kicksaw_UAT_Slack'));
            HttpResponse res = new HttpResponse();
            res.setStatusCode(200);
            res.setBody('ok');
            return res;
        }
    }

    private static UAT_Feedback__c item() {
        return new UAT_Feedback__c(Type__c = 'Bug', Priority__c = 'High', Status__c = 'New',
            Description__c = 'Tester summary of the problem', Sprint__c = 'Sprint 2', SubmittedBy__c = UserInfo.getUserId());
    }

    @IsTest
    static void postsWhenEnabled() {
        UatSlackAlert.enabledOverride = true;
        SlackMock mock = new SlackMock();
        Test.setMock(HttpCalloutMock.class, mock);
        Test.startTest();
        insert item();
        Test.stopTest();
        System.assertEquals(1, mock.calls);
        Map<String, String> body = UatSlackAlert.sent[0];
        System.assertEquals('🟥🟥🟥🟥🟥🟥🟥🟥', body.get('bar'));
        String details = body.get('details');
        System.assertEquals('Type:         Bug\nSeverity:     High\nJira Story:   none\nSubmitted By: ' + UserInfo.getName(),
            details);
        System.assert(String.isNotBlank(body.get('name')), body);
        System.assert(body.get('link').contains('/lightning/r/UAT_Feedback__c/'), body.get('link'));
        String text = body.get('text');
        System.assertEquals(body.get('bar') + '\nNew UAT feedback ' + body.get('name') + '\n' + details + '\n'
            + body.get('link'), text);
        System.assert(!text.contains('`'), text);
        // Since 0.10.0 each field is sent on its own too; the summary is the tester's Description, cut short.
        System.assertEquals('Tester summary of the problem', body.get('summary'));
        System.assertEquals('Sprint 2', body.get('sprint'));
        System.assertEquals('Bug', body.get('type'));
        System.assertEquals('High', body.get('severity'));
        System.assertEquals('🟠', body.get('severity_dot'));
        System.assertEquals('none', body.get('story'));
        System.assertEquals(UserInfo.getName(), body.get('submitter'));
        System.assert(!text.contains('Tester summary'), 'the plain text keeps its 0.9.0 form: ' + text);
    }

    @IsTest
    static void severityDotAndSummary() {
        System.assertEquals('🔴', UatSlackAlert.severityDot('Blocker'));
        System.assertEquals('🟠', UatSlackAlert.severityDot('High'));
        System.assertEquals('🟡', UatSlackAlert.severityDot('Medium'));
        System.assertEquals('🟢', UatSlackAlert.severityDot('Low'));
        System.assertEquals('⚪', UatSlackAlert.severityDot(null));
        System.assertEquals('none', UatSlackAlert.summary(null));
        String longText = 'word '.repeat(60);
        String cut = UatSlackAlert.summary(longText);
        System.assert(cut.length() <= 150 && cut.endsWith('…'), cut);
        System.assertEquals('a b', UatSlackAlert.summary('a\n   b'));
    }

    @IsTest
    static void barColorFollowsPriority() {
        System.assertEquals('🟥🟥🟥🟥🟥🟥🟥🟥', UatSlackAlert.priorityBar('Blocker'));
        System.assertEquals('🟥🟥🟥🟥🟥🟥🟥🟥', UatSlackAlert.priorityBar('High'));
        System.assertEquals('🟧🟧🟧🟧🟧🟧🟧🟧', UatSlackAlert.priorityBar('Medium'));
        System.assertEquals('🟩🟩🟩🟩🟩🟩🟩🟩', UatSlackAlert.priorityBar('Low'));
        System.assertEquals('⬜⬜⬜⬜⬜⬜⬜⬜', UatSlackAlert.priorityBar(null));
    }

    @IsTest
    static void silentWhenDisabled() {
        UatSlackAlert.enabledOverride = false;
        SlackMock mock = new SlackMock();
        Test.setMock(HttpCalloutMock.class, mock);
        Test.startTest();
        insert item();
        Test.stopTest();
        System.assertEquals(0, mock.calls);
    }

    @IsTest
    static void slackErrorNeverBlocks() {
        UatSlackAlert.enabledOverride = true;
        Test.setMock(HttpCalloutMock.class, new FailingMock());
        Test.startTest();
        UAT_Feedback__c f = item();
        insert f;
        Test.stopTest();
        System.assertEquals(1, [SELECT COUNT() FROM UAT_Feedback__c WHERE Id = :f.Id]);
    }

    private class FailingMock implements HttpCalloutMock {
        public HttpResponse respond(HttpRequest req) {
            throw new CalloutException('Slack is down');
        }
    }
}
