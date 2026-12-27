// The cases of auth.e2e-spec.ts with STATE_BACKEND=database (P12-R.2): session revocations and generations (sign-out,
// password change, refresh-token reuse) in StateEntry rows instead of Redis.
import '../helpers/database-state-backend';
import './auth.e2e-spec';
