import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { portalApiPrefixRoutes, portalApiRoutes } from '../http';
import { portalApiHttp } from '../portalApi';
import { DESIGN_SYSTEM_PROTOCOL, DESIGN_SYSTEM_PROTOCOL_VERSION } from './designSystemProtocol';
import { read as readContext } from '../projectContextApi';
import { memoryCtx } from './memoryCtx.testkit';
import { seedOrg, seedProject } from './seedRows.testkit';

describe('portalApiHttp', () => {
  it('rejects a missing bearer before any Convex call', async () => {
    const http = portalApiHttp as unknown as {
      invokeHttpAction: (request: Request) => Promise<Response>;
    };
    const response = await http.invokeHttpAction(new Request('https://portal.test/api/v1/tasks'));
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: 'Unauthorized' });
  });

  it('registers the staff catalog routes', () => {
    const paths = new Set(portalApiRoutes.map((route) => `${route.method} ${route.path}`));
    for (const route of [
      'GET /api/v1/session',
      'GET /api/v1/clients',
      'GET /api/v1/clients/item',
      'POST /api/v1/clients',
      'GET /api/v1/projects',
      'GET /api/v1/projects/item',
      'POST /api/v1/projects',
      'GET /api/v1/milestones/asks',
      'GET /api/v1/milestones/needs-peter',
      'POST /api/v1/milestones/attach',
      'POST /api/v1/milestones/detach',
      'GET /api/v1/context',
      'GET /api/v1/context/grilling',
      'GET /api/v1/context/design-system',
      'POST /api/v1/context/brief',
      'POST /api/v1/context/terms',
      'POST /api/v1/context/decisions',
    ]) {
      assert.equal(paths.has(route), true, route);
    }
    assert.deepEqual(portalApiPrefixRoutes, [{ pathPrefix: '/api/v1/milestones/', method: 'POST' }]);
  });

  it('serves the design-system protocol to a read token', async () => {
    const t = memoryCtx();
    const response = await t.callHttp(
      portalApiHttp,
      new Request('https://portal.test/api/v1/context/design-system', {
        headers: { authorization: 'Bearer whp_testtokenvalue0001' },
      }),
      {
        respond: (call) => {
          if (call.name.endsWith('consumeToken')) {
            return { ok: true, tokenId: 'apiTokens:token', name: 'grok-bot', scope: 'read' };
          }
          throw new Error(`unexpected call ${call.name}`);
        },
      },
    );
    assert.equal(response.status, 200);
    const body = (await response.json()) as { version: number; protocol: string };
    assert.deepEqual(body, { version: DESIGN_SYSTEM_PROTOCOL_VERSION, protocol: DESIGN_SYSTEM_PROTOCOL });
    assert.equal(body.version, 2);
    for (const name of ['Design System file', 'App file', 'Foundations', 'Primitives', 'Patterns', 'Templates', 'Screens', 'Proposals', 'Playground', 'Archive']) {
      assert.match(body.protocol, new RegExp(`\\*\\*${name}\\*\\*`), name);
    }
    assert.match(body.protocol, /Set up design system/);
    assert.match(body.protocol, /Agents never publish a library\. Peter does\./);
    assert.match(body.protocol, /GXimqkJADqq2Cprb0v3ZBT/);
    assert.match(body.protocol, /EOGTkBZsh9KglUqVHpP4cK/);
    // The one-file rules of version 1 (ADR-0012) are gone, and no project's own files are named.
    assert.doesNotMatch(
      body.protocol,
      /exactly one Figma file|nothing is published|do not publish the file|eight pages|Exploration|starter template|Atom\/|Molecule\/|Pattern\/|Portal Design System|Warehaus Studio/i,
    );
  });

  it('routes the Asks list with an optional person, and the old needs-peter path to Peter', async () => {
    const asked: Array<Record<string, unknown>> = [];
    const get = async (path: string) => {
      const t = memoryCtx();
      const response = await t.callHttp(
        portalApiHttp,
        new Request(`https://portal.test${path}`, { headers: { authorization: 'Bearer whp_testtokenvalue0001' } }),
        {
          respond: (call) => {
            if (call.name.endsWith('consumeToken')) {
              return { ok: true, tokenId: 'apiTokens:token', name: 'grok-bot', scope: 'read' };
            }
            asked.push({ name: call.name, ...(call.args as Record<string, unknown>) });
            return { status: 200, body: { items: [] } };
          },
        },
      );
      return response.status;
    };
    assert.equal(await get('/api/v1/milestones/asks'), 200);
    assert.equal(await get('/api/v1/milestones/asks?person=maya%40warehaus.test'), 200);
    assert.equal(await get('/api/v1/milestones/needs-peter'), 200);
    assert.equal(await get(`/api/v1/milestones/asks?person=${'a'.repeat(321)}`), 400);
    assert.deepEqual(
      asked.map(({ name, ...args }) => ({ list: String(name).endsWith('listOpenAsks'), args })),
      [
        { list: true, args: {} },
        { list: true, args: { person: 'maya@warehaus.test' } },
        { list: true, args: { person: 'peter', personOptional: true } },
      ],
    );
  });
  it('returns the project source links, in order, in the context body', async () => {
    const t = memoryCtx();
    const orgId = seedOrg(t, { slug: 'warehaus', companyName: 'Warehaus' });
    const projectId = seedProject(t, orgId, {
      name: 'Warehaus Portal',
      sourceLinks: [
        { id: 's1', url: 'https://www.figma.com/design/k/Studio', kind: 'figma', name: 'Warehaus Studio', note: 'Every Portal screen' },
        { id: 's2', url: 'https://docs.example.com/spec', kind: 'doc', name: 'Spec' },
      ],
    });
    const response = await t.callHttp(
      portalApiHttp,
      new Request(`https://portal.test/api/v1/context?projectId=${projectId}`, {
        headers: { authorization: 'Bearer whp_testtokenvalue0001' },
      }),
      {
        respond: (call) => {
          if (call.name.endsWith('consumeToken')) {
            return { ok: true, tokenId: 'apiTokens:token', name: 'claude', scope: 'read' };
          }
          if (call.name.endsWith('projectContextApi:read') || call.name.endsWith('projectContextApi.read')) {
            return t.call(readContext, call.args);
          }
          return undefined;
        },
      },
    );
    assert.equal(response.status, 200);
    const body = (await response.json()) as { projectName: string; sourceLinks: unknown };
    assert.equal(body.projectName, 'Warehaus Portal');
    assert.deepEqual(body.sourceLinks, [
      { url: 'https://www.figma.com/design/k/Studio', kind: 'figma', name: 'Warehaus Studio', note: 'Every Portal screen' },
      { url: 'https://docs.example.com/spec', kind: 'doc', name: 'Spec' },
    ]);
  });
});
