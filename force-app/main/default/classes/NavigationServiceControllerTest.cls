@IsTest
private class NavigationServiceControllerTest {
    @IsTest
    static void testGetObjectNameFromRecordId() {
        // No record is created: a client's validation rules, required fields or triggers on a
        // standard object would fail the insert. The running user's Id is always there.
        String objectName = NavigationServiceController.getObjectNameFromRecordId(UserInfo.getUserId());
        System.assertEquals('User', objectName, 'Should return User for a User record ID');
        
        // Test invalid record ID
        String invalidResult = NavigationServiceController.getObjectNameFromRecordId('invalid');
        System.assertEquals(null, invalidResult, 'Should return null for invalid ID');
        
        // Test null record ID
        String nullResult = NavigationServiceController.getObjectNameFromRecordId(null);
        System.assertEquals(null, nullResult, 'Should return null for null ID');
    }
}