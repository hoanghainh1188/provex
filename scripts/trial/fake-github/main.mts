// Usage: node scripts/trial/fake-github/main.mts <bare repository>   (up.sh starts it)
import { createFakeGitHub } from './server.mts';

const PORT = 8070;

const remote = process.argv[2];
if (!remote) {
  console.error('usage: main.mts <bare repository>');
  process.exit(2);
}
createFakeGitHub({ remote, log: (line) => console.log(line) }).listen(PORT, '127.0.0.1', () => {
  console.log(`fake GitHub on http://127.0.0.1:${PORT}, pushes go to ${remote}`);
});
