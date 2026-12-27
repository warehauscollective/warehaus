import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { join } from 'node:path';
import { DESIGN_CHECK_REASONS } from './designCheck.mjs';
import { bundledNpm, installCommand, installFailureCause, installFailureReason, npmCliFor } from './npm.mjs';

const NODE = '/Applications/Warehaus Portal.app/Contents/Resources/runner/bin/node';
const CLI = '/Applications/Warehaus Portal.app/Contents/Resources/runner/lib/node_modules/npm/bin/npm-cli.js';

describe('npm for installs', () => {
  it('finds npm-cli.js beside the Node binary, as the bundle and a nodejs.org Node lay it out', () => {
    assert.equal(join(npmCliFor(NODE)), CLI);
    assert.deepEqual(bundledNpm(NODE, (path) => path === CLI), { node: NODE, cli: CLI });
    assert.equal(bundledNpm(NODE, () => false), null);
  });

  it('runs an npm install as that Node and npm-cli.js, and anything else as written', () => {
    const npm = { node: NODE, cli: CLI };
    assert.deepEqual(installCommand(['npm', 'ci', '--no-audit'], npm), [NODE, CLI, 'ci', '--no-audit']);
    assert.deepEqual(installCommand(['bun', 'install'], npm), ['bun', 'install']);
    assert.deepEqual(installCommand(['npm', 'install'], null), ['npm', 'install']);
    assert.deepEqual(installCommand([], npm), []);
  });

  it('the design check names the cause of a failed install too', () => {
    // cli.mjs doDesignCheck builds its reason this way.
    assert.equal(
      installFailureReason(DESIGN_CHECK_REASONS.install, { command: NODE, code: 127, tail: '' }),
      `${DESIGN_CHECK_REASONS.install}: npm was not found`,
    );
    assert.equal(installFailureReason(DESIGN_CHECK_REASONS.install, { command: 'npm', code: 1, tail: '' }), DESIGN_CHECK_REASONS.install);
  });

  it('reads the cause from the end of the output', () => {
    const cause = (tail, code = 1, command = 'npm') => installFailureCause({ command, code, tail });
    assert.equal(cause('', 127, 'npm'), 'npm was not found');
    assert.equal(cause('env: npm: No such file or directory\n', 127, 'npm'), 'npm was not found');
    assert.equal(cause('', 127, 'bun'), 'bun was not found');
    assert.equal(cause('npm error code ERESOLVE\nnpm error ERESOLVE could not resolve'), 'npm could not resolve the dependencies (ERESOLVE)');
    assert.equal(cause('npm error `npm ci` can only install packages when your package.json and package-lock.json are in sync.'), 'package-lock.json is out of date with package.json');
    assert.equal(cause('npm error code ENOTFOUND\nnpm error network request to https://registry.npmjs.org/x failed'), 'the package registry could not be reached');
    assert.equal(cause('npm error code E404\nnpm error 404 Not Found - GET https://registry.npmjs.org/nope'), 'a package was not found in the registry');
    assert.equal(cause('npm error code ENOSPC\nnpm error nospc'), 'the disk is full');
    assert.equal(cause('npm error code EACCES\nnpm error syscall mkdir'), 'permission denied');
    // Otherwise the error line itself, without its code line or the log pointer.
    assert.equal(cause('npm error code ELIFECYCLE\nnpm error Missing script: "postinstall"\nnpm error A complete log of this run can be found in: /x.log'), 'Missing script: "postinstall"');
  });

  it('never repeats a token from the output', () => {
    const tail = 'npm error weird failure with token ghp_abcdefghijklmnopqrstuvwxyz0123456789\n';
    assert.equal(installFailureCause({ command: 'npm', code: 1, tail }).includes('ghp_abcdefghijklmnopqrstuvwxyz0123456789'), false);
  });
});
