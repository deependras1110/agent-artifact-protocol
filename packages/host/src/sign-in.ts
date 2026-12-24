// The sign-in flow with an OpenID Connect provider: authorization code with PKCE, state and nonce.
import * as oidc from "openid-client";
import type { Issuer } from "@aap/runtime-sqlite";

export interface Provider {
  issuer: string;
  clientId: string;
  clientSecret?: string;
}

/** What to remember between sending someone to the provider and their return. */
export interface Attempt {
  state: string;
  nonce: string;
  verifier: string;
  next: string;
}

export class Flow {
  #config: oidc.Configuration;
  #redirect: string;
  readonly issuer: Issuer;

  private constructor(config: oidc.Configuration, clientId: string, redirect: string) {
    const { issuer, jwks_uri } = config.serverMetadata();
    if (!jwks_uri) throw new Error("The sign-in provider publishes no keys");
    this.#config = config;
    this.#redirect = redirect;
    this.issuer = { issuer, audience: clientId, jwks: new URL(jwks_uri) };
  }

  static async discover({ issuer, clientId, clientSecret }: Provider, redirect: string): Promise<Flow> {
    const url = new URL(issuer);
    // Plain HTTP is only for a provider on this computer, for tests.
    const local = url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
    const config = await oidc.discovery(url, clientId, clientSecret, undefined, local ? { execute: [oidc.allowInsecureRequests] } : undefined);
    return new Flow(config, clientId, redirect);
  }

  async begin(next: string): Promise<{ url: URL; attempt: Attempt }> {
    const attempt = { state: oidc.randomState(), nonce: oidc.randomNonce(), verifier: oidc.randomPKCECodeVerifier(), next };
    const url = oidc.buildAuthorizationUrl(this.#config, {
      redirect_uri: this.#redirect,
      scope: "openid profile",
      state: attempt.state,
      nonce: attempt.nonce,
      code_challenge: await oidc.calculatePKCECodeChallenge(attempt.verifier),
      code_challenge_method: "S256",
    });
    return { url, attempt };
  }

  /** Returns the ID token, and the name from the UserInfo endpoint if the token has none. The runtime checks the token's signature. */
  async finish(url: URL, attempt: Attempt): Promise<{ token: string; name?: string }> {
    const tokens = await oidc.authorizationCodeGrant(this.#config, url, {
      pkceCodeVerifier: attempt.verifier, expectedState: attempt.state, expectedNonce: attempt.nonce, idTokenExpected: true,
    });
    const claims = tokens.claims()!;
    if (claims["name"] !== undefined || !this.#config.serverMetadata().userinfo_endpoint) return { token: tokens.id_token! };
    const { name } = await oidc.fetchUserInfo(this.#config, tokens.access_token, claims.sub);
    return { token: tokens.id_token!, ...(name ? { name } : {}) };
  }
}
