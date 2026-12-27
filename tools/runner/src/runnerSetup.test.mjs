import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  BRANCH_PREVIEW,
  loadRunnerSetup,
  parseRecipe,
  pickPort,
  RECIPE_PATH,
  readRunnerSetup,
  resolveSetup,
  runnerSecretsPath,
  setupPort,
} from './runnerSetup.mjs';

const VISIT = 'thevisitapp/visit-social';
const PORTAL = 'warehauscollective/warehaus';

const visitRecipe = {
  folder: 'apps/web',
  install: 'bun install',
  start: 'bun run dev --port {port}',
  url: 'http://127.0.0.1:{port}/',
  env: { NEXT_PUBLIC_API_URL: 'https://api.example.test', NEXT_PUBLIC_SITE_URL: 'http://127.0.0.1:{port}' },
  secrets: ['SUPABASE_SERVICE_ROLE_KEY'],
};

const portalRecipe = {
  install: 'npm install',
  start: 'node scripts/dev-app.mjs portal',
  url: 'http://127.0.0.1:{port}/',
  env: {
    CONVEX_DEPLOYMENT: 'dev:graceful-mastiff-960',
    NEXT_PUBLIC_CONVEX_URL: 'https://graceful-mastiff-960.convex.cloud',
    NEXT_PUBLIC_CONVEX_SITE_URL: 'https://graceful-mastiff-960.convex.site',
    SITE_URL: 'http://127.0.0.1:{port}',
  },
  designCheck: { port: 3110, themeStorage: 'warehaus-theme' },
};

const LEGACY = [
  'CONVEX_DEPLOYMENT=dev:graceful-mastiff-960',
  'NEXT_PUBLIC_CONVEX_URL=https://graceful-mastiff-960.convex.cloud',
  'SITE_URL=http://localhost:3100',
  'DESIGN_CHECK_EMAIL=staff@example.test',
  'DESIGN_CHECK_PASSWORD=pw',
].join('\n');

const json = (value) => JSON.stringify(value);

describe('runner setup paths', () => {
  it('keeps the Runner secrets in the runner home, one file per repository', () => {
    assert.equal(runnerSecretsPath('/home/runner', VISIT), '/home/runner/setup/thevisitapp/visit-social.env');
    assert.equal(runnerSecretsPath('/home/runner', 'Owner/Repo'), '/home/runner/setup/owner/repo.env');
    assert.equal(runnerSecretsPath('/home/runner', '../etc'), null);
    assert.equal(RECIPE_PATH, '.warehaus/runner.json');
  });

  it('reads the recipe from the worktree and the secrets and the old file from the home', () => {
    const files = {
      '/w/.warehaus/runner.json': json(visitRecipe),
      '/h/setup/thevisitapp/visit-social.env': 'SUPABASE_SERVICE_ROLE_KEY=s3cret\n',
    };
    const read = loadRunnerSetup('/h', VISIT, '/w', (path) => files[path] ?? null);
    assert.equal(read.ok, true);
    assert.equal(read.source, 'recipe');
    assert.equal(read.setup.env.SUPABASE_SERVICE_ROLE_KEY, 's3cret');
  });
});

