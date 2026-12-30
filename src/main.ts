import { telemetry } from './instrument';
import { selectProcessRole } from './process-role';
import { closeOnSignals, startProcess } from './process-start';

void startProcess(selectProcessRole(process.env.ROLE, process.argv), telemetry).then((app) =>
  closeOnSignals(app, telemetry),
);
