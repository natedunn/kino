import { setupConvexAuth } from '@convex-dev/auth/server';
import { v } from 'convex/values';

import { components } from './_generated/api';
import { env, query } from './_generated/server';
import { getCurrentUser } from './identity';

// Local dev backends only: access tokens last 15 minutes instead of the
// library's 60 seconds. Every renewal rotates the refresh token, and Convex Auth
// revokes a session once three rotations are lost, which a slow `pnpm dev` boot
// (reloads while the server compiles, Vite restarts) easily does. Deployed
// backends keep the default.
const isLocalBackend = /^http:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(env.CONVEX_CLOUD_URL);
const LOCAL_ACCESS_TOKEN_TTL_SECONDS = 15 * 60;

export const core = setupConvexAuth({
	component: components.auth,
	usersTable: 'users',
	...(isLocalBackend ? { accessTokenTtlSeconds: LOCAL_ACCESS_TOKEN_TTL_SECONDS } : {}),
});
export const { refreshSession, signOut } = core;

// The upstream predicate only checks for any verified JWT. Kino also requires
// a live, active app user from this deployment before SSR reports signed-in.
export const isAuthenticated = query({
	args: {},
	returns: v.boolean(),
	handler: async (ctx) => (await getCurrentUser(ctx)) !== null,
});