describe('the Setup recipe', () => {
  it('reads every field, with defaults', () => {
    const { recipe } = parseRecipe(json({ start: 'npm run dev', url: 'http://localhost:{port}/' }));
    assert.equal(recipe.folder, '.');
    assert.deepEqual(recipe.install, []);
    assert.deepEqual(recipe.start, ['npm', 'run', 'dev']);
    assert.deepEqual(recipe.secrets, []);
    assert.equal(recipe.noPreview, false);
    assert.equal(recipe.designCheck.url, null);
    assert.equal(recipe.designCheck.signInPath, '/api/auth/sign-in/email');
  });

  it('needs no start or URL when the project has no preview', () => {
    const read = parseRecipe(json({ noPreview: true, designCheck: { url: BRANCH_PREVIEW } }));
    assert.equal(read.ok, true);
    assert.equal(read.recipe.noPreview, true);
  });

  it('refuses what it cannot use, and says which field', () => {
    const cases = [
      ['not json', /not valid JSON/],
      [json([]), /not a JSON object/],
      [json({ ...visitRecipe, prot: 1 }), /does not know/],
      [json({ ...visitRecipe, start: '' }), /start is missing/],
      [json({ ...visitRecipe, url: 'http://127.0.0.1:3000/' }), /has no \{port\}/],
      [json({ ...visitRecipe, url: 'https://example.test:{port}/' }), /local address/],
      [json({ ...visitRecipe, url: 'http://127.0.0.1:{port}/login' }), /local address/],
      [json({ ...visitRecipe, folder: '../other' }), /folder/],
      [json({ ...visitRecipe, folder: '/etc' }), /folder/],
      [json({ ...visitRecipe, env: { 'bad-name': 'x' } }), /env has a name/],
      [json({ ...visitRecipe, env: { A: 1 } }), /env A is a string/],
      [json({ ...visitRecipe, secrets: 'KEY' }), /secrets is a list/],
      [json({ ...visitRecipe, secrets: ['NEXT_PUBLIC_API_URL'] }), /both env and secrets/],
      [json({ ...visitRecipe, noPreview: 'yes' }), /noPreview/],
      [json({ ...visitRecipe, designCheck: { url: 'ftp://x' } }), /designCheck\.url/],
      [json({ ...visitRecipe, designCheck: { port: 80 } }), /designCheck\.port/],
      [json({ ...visitRecipe, designCheck: { signInPath: '//evil.test' } }), /signInPath/],
      [json({ ...visitRecipe, designCheck: { colour: 'x' } }), /does not know/],
    ];
    for (const [text, error] of cases) {
      const read = parseRecipe(text);
      assert.equal(read.ok, false, text);
      assert.match(read.error, error, text);
      assert.match(read.error, /^\.warehaus\/runner\.json: /);
    }
  });

  it('refuses production in any field, for every repository', () => {
    for (const recipe of [
      { ...visitRecipe, env: { CONVEX_URL: 'https://unique-turtle-383.convex.cloud' } },
      { ...visitRecipe, start: 'npx convex dev --deployment unique-turtle-383' },
      { noPreview: true, designCheck: { url: 'https://unique-turtle-383.convex.site' } },
    ]) {
      const read = readRunnerSetup({ repo: VISIT, recipeText: json(recipe) });
      assert.equal(read.ok, false);
      assert.equal(read.problem, 'refused');
      assert.match(read.error, /names production unique-turtle-383/);
    }
  });
});

describe('the Runner setup', () => {
  it('joins the recipe and the named secrets, and nothing else from the secrets file', () => {
    const read = readRunnerSetup({ repo: VISIT, recipeText: json(visitRecipe), secretsText: 'SUPABASE_SERVICE_ROLE_KEY=s3cret\nOTHER=x\n' });
    assert.equal(read.ok, true);
    assert.equal(read.setup.repo, VISIT);
    assert.equal(read.setup.preview, true);
    assert.equal(read.setup.folder, 'apps/web');
    assert.deepEqual(read.setup.env, { NEXT_PUBLIC_API_URL: 'https://api.example.test', NEXT_PUBLIC_SITE_URL: 'http://127.0.0.1:{port}', SUPABASE_SERVICE_ROLE_KEY: 's3cret' });
    assert.equal(read.setup.designCheck.kind, 'local');
  });

  it('names the recipe when there is none, and every missing secret key with the file to fill in', () => {
    assert.deepEqual(readRunnerSetup({ repo: VISIT, secretsPath: '/h/setup/thevisitapp/visit-social.env' }), {
      ok: false,
      problem: 'recipe',
      error: 'The repository has no Setup recipe (.warehaus/runner.json on the milestone branch)',
      missing: [],
      secretsPath: '/h/setup/thevisitapp/visit-social.env',
    });
    const recipe = { ...visitRecipe, secrets: ['A_KEY', 'B_KEY'] };
    for (const secretsText of [null, 'A_KEY=\n', '# B_KEY=x\n']) {
      const read = readRunnerSetup({ repo: VISIT, recipeText: json(recipe), secretsText, secretsPath: '/s.env' });
      assert.equal(read.ok, false);
      assert.equal(read.problem, 'secrets');
      assert.deepEqual(read.missing, ['A_KEY', 'B_KEY']);
      assert.equal(read.secretsPath, '/s.env');
    }
  });

  it('never repeats a secret value in a message', () => {
    const read = readRunnerSetup({ repo: VISIT, recipeText: json(visitRecipe), secretsText: 'SUPABASE_SERVICE_ROLE_KEY=unique-turtle-383-key\n' });
    assert.equal(read.ok, false);
    assert.match(read.error, /in SUPABASE_SERVICE_ROLE_KEY/);
    assert.equal(read.error.includes('-key'), false);
  });

  it('takes the design check sign-in from the secrets, both or neither, and keeps it out of the env', () => {
    const recipe = { ...visitRecipe, secrets: ['SUPABASE_SERVICE_ROLE_KEY', 'DESIGN_CHECK_EMAIL', 'DESIGN_CHECK_PASSWORD'] };
    const secrets = 'SUPABASE_SERVICE_ROLE_KEY=s\nDESIGN_CHECK_EMAIL=staff@example.test\nDESIGN_CHECK_PASSWORD=pw\n';
    const read = readRunnerSetup({ repo: VISIT, recipeText: json(recipe), secretsText: secrets });
    assert.equal(read.setup.designCheck.email, 'staff@example.test');
    assert.equal(read.setup.designCheck.password, 'pw');
    assert.equal('DESIGN_CHECK_PASSWORD' in read.setup.env, false);
    const half = readRunnerSetup({ repo: VISIT, recipeText: json(visitRecipe), secretsText: 'SUPABASE_SERVICE_ROLE_KEY=s\nDESIGN_CHECK_EMAIL=a@b.test\n' });
    assert.equal(half.ok, false);
    assert.match(half.error, /both DESIGN_CHECK_EMAIL and DESIGN_CHECK_PASSWORD/);
  });

  it('picks the design check target: local preview, a fixed URL, the branch preview, or none', () => {
    const target = (recipe) => readRunnerSetup({ repo: VISIT, recipeText: json(recipe) }).setup.designCheck;
    assert.equal(target({ start: 'x', url: 'http://localhost:{port}/' }).kind, 'local');
    assert.deepEqual(
      { kind: target({ noPreview: true, designCheck: { url: 'https://visit.example.test/app?x=1' } }).kind, url: target({ noPreview: true, designCheck: { url: 'https://visit.example.test/app?x=1' } }).url },
      { kind: 'url', url: 'https://visit.example.test' },
    );
    assert.equal(target({ noPreview: true, designCheck: { url: BRANCH_PREVIEW } }).kind, BRANCH_PREVIEW);
    assert.equal(target({ noPreview: true }).kind, 'none');
    assert.equal(readRunnerSetup({ repo: VISIT, recipeText: json({ noPreview: true }) }).setup.preview, false);
  });
});

