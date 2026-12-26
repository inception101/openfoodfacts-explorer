import { describe, it, expect, vi, beforeEach } from 'vitest';
import { get } from 'svelte/store';
import { PricesApi } from '@openfoodfacts/openfoodfacts-nodejs';

const mockEnv = {
	PUBLIC_PRICES_API_URL: ''
};

vi.mock('@openfoodfacts/openfoodfacts-nodejs', async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return {
		...actual,
		PricesApi: vi.fn()
	};
});

vi.mock('$app/env/public', async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return {
		...actual,
		get PUBLIC_PRICES_API_URL() {
			return mockEnv.PUBLIC_PRICES_API_URL;
		}
	};
});

const asFetch = (mock: unknown) => mock as typeof fetch;

describe('prices API service', () => {
	beforeEach(() => {
		vi.resetModules();
		vi.clearAllMocks();
		mockEnv.PUBLIC_PRICES_API_URL = '';
	});

	describe('isConfigured and initialization safeguards', () => {
		it('returns false when PUBLIC_PRICES_API_URL is empty', async () => {
			mockEnv.PUBLIC_PRICES_API_URL = '';
			const { isConfigured } = await import('./prices');

			expect(isConfigured()).toBe(false);
		});

		it('returns true when PUBLIC_PRICES_API_URL is set', async () => {
			mockEnv.PUBLIC_PRICES_API_URL = 'https://prices.openfoodfacts.org';
			const { isConfigured } = await import('./prices');

			expect(isConfigured()).toBe(true);
		});

		it('throws an error if createPricesApi is called when unconfigured', async () => {
			mockEnv.PUBLIC_PRICES_API_URL = '';
			const { createPricesApi } = await import('./prices');
			const mockFetch = vi.fn();

			expect(() => createPricesApi(asFetch(mockFetch))).toThrow('Prices API is not configured');
		});
	});

	describe('createPricesApi client behavior', () => {
		it('instantiates PricesApi with baseUrl and undefined authToken when not logged in', async () => {
			mockEnv.PUBLIC_PRICES_API_URL = 'https://prices.openfoodfacts.org';
			const { createPricesApi } = await import('./prices');
			const mockFetch = vi.fn();

			createPricesApi(asFetch(mockFetch));

			expect(PricesApi).toHaveBeenCalledWith(asFetch(mockFetch), {
				baseUrl: 'https://prices.openfoodfacts.org',
				authToken: undefined
			});
		});

		it('injects authToken from preferences into PricesApi client', async () => {
			mockEnv.PUBLIC_PRICES_API_URL = 'https://prices.openfoodfacts.org';
			const { preferences } = await import('#lib/settings.js');
			preferences.update((p) => ({
				...p,
				prices: { ...p.prices, authToken: 'test-user-auth-token' }
			}));

			const { createPricesApi } = await import('./prices');
			const mockFetch = vi.fn();

			createPricesApi(asFetch(mockFetch));

			expect(PricesApi).toHaveBeenCalledWith(asFetch(mockFetch), {
				baseUrl: 'https://prices.openfoodfacts.org',
				authToken: 'test-user-auth-token'
			});
		});
	});

	describe('updatePricesAuthToken store reactivity & immutability', () => {
		it('updates authToken in preferences store while preserving other preferences, then clears back to null', async () => {
			const { preferences } = await import('#lib/settings.js');
			const { updatePricesAuthToken } = await import('./prices');

			preferences.update((p) => ({
				...p,
				prices: { ...p.prices, authToken: null }
			}));

			const initialPrefs = get(preferences);
			expect(initialPrefs.prices?.authToken).toBeNull();

			updatePricesAuthToken('sample_bearer_token');

			const updatedPrefs = get(preferences);
			expect(updatedPrefs.prices?.authToken).toBe('sample_bearer_token');
			// Verifies other settings are preserved (regression check for store mutation)
			expect(updatedPrefs.currency).toBe(initialPrefs.currency);
			expect(updatedPrefs.country).toBe(initialPrefs.country);

			updatePricesAuthToken(null);
			expect(get(preferences).prices?.authToken).toBeNull();
		});
	});

	describe('getOpenPricesChallenges', () => {
		it('requests published challenges for the given status, strips trailing slashes, and returns items', async () => {
			mockEnv.PUBLIC_PRICES_API_URL = 'https://prices.example.org/';
			const items = [
				{
					id: 1,
					status: 'ONGOING',
					title: 'Spring challenge',
					subtitle: null,
					icon: null,
					start_date: '2026-03-01',
					end_date: '2026-03-31'
				}
			];
			const mockFetch = vi.fn(async () => Response.json({ items }));

			const { getOpenPricesChallenges } = await import('./prices');
			await expect(getOpenPricesChallenges(asFetch(mockFetch), 'ONGOING')).resolves.toEqual(items);

			expect(mockFetch).toHaveBeenCalledWith(
				'https://prices.example.org/api/v1/challenges?status=ONGOING&is_published=true&size=10'
			);
		});

		it('throws with HTTP status and status text when the response is not ok', async () => {
			mockEnv.PUBLIC_PRICES_API_URL = 'https://prices.example.org';
			const mockFetch = vi.fn(
				async () => new Response('Unavailable', { status: 503, statusText: 'Service Unavailable' })
			);

			const { getOpenPricesChallenges } = await import('./prices');
			await expect(getOpenPricesChallenges(asFetch(mockFetch), 'UPCOMING')).rejects.toThrow(
				'Open Prices request failed: 503 Service Unavailable'
			);
		});
	});

	describe('getOpenPricesUserBadges', () => {
		it('encodes the username in the URL and returns the badge items', async () => {
			mockEnv.PUBLIC_PRICES_API_URL = 'https://prices.example.org';
			const items = [
				{
					id: 7,
					achieved_at: '2026-12-01T00:00:00Z',
					badge: {
						id: 3,
						name: 'Price Hunter',
						description: 'Added prices',
						image_url: null,
						user_count: 42
					}
				}
			];
			const mockFetch = vi.fn(async () => Response.json({ items }));

			const { getOpenPricesUserBadges } = await import('./prices');
			await expect(getOpenPricesUserBadges(asFetch(mockFetch), 'alice / bob')).resolves.toEqual(
				items
			);

			expect(mockFetch).toHaveBeenCalledWith(
				'https://prices.example.org/api/v1/users/alice%20%2F%20bob/badges?size=100'
			);
		});

		it('throws with HTTP status and status text when badge fetching fails', async () => {
			mockEnv.PUBLIC_PRICES_API_URL = 'https://prices.example.org';
			const mockFetch = vi.fn(
				async () => new Response('Not found', { status: 404, statusText: 'Not Found' })
			);

			const { getOpenPricesUserBadges } = await import('./prices');
			await expect(getOpenPricesUserBadges(asFetch(mockFetch), 'missing')).rejects.toThrow(
				'Open Prices request failed: 404 Not Found'
			);
		});
	});
});
