// The cases of sms-notifications.e2e-spec.ts with STATE_BACKEND=database (P12-R.2): SMS codes and the sent markers of
// the notification jobs in StateEntry rows instead of Redis.
import '../helpers/database-state-backend';
import './sms-notifications.e2e-spec';
