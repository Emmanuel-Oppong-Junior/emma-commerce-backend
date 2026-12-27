// The cases of sign-in-lockout.e2e-spec.ts with STATE_BACKEND=database (P12-R.2): sign-in attempt counters, the across-
// network gate, known networks and lockout notices in StateEntry rows instead of Redis.
import '../helpers/database-state-backend';
import './sign-in-lockout.e2e-spec';
