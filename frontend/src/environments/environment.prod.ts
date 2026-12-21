export const environment = {
  production: true,
  get mapboxToken(): string {
    return (
      (globalThis as { __ASTRA_ENV__?: { MAPBOX_ACCESS_TOKEN?: string } }).__ASTRA_ENV__
        ?.MAPBOX_ACCESS_TOKEN || ''
    );
  },
  apiBaseUrl: '/api',
};