describe('the Portal guard', () => {
  it('passes the Portal recipe on shared dev with no secrets file', () => {
    const read = readRunnerSetup({ repo: PORTAL, recipeText: json(portalRecipe) });
    assert.equal(read.ok, true);
    assert.equal(read.setup.designCheck.port, 3110);
  });

  it('holds for the Portal whatever its recipe says: shared dev graceful-mastiff-960 only', () => {
    const cases = [
      { ...portalRecipe, env: { ...portalRecipe.env, CONVEX_DEPLOYMENT: 'dev:other-dev-123' } },
      { ...portalRecipe, env: { ...portalRecipe.env, NEXT_PUBLIC_CONVEX_URL: 'https://happy-otter-1.convex.cloud' } },
      { ...portalRecipe, env: { NEXT_PUBLIC_CONVEX_URL: 'https://graceful-mastiff-960.convex.cloud' } },
      { ...portalRecipe, designCheck: { url: 'https://warehaus-portal.vercel.app' } },
    ];
    for (const recipe of cases) {
      const read = readRunnerSetup({ repo: PORTAL, recipeText: json(recipe) });
      assert.equal(read.ok, false, json(recipe));
      assert.equal(read.problem, 'refused');
      assert.equal(read.error.includes('happy-otter'), false);
    }
    // A secret is checked too.
    const secret = readRunnerSetup({ repo: PORTAL, recipeText: json({ ...portalRecipe, secrets: ['CONVEX_SITE_URL'] }), secretsText: 'CONVEX_SITE_URL=https://happy-otter-1.convex.site\n' });
    assert.equal(secret.ok, false);
    // Another repository may use its own Convex.
    assert.equal(readRunnerSetup({ repo: VISIT, recipeText: json(cases[1]) }).ok, true);
  });
});

describe('the old design check file, for one release', () => {
  it('is read when the recipe is missing', () => {
    const read = readRunnerSetup({ repo: PORTAL, legacyText: LEGACY });
    assert.equal(read.ok, true);
    assert.equal(read.source, 'legacy');
    assert.equal(read.setup.url, 'http://127.0.0.1:3110/');
    assert.equal(read.setup.port, 3110);
    assert.deepEqual(read.setup.start, ['node', 'scripts/dev-app.mjs', 'portal']);
    assert.equal(read.setup.designCheck.email, 'staff@example.test');
    assert.equal(read.setup.designCheck.themeStorage, 'warehaus-theme');
  });

  it('is read when the recipe names a secret this Mac does not have yet', () => {
    const read = readRunnerSetup({ repo: PORTAL, recipeText: json({ ...portalRecipe, secrets: ['BETTER_AUTH_SECRET'] }), legacyText: LEGACY });
    assert.equal(read.source, 'legacy');
  });

  it('is not read when the recipe is refused, and keeps its own production guard', () => {
    assert.equal(readRunnerSetup({ repo: PORTAL, recipeText: 'nope', legacyText: LEGACY }).ok, false);
    const old = readRunnerSetup({ repo: PORTAL, legacyText: 'CONVEX_DEPLOYMENT=prod:unique-turtle-383' });
    assert.equal(old.ok, false);
    assert.equal(old.problem, 'refused');
  });

  it('gives way to a complete Runner setup', () => {
    assert.equal(readRunnerSetup({ repo: PORTAL, recipeText: json(portalRecipe), legacyText: LEGACY }).source, 'recipe');
  });

  it('still lends its design check sign-in when the Runner secrets have none', () => {
    const lent = readRunnerSetup({ repo: PORTAL, recipeText: json(portalRecipe), legacyText: LEGACY });
    assert.equal(lent.setup.designCheck.email, 'staff@example.test');
    assert.equal(lent.setup.designCheck.password, 'pw');
    assert.equal('DESIGN_CHECK_PASSWORD' in lent.setup.env, false);
    const own = readRunnerSetup({ repo: PORTAL, recipeText: json(portalRecipe), secretsText: 'DESIGN_CHECK_EMAIL=host@example.test\nDESIGN_CHECK_PASSWORD=pw2\n', legacyText: LEGACY });
    assert.equal(own.setup.designCheck.email, 'host@example.test');
  });
});

