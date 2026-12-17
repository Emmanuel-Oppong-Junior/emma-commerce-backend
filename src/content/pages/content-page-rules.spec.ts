import { contentPageBodyProblem, contentPagePath, MAX_PAGE_BODY_LENGTH } from './content-page-rules';

describe('contentPagePath', () => {
  it('keeps an internal path without its trailing slash', () => {
    expect(contentPagePath('/terms/')).toEqual({ path: '/terms' });
    expect(contentPagePath('/help/delivery')).toEqual({ path: '/help/delivery' });
  });

  it.each(['terms', '//evil.example', '/terms?x=1', '/terms#top', '/te rms', 'https://shop.example/terms', '/'])(
    'refuses %j',
    (path) => {
      expect(contentPagePath(path).problem).toEqual(expect.any(String));
    },
  );
});

describe('contentPageBodyProblem', () => {
  it('accepts markdown with internal and https links, longer than a homepage section', () => {
    const body = `# Returns\n\nSee [delivery](/delivery) and [the Act](https://example.gov.gh/act).\n\n${'x'.repeat(10_000)}`;
    expect(contentPageBodyProblem(body)).toBeNull();
  });

  it.each([
    ['an empty body', '', 'needs a body'],
    ['HTML', '<script>alert(1)</script>', 'HTML'],
    ['an image', '![logo](https://example.com/a.png)', 'images'],
    ['a javascript: link', '[click](javascript:alert(1))', 'internal path or an https URL'],
    ['an over-long body', 'x'.repeat(MAX_PAGE_BODY_LENGTH + 1), `longer than ${MAX_PAGE_BODY_LENGTH}`],
  ])('refuses %s', (_label, body, problem) => {
    expect(contentPageBodyProblem(body)).toContain(problem);
  });
});
