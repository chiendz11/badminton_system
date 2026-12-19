import http from 'k6/http';
import { check, sleep } from 'k6';

// S3: Mixed Peak Traffic (60% Browse/Availability, 25% Content, 15% GraphQL Health/Read)
// Validates latency SLO and HPA scaling trigger under sustained peak load.

const BASE_URL = __ENV.BASE_URL || 'https://chienqtdemodeploy.app';

export const options = {
  stages: [
    { duration: '30s', target: 30 },
    { duration: '60s', target: 80 },
    { duration: '60s', target: 120 },
    { duration: '30s', target: 0 },
  ],
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<2000'],
  },
};

export default function () {
  const roll = Math.random();

  if (roll < 0.6) {
    const res = http.post(
      `${BASE_URL}/graphql`,
      JSON.stringify({ query: '{ centers { id name } }' }),
      { headers: { 'Content-Type': 'application/json' }, tags: { mix: 'browse' } },
    );
    check(res, { 'browse 200': (r) => r.status === 200 });
  } else if (roll < 0.85) {
    const res = http.get(`${BASE_URL}/api/content/news`, { tags: { mix: 'content' } });
    check(res, { 'content 200': (r) => r.status === 200 });
  } else {
    const res = http.post(
      `${BASE_URL}/graphql`,
      JSON.stringify({ query: '{ __typename }' }),
      { headers: { 'Content-Type': 'application/json' }, tags: { mix: 'typename' } },
    );
    check(res, { 'graphql live 200': (r) => r.status === 200 });
  }

  sleep(0.3);
}