describe("the warehaus repository's own Setup recipe", () => {
  const committed = readFileSync(new URL('../../../.warehaus/runner.json', import.meta.url), 'utf8');

  it('previews a fresh clone on shared dev with no Runner secrets and no .env.local', () => {
    const read = readRunnerSetup({ repo: PORTAL, recipeText: committed });
    assert.equal(read.ok, true, read.error);
    assert.equal(read.source, 'recipe');
    assert.equal(read.setup.preview, true);
    const run = resolveSetup(read.setup, 3101, '/tmp/clone');
    assert.equal(run.url, 'http://localhost:3101');
    assert.equal(run.env.PORTAL_PORT, '3101');
    assert.equal(run.env.CONVEX_DEPLOYMENT, 'dev:graceful-mastiff-960');
    assert.equal(run.env.NEXT_PUBLIC_CONVEX_URL, 'https://graceful-mastiff-960.convex.cloud');
  });

  it('holds nothing secret and never names production', () => {
    const recipe = JSON.parse(committed);
    assert.deepEqual(recipe.secrets ?? [], []);
    assert.equal(committed.includes('unique-turtle-383'), false);
    for (const key of Object.keys(recipe.env ?? {})) assert.match(key, /^(CONVEX_DEPLOYMENT|NEXT_PUBLIC_[A-Z_]+)$/);
  });

  it('pins the design check to the port the Portal sign-in trusts', () => {
    const read = readRunnerSetup({ repo: PORTAL, recipeText: committed });
    assert.equal(read.setup.designCheck.kind, 'local');
    assert.equal(read.setup.designCheck.port, 3110);
    assert.equal(read.setup.designCheck.themeStorage, 'warehaus-theme');
  });
});

describe('running the setup', () => {
  it('fills the port into the commands, the URL and the env, and runs in the app folder', () => {
    const { setup } = readRunnerSetup({ repo: VISIT, recipeText: json(visitRecipe), secretsText: 'SUPABASE_SERVICE_ROLE_KEY=s\n' });
    const run = resolveSetup(setup, 3207, '/w');
    assert.equal(run.cwd, '/w/apps/web');
    assert.deepEqual(run.install, ['bun', 'install']);
    assert.deepEqual(run.start, ['bun', 'run', 'dev', '--port', '3207']);
    assert.equal(run.url, 'http://127.0.0.1:3207');
    assert.equal(run.env.NEXT_PUBLIC_SITE_URL, 'http://127.0.0.1:3207');
    assert.equal(run.env.PORT, '3207');
    assert.equal(run.env.PORTAL_PORT, '3207');
    assert.equal(run.env.SUPABASE_SERVICE_ROLE_KEY, 's');
  });

  it('uses a fixed port when the setup has one, else the one the runner picked', () => {
    const portal = readRunnerSetup({ repo: PORTAL, recipeText: json(portalRecipe) }).setup;
    assert.equal(setupPort(portal, 3201, { designCheck: true }), 3110);
    assert.equal(setupPort(portal, 3101), 3101);
    const legacy = readRunnerSetup({ repo: PORTAL, legacyText: LEGACY }).setup;
    assert.equal(setupPort(legacy, 3201), 3110);
    assert.equal(resolveSetup(legacy, 3110, '/w').cwd, '/w');
    assert.equal(resolveSetup(legacy, 3110, '/w').env.SITE_URL, 'http://127.0.0.1:3110');
  });

  it('picks the first free port', async () => {
    const busy = new Set([3200, 3201]);
    assert.equal(await pickPort(async (port) => busy.has(port)), 3202);
    assert.equal(await pickPort(async () => true, 3200, 3201), null);
  });
});
