// The cases of cod-risk.e2e-spec.ts with STATE_BACKEND=database (P12-R.2): SMS codes with their cooldown and daily
// caps, and the step-ups of the settings in StateEntry rows instead of Redis.
import '../helpers/database-state-backend';
import './cod-risk.e2e-spec';
