// The cases of guest-checkout.e2e-spec.ts with STATE_BACKEND=database (P12-R.2): a guest's SMS codes, link requests per
// order and day, and velocity counters in StateEntry rows instead of Redis.
import '../helpers/database-state-backend';
import './guest-checkout.e2e-spec';
