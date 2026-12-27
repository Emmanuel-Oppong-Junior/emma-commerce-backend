// The cases of mfa.e2e-spec.ts with STATE_BACKEND=database (P12-R.2): step-up verifications and second-factor attempt
// counters in StateEntry rows instead of Redis.
import '../helpers/database-state-backend';
import './mfa.e2e-spec';
