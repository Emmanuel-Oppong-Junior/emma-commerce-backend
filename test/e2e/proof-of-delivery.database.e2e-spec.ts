// The cases of proof-of-delivery.e2e-spec.ts with STATE_BACKEND=database (P12-R.2): delivery codes with their wrong-
// entry lock, and the sent markers of their SMS in StateEntry rows instead of Redis.
import '../helpers/database-state-backend';
import './proof-of-delivery.e2e-spec';
