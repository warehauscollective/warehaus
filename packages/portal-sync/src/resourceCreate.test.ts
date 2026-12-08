import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mapNotionSharedResource } from './mappers';
import {
  RESOURCE_CREATE_TYPE,
  asResourceCreateProperties,
  buildResourceCreateProperties,
  decideResourceCreateDedupe,
  resourceCreateConvexFields,
  resourceCreateDefaultTitle,
  resourceCreateEnqueueError,
  resourceCreateExternalId,
  resourceCreateFieldErrors,
  resourceCreatePageRequest,
  toNotionResourceCreateProperties,
} from './resourceCreate';
import { resourceCreateIdempotencyKey } from './outbox';
import { validatePropertyPatch, validateWriteback } from './writeback';

const PROJECT_ID = '2a8b1c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
const CLIENT_ID = '5165ca6e-352e-45af-8918-98779fd76e61';

const base = {
  title: '  Brand guidelines  ',
  url: 'https://example.com/brand',
  description: 'The latest PDF',
  projectNotionPageId: PROJECT_ID,
  clientNotionPageId: CLIENT_ID,
  publish: false,
  externalId: 'wh_res_abc123',
};

describe('buildResourceCreateProperties', () => {
  it('builds the Shared Resources properties for a link', () => {
    const built = buildResourceCreateProperties(base);
    assert.equal(built.ok, true);
    if (!built.ok) return;
    assert.deepEqual(built.properties, {
      Name: 'Brand guidelines',
      URL: 'https://example.com/brand',
      Description: 'The latest PDF',
      Type: 'Link',
      Project: [PROJECT_ID],
      Client: [CLIENT_ID],
      'Publish to Warehaus': false,
      Source: 'portal',
      'External ID': 'wh_res_abc123',
    });
  });

  it('omits Description when it is blank', () => {
    const built = buildResourceCreateProperties({ ...base, description: '   ' });
    assert.equal(built.ok, true);
    if (built.ok) assert.equal('Description' in built.properties, false);
  });

  it('keeps Publish to Warehaus as passed', () => {
    const built = buildResourceCreateProperties({ ...base, publish: true });
    assert.equal(built.ok && built.properties['Publish to Warehaus'], true);
  });

  it('names a blank title after the link host', () => {
    const built = buildResourceCreateProperties({ ...base, title: '   ', url: 'https://www.example.com/brand' });
    assert.equal(built.ok && built.properties.Name, 'example.com');
  });

  it('needs a link when there is no file', () => {
    const built = buildResourceCreateProperties({ ...base, url: '  ' });
    assert.deepEqual(built, { ok: false, errors: ['Add a link or a file'] });
  });

  for (const url of ['ftp://example.com/x', 'javascript:alert(1)', 'example.com', 'mailto:a@b.co']) {
    it(`rejects the URL ${JSON.stringify(url)}`, () => {
      const built = buildResourceCreateProperties({ ...base, url });
      assert.equal(built.ok, false);
      if (!built.ok) assert.deepEqual(built.errors, ['URL must start with http:// or https://']);
    });
  }

  it('accepts http as well as https', () => {
    assert.equal(buildResourceCreateProperties({ ...base, url: 'http://example.com' }).ok, true);
  });

  it('rejects a Notion or S3 URL', () => {
    const built = buildResourceCreateProperties({ ...base, url: 'https://www.notion.so/page' });
    assert.equal(built.ok, false);
  });

  it('needs real Notion pages for the project and the client', () => {
    const built = buildResourceCreateProperties({
      ...base,
      projectNotionPageId: 'portal-project:wh_prj_x',
      clientNotionPageId: 'seed-org',
    });
    assert.deepEqual(built, { ok: false, errors: ['Project must be a Notion page', 'Client must be a Notion page'] });
  });

  it('rejects an External ID without the wh_res_ prefix', () => {
    const built = buildResourceCreateProperties({ ...base, externalId: 'wh_prj_abc' });
    assert.deepEqual(built, { ok: false, errors: ['External ID must start with wh_res_'] });
  });
});

describe('resourceCreateDefaultTitle', () => {
  it('uses the first file name, then the link host', () => {
    assert.equal(resourceCreateDefaultTitle('https://docs.example.com/x', ' Brand guide.pdf '), 'Brand guide.pdf');
    assert.equal(resourceCreateDefaultTitle('https://www.example.com/x'), 'example.com');
    assert.equal(resourceCreateDefaultTitle('', 'logo.png'), 'logo.png');
  });

  it('is empty with no file and no valid link', () => {
    assert.equal(resourceCreateDefaultTitle(''), '');
    assert.equal(resourceCreateDefaultTitle('not a link'), '');
    assert.equal(resourceCreateDefaultTitle(undefined), '');
  });
});

