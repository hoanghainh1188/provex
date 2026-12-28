// The platform's release version, as the root `package.json` names it: one number for the API,
// the CLI and the dashboard (task V07, QUESTIONS #401). `GET /v1/me` returns it
// (`platform_version`), `adlc --version` prints it, `adlc doctor` compares the two. A test keeps
// it equal to `package.json`: change both for a release (#9).
export const PLATFORM_VERSION = '0.0.0';
