import { describe, it, expect, vi } from 'vitest';
import { KeycloakApi, type KeycloakTokens } from './keycloak';

const asFetch = (mock: unknown) => mock as typeof fetch;

const CONFIG = {
	keycloakUrl: 'https://auth.example.org/realms/openfoodfacts',
	clientId: 'explorer-web',
	redirectUri: 'https://world.openfoodfacts.org/auth/callback'
};

const SAMPLE_TOKENS: KeycloakTokens = {
	access_token: 'access-123',
	refresh_token: 'refresh-456',
	id_token: 'id-789',
	expires_in: 300,
	refresh_expires_in: 1800,
	token_type: 'Bearer'
};

describe('KeycloakApi', () => {
	describe('loginUrl', () => {
		it('builds an authorization URL with default openid scope and omits ui_locales when unset', () => {
			const api = new KeycloakApi(asFetch(vi.fn()), CONFIG);
			const url = new URL(
				api.loginUrl({
					state: 'state-1',
					codeChallenge: 'challenge-1',
					codeChallengeMethod: 'S256'
				})
			);

			expect(`${url.origin}${url.pathname}`).toBe(
				`${CONFIG.keycloakUrl}/protocol/openid-connect/auth`
			);
			expect(Object.fromEntries(url.searchParams.entries())).toEqual({
				client_id: CONFIG.clientId,
				redirect_uri: CONFIG.redirectUri,
				response_type: 'code',
				state: 'state-1',
				code_challenge: 'challenge-1',
				code_challenge_method: 'S256',
				scope: 'openid'
			});
			expect(url.searchParams.has('ui_locales')).toBe(false);
		});

		it('includes custom scope and ui_locales when provided', () => {
			const api = new KeycloakApi(asFetch(vi.fn()), CONFIG);
			const url = new URL(
				api.loginUrl({
					state: 'state-2',
					lang: 'fr',
					scope: 'openid profile email',
					codeChallenge: 'challenge-2',
					codeChallengeMethod: 'S256'
				})
			);

			expect(url.searchParams.get('scope')).toBe('openid profile email');
			expect(url.searchParams.get('ui_locales')).toBe('fr');
		});
	});

	describe('logoutUrl', () => {
		it('builds the logout URL with client, token, redirect URI, and state parameters', () => {
			const api = new KeycloakApi(asFetch(vi.fn()), CONFIG);
			const url = new URL(
				api.logoutUrl({
					refreshToken: 'refresh-456',
					postLogoutRedirectUri: 'https://world.openfoodfacts.org/',
					state: 'logout-state'
				})
			);

			expect(`${url.origin}${url.pathname}`).toBe(
				`${CONFIG.keycloakUrl}/protocol/openid-connect/logout`
			);
			expect(Object.fromEntries(url.searchParams.entries())).toEqual({
				client_id: CONFIG.clientId,
				refresh_token: 'refresh-456',
				post_logout_redirect_uri: 'https://world.openfoodfacts.org/',
				state: 'logout-state'
			});
		});
	});

	describe('token requests', () => {
		it('exchanges an authorization code using form-encoded POST parameters', async () => {
			const mockFetch = vi.fn(async () => Response.json(SAMPLE_TOKENS));
			const api = new KeycloakApi(asFetch(mockFetch), CONFIG);

			await expect(api.exchangeCode({ verifier: 'ver-1', code: 'code-1' })).resolves.toEqual(
				SAMPLE_TOKENS
			);

			expect(mockFetch).toHaveBeenCalledTimes(1);
			const [endpoint, init] = mockFetch.mock.calls[0] as unknown as [string, RequestInit];
			expect(endpoint).toBe(`${CONFIG.keycloakUrl}/protocol/openid-connect/token`);
			expect(init.method).toBe('POST');
			expect(init.headers).toEqual({ 'Content-Type': 'application/x-www-form-urlencoded' });
			expect(Object.fromEntries((init.body as URLSearchParams).entries())).toEqual({
				grant_type: 'authorization_code',
				code: 'code-1',
				code_verifier: 'ver-1',
				redirect_uri: CONFIG.redirectUri,
				client_id: CONFIG.clientId
			});
		});

		it('refreshes tokens using grant_type=refresh_token', async () => {
			const mockFetch = vi.fn(async () => Response.json(SAMPLE_TOKENS));
			const api = new KeycloakApi(asFetch(mockFetch), CONFIG);

			await expect(api.refreshTokens('refresh-456')).resolves.toEqual(SAMPLE_TOKENS);

			const [, init] = mockFetch.mock.calls[0] as unknown as [string, RequestInit];
			expect(Object.fromEntries((init.body as URLSearchParams).entries())).toEqual({
				grant_type: 'refresh_token',
				refresh_token: 'refresh-456',
				redirect_uri: CONFIG.redirectUri,
				client_id: CONFIG.clientId
			});
		});

		it('surfaces error_description from JSON error responses', async () => {
			const mockFetch = vi.fn(
				async () =>
					new Response(JSON.stringify({ error_description: 'Code not valid' }), {
						status: 400,
						statusText: 'Bad Request',
						headers: { 'Content-Type': 'application/json' }
					})
			);
			const api = new KeycloakApi(asFetch(mockFetch), CONFIG);

			await expect(api.exchangeCode({ verifier: 'ver-1', code: 'bad' })).rejects.toThrow(
				'Token request failed: Code not valid'
			);
		});

		it('falls back to statusText when an error response body is not valid JSON', async () => {
			const mockFetch = vi.fn(
				async () =>
					new Response('<html>Bad Gateway</html>', { status: 502, statusText: 'Bad Gateway' })
			);
			const api = new KeycloakApi(asFetch(mockFetch), CONFIG);

			await expect(api.refreshTokens('expired')).rejects.toThrow(
				'Token request failed: Bad Gateway'
			);
		});
	});
});