describe('resourceCreateFieldErrors', () => {
  const fields = { title: '', description: '', externalId: 'wh_res_abc123' };

  it('accepts a blank title with a URL', () => {
    assert.deepEqual(resourceCreateFieldErrors({ ...fields, url: 'https://example.com/a' }), []);
  });

  it('accepts a blank title and no URL with a file', () => {
    assert.deepEqual(resourceCreateFieldErrors({ ...fields, url: '', fileCount: 1, firstFileName: 'logo.png' }), []);
  });

  it('errors with neither a link nor a file', () => {
    assert.deepEqual(resourceCreateFieldErrors({ ...fields, url: '' }), ['Add a link or a file']);
    assert.deepEqual(resourceCreateFieldErrors({ ...fields }), ['Add a link or a file']);
  });

  it('errors on an invalid URL, even with a file', () => {
    assert.deepEqual(resourceCreateFieldErrors({ ...fields, url: 'example.com' }), ['URL must start with http:// or https://']);
    assert.deepEqual(resourceCreateFieldErrors({ ...fields, url: 'example.com', fileCount: 2 }), [
      'URL must start with http:// or https://',
    ]);
  });
});

describe('resource create payload', () => {
  const properties = (() => {
    const built = buildResourceCreateProperties(base);
    assert.ok(built.ok);
    return built.properties;
  })();

  it('every property name is on the Shared Resources allowlist', () => {
    assert.deepEqual(validatePropertyPatch({ database: 'sharedResources', properties }), { ok: true, properties });
  });

  it('Link is an accepted resource Type', () => {
    const result = validateWriteback({
      database: 'sharedResources',
      properties: { ...properties, 'Publish to Warehaus': false },
      actor: 'staff',
    });
    assert.equal(result.ok, true, result.ok ? '' : result.errors.join('; '));
  });

  it('the enqueue check accepts the payload and refuses extras and gaps', () => {
    assert.equal(resourceCreateEnqueueError(properties), null);
    assert.equal(resourceCreateEnqueueError({ ...properties, File: 'x' }), 'File is not part of resource create');
    const { URL: _url, ...noUrl } = properties;
    assert.equal(resourceCreateEnqueueError(noUrl), 'URL must start with http:// or https://');
    const { Project: _project, ...noProject } = properties;
    assert.equal(resourceCreateEnqueueError(noProject), 'Project is required');
    const { Client: _client, ...noClient } = properties;
    assert.equal(resourceCreateEnqueueError(noClient), 'Client is required');
    assert.equal(resourceCreateEnqueueError({ ...properties, Source: 'notion' }), 'Source must be portal');
    assert.equal(resourceCreateEnqueueError({ ...properties, Name: '' }), 'Name is required');
  });

  it('round-trips through the typed shape', () => {
    assert.deepEqual(asResourceCreateProperties(properties), properties);
    assert.equal(asResourceCreateProperties({ ...properties, Type: 'PDF' }), null);
  });

  it('builds the Notion page body', () => {
    const request = resourceCreatePageRequest('source-1', properties);
    assert.deepEqual(request.parent, { type: 'data_source_id', data_source_id: 'source-1' });
    assert.deepEqual(request.properties, toNotionResourceCreateProperties(properties));
    assert.deepEqual(request.properties.URL, { url: 'https://example.com/brand' });
    assert.deepEqual(request.properties.Type, { select: { name: RESOURCE_CREATE_TYPE } });
    assert.deepEqual(request.properties.Project, { relation: [{ id: PROJECT_ID }] });
    assert.deepEqual(request.properties['Publish to Warehaus'], { checkbox: false });
  });

  it('the pull maps the created page back to the same fields', () => {
    const notionProps = toNotionResourceCreateProperties({ ...properties, 'Publish to Warehaus': true });
    const mapped = mapNotionSharedResource('page-1', {
      ...notionProps,
      URL: { type: 'url', url: properties.URL },
      Type: { type: 'select', select: { name: 'Link' } },
      Name: { type: 'title', title: [{ plain_text: 'Brand guidelines' }] },
    });
    const row = mapped.row;
    assert.ok(row && row.database === 'sharedResources');
    if (!row || row.database !== 'sharedResources') return;
    assert.equal(row.type, 'Link');
    assert.equal(row.url, properties.URL);
  });

  it('Convex fields follow the properties', () => {
    assert.deepEqual(resourceCreateConvexFields(properties), {
      title: 'Brand guidelines',
      url: 'https://example.com/brand',
      description: 'The latest PDF',
      type: 'Link',
      publishToWarehaus: false,
      archive: false,
      externalId: 'wh_res_abc123',
      source: 'portal',
    });
  });

  it('keys the outbox row by External ID', () => {
    assert.equal(resourceCreateIdempotencyKey('wh_res_abc123'), 'resource-create:wh_res_abc123');
    assert.match(resourceCreateExternalId('A1-b2'), /^wh_res_a1b2$/);
  });
});

describe('decideResourceCreateDedupe', () => {
  it('creates when nothing matches', () => {
    assert.deepEqual(decideResourceCreateDedupe({ hits: [], projectNotionPageId: PROJECT_ID }), { action: 'create' });
  });
  it('reuses a page on the same project', () => {
    const hits = [{ notionPageId: 'page-1', projectNotionIds: [PROJECT_ID.replace(/-/g, '')] }];
    assert.deepEqual(decideResourceCreateDedupe({ hits, projectNotionPageId: PROJECT_ID }), {
      action: 'reuse',
      notionPageId: 'page-1',
    });
  });
  it('rejects a page on another project', () => {
    const hits = [{ notionPageId: 'page-1', projectNotionIds: [CLIENT_ID] }];
    assert.equal(decideResourceCreateDedupe({ hits, projectNotionPageId: PROJECT_ID }).action, 'reject');
  });
});
