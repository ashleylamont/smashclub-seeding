import { startDevHarness } from './devServer';

const harness = await startDevHarness({ sandbox: true });
let stopping = false;
const stop = async () => {
  if (stopping) return;
  stopping = true;
  await harness.close();
};
process.once('SIGTERM', () => void stop());
process.once('SIGINT', () => void stop());
