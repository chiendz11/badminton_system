import http from 'k6/http';
import { check, group, sleep } from 'k6';

const BASE_URL = __ENV.BASE_URL || 'https://chienqtdemodeploy.app';

export const options = {
  stages: [
    { duration: '20s', target: 20 },
    { duration: '40s', target: 50 },
    { duration: '40s', target: 100 },
    { duration: '20s', target: 0 },
  ],
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<500', 'p(99)<1200'],
  },
};

export default function () {
  group('S1_Browse_And_Search', () => {
    const gqlRes = http.post(
      `${BASE_URL}/graphql`,
      JSON.stringify({ query: '{ centers { id name } }' }),
      { headers: { 'Content-Type': 'application/json' }, tags: { endpoint: 'graphql_centers' } },
    );
    check(gqlRes, {
      'graphql centers 200': (r) => r.status === 200,
      'graphql no errors': (r) => {
        try {
          return !JSON.parse(r.body).errors;
        } catch {
          return false;
        }
      },
    });

    const newsRes = http.get(`${BASE_URL}/api/content/news`, {
      tags: { endpoint: 'content_news' },
    });
    check(newsRes, { 'content news 200': (r) => r.status === 200 });
  });

  sleep(0.5);
}
